# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

import hashlib
import json
import re
from datetime import datetime, timezone

from genlayer import *


MIRRORS = ("https://cdn.jsdelivr.net/npm/", "https://unpkg.com/")
MAX_BYTES = 65_536
MAX_LIFETIME = 7 * 24 * 60 * 60


@gl.evm.contract_interface
class _Payout:
    class View:
        pass

    class Write:
        pass


def _encode(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def _now() -> int:
    return int(datetime.now(timezone.utc).timestamp())


def _artifact(package: str, version: str, path: str) -> str:
    if len(package) > 80 or re.fullmatch(r"[a-z0-9][a-z0-9._-]*", package) is None:
        raise gl.vm.UserError("Expected an unscoped npm package name")
    if re.fullmatch(r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}", version) is None:
        raise gl.vm.UserError("Expected an exact numeric npm release version")
    if len(path) > 160 or any(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) is None
                              for part in path.split("/")):
        raise gl.vm.UserError("Expected a package-relative artifact path")
    return f"{package}@{version}/{path}"


def _wallet(address: str) -> str:
    if re.fullmatch(r"0x[0-9a-fA-F]{40}", address) is None or int(address[2:], 16) == 0:
        raise gl.vm.UserError("Expected a nonzero payout address")
    return address.lower()


def _inspect(url: str) -> dict:
    response = gl.nondet.web.get(url)
    status = int(response.status)
    if status != 200:
        return {"http": status, "bytes": None, "sha256": None}
    size = len(response.body)
    digest = hashlib.sha256(response.body).hexdigest() if size <= MAX_BYTES else None
    return {"http": status, "bytes": size, "sha256": digest}


class MirrorEscrow(gl.Contract):
    next_id: u64
    locked: u256
    escrows: TreeMap[str, str]

    def __init__(self):
        self.next_id = u64(0)
        self.locked = u256(0)

    @gl.public.write.payable
    def fund(self, package: str, version: str, path: str, sha256: str, size: u32,
             beneficiary: str, lifetime: u32) -> str:
        artifact = _artifact(package, version, path)
        beneficiary = _wallet(beneficiary)
        if re.fullmatch(r"[0-9a-f]{64}", sha256) is None or not 1 <= size <= MAX_BYTES:
            raise gl.vm.UserError("Expected a lowercase SHA-256 and 1 to 65536 bytes")
        if not 60 <= lifetime <= MAX_LIFETIME:
            raise gl.vm.UserError("Lifetime must be 60 seconds to seven days")
        if gl.message.sender_address != gl.message.origin_address:
            raise gl.vm.UserError("Funding requires a direct wallet call")
        amount = gl.message.value
        if amount == 0:
            raise gl.vm.UserError("An escrow requires a nonzero deposit")
        if Address(beneficiary) == gl.message.contract_address:
            raise gl.vm.UserError("The escrow cannot be its own beneficiary")
        key = str(int(self.next_id))
        self.next_id = u64(int(self.next_id) + 1)
        self.locked = u256(int(self.locked) + int(amount))
        self.escrows[key] = _encode({
            "state": "funded", "artifact": artifact, "sha256": sha256, "size": int(size),
            "sponsor": str(gl.message.sender_address).lower(), "beneficiary": beneficiary,
            "amount_wei": str(int(amount)), "deadline": _now() + int(lifetime),
        })
        return key

    def _funded(self, key: str) -> dict:
        record = self.get_escrow(key)
        if record is None or record["state"] != "funded":
            raise gl.vm.UserError("Escrow is not funded")
        return record

    def _close(self, key: str, record: dict, recipient: str) -> None:
        amount = u256(int(record["amount_wei"]))
        self.locked = u256(int(self.locked) - int(amount))
        self.escrows[key] = _encode(record)
        _Payout(Address(recipient)).emit_transfer(value=amount)

    @gl.public.write
    def deliver(self, key: str) -> dict:
        record = self._funded(key)
        now = _now()
        if now >= record["deadline"]:
            raise gl.vm.UserError("Delivery window closed")
        urls = [origin + record["artifact"] for origin in MIRRORS]
        expected = {"http": 200, "bytes": record["size"], "sha256": record["sha256"]}

        def observe():
            mirrors = [_inspect(url) for url in urls]
            return _encode({"mirrors": mirrors, "matched": all(result == expected for result in mirrors)})

        def validate(leader):
            return isinstance(leader, gl.vm.Return) and observe() == leader.calldata

        evidence = json.loads(gl.vm.run_nondet_unsafe(observe, validate))
        if evidence["matched"]:
            record.update(state="released", closed_at=now, evidence=evidence["mirrors"])
            self._close(key, record, record["beneficiary"])
        return evidence

    @gl.public.write
    def refund(self, key: str) -> None:
        record = self._funded(key)
        now = _now()
        if now < record["deadline"]:
            raise gl.vm.UserError("Delivery window is still open")
        record.update(state="refunded", closed_at=now)
        self._close(key, record, record["sponsor"])

    @gl.public.view
    def get_escrow(self, key: str) -> dict | None:
        if len(key) <= 20 and key in self.escrows:
            return json.loads(self.escrows[key])
        return None

    @gl.public.view
    def locked_wei(self) -> str:
        return str(int(self.locked))
