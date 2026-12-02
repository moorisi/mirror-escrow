import hashlib
import re
import sys
from datetime import datetime, timezone

import pytest


ARTIFACT = "picocolors@1.1.1/LICENSE"
URLS = ["https://cdn.jsdelivr.net/npm/" + ARTIFACT, "https://unpkg.com/" + ARTIFACT]
BODY = b"verified mirror example"
HASH = hashlib.sha256(BODY).hexdigest()
AMOUNT = 1000


def hex_address(address):
    return "0x" + address.hex() if isinstance(address, bytes) else str(address).lower()


@pytest.fixture
def setup(direct_deploy, direct_vm, direct_alice, direct_bob, monkeypatch):
    contract = direct_deploy("contracts/mirror_escrow.py", sdk_version="v0.2.16")
    module = sys.modules[type(contract._instance).__module__]
    transfers = []

    class Payout:
        def __init__(self, address):
            self.address = hex_address(address)

        def emit_transfer(self, *, value):
            transfers.append((self.address, int(value)))

    monkeypatch.setattr(module, "_Payout", Payout)
    direct_vm.sender = direct_alice
    direct_vm.origin = direct_alice
    direct_vm.value = AMOUNT
    direct_vm.warp("2025-01-01T12:00:00+00:00")
    return contract, hex_address(direct_bob), transfers


def fund(contract, beneficiary, package="picocolors", version="1.1.1", path="LICENSE", size=None):
    return contract.fund(package, version, path, HASH, len(BODY) if size is None else size, beneficiary, 120)


def observe(vm, second=BODY, status=200):
    vm.clear_mocks()
    vm.mock_web(re.escape(URLS[0]), {"status": 200, "body": BODY})
    vm.mock_web(re.escape(URLS[1]), {"status": status, "body": second})


def test_two_mirrors_release_once_to_fixed_beneficiary(setup, direct_vm, direct_charlie):
    contract, beneficiary, transfers = setup
    key = fund(contract, beneficiary)
    assert contract.locked_wei() == str(AMOUNT)
    direct_vm.value = 0
    observe(direct_vm)
    with direct_vm.prank(direct_charlie):
        evidence = contract.deliver(key)
    assert evidence == {"matched": True, "mirrors": [{"http": 200, "bytes": len(BODY), "sha256": HASH}] * 2}
    assert direct_vm.run_validator() is True
    observe(direct_vm, b"!" + BODY[1:])
    assert direct_vm.run_validator() is False
    assert contract.get_escrow(key)["state"] == "released"
    assert contract.locked_wei() == "0" and transfers == [(beneficiary, AMOUNT)]
    with direct_vm.expect_revert("Escrow is not funded"):
        contract.deliver(key)
    with direct_vm.expect_revert("Escrow is not funded"):
        contract.refund(key)


@pytest.mark.parametrize("body,status", [(b"!" + BODY[1:], 200), (BODY + b"!", 200), (BODY, 404)])
def test_failed_mirror_keeps_funds_locked(setup, direct_vm, body, status):
    contract, beneficiary, transfers = setup
    key = fund(contract, beneficiary)
    direct_vm.value = 0
    observe(direct_vm, body, status)
    assert contract.deliver(key)["matched"] is False
    assert direct_vm.run_validator() is True
    assert contract.get_escrow(key)["state"] == "funded"
    assert contract.locked_wei() == str(AMOUNT) and transfers == []


def test_expiry_refunds_only_the_sponsor_and_preserves_other_escrows(setup, direct_vm, direct_alice, direct_charlie):
    contract, beneficiary, transfers = setup
    key = fund(contract, beneficiary)
    fund(contract, beneficiary)
    direct_vm.value = 0
    with direct_vm.expect_revert("Delivery window is still open"):
        contract.refund(key)
    deadline = contract.get_escrow(key)["deadline"]
    direct_vm.warp(datetime.fromtimestamp(deadline, timezone.utc).isoformat())
    with direct_vm.expect_revert("Delivery window closed"):
        contract.deliver(key)
    with direct_vm.prank(direct_charlie):
        contract.refund(key)
    assert contract.get_escrow(key)["state"] == "refunded"
    assert contract.locked_wei() == str(AMOUNT)
    assert transfers == [(hex_address(direct_alice), AMOUNT)]


@pytest.mark.parametrize("fields", [{"version": "latest"}, {"path": "../LICENSE"}, {"size": 0}, {"package": "@org/name"}])
def test_invalid_artifact_cannot_lock_funds(setup, direct_vm, fields):
    contract, beneficiary, _ = setup
    with direct_vm.expect_revert("Expected"):
        fund(contract, beneficiary, **fields)
    assert contract.locked_wei() == "0"


def test_zero_deposit_is_rejected(setup, direct_vm):
    contract, beneficiary, _ = setup
    direct_vm.value = 0
    with direct_vm.expect_revert("An escrow requires a nonzero deposit"):
        fund(contract, beneficiary)
    assert contract.get_escrow("0") is None
