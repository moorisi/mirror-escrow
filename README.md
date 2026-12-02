# MirrorEscrow

**Fund a reward for a pinned release file. Pay when GenLayer validates both mirrors.**

[![GenVM checks](https://github.com/moorisi/mirror-escrow/actions/workflows/checks.yml/badge.svg)](https://github.com/moorisi/mirror-escrow/actions/workflows/checks.yml)
[Contract](contracts/mirror_escrow.py) · [StudioNet](https://explorer-studio.genlayer.com/address/0x732f3964D6555AC87557b7936e51A50fbd9bBED1) · [Proof](proofs/studionet.json) · [Submission](SUBMISSION.md)

A release team deposits native GEN and names a beneficiary, deadline, npm release and file. The job is to make the pinned file available on both supported mirrors. Anyone can relay delivery. The payout destination comes from the funded escrow, so the relayer cannot redirect the reward.

## State and funds

```mermaid
flowchart LR
  S[Sponsor funds escrow] --> F[Funded]
  F -->|Before deadline| C{Both fetched bodies match?}
  C -->|Yes| P[Release to designated wallet]
  C -->|No| F
  F -->|At or after deadline| R[Refund to sponsor]
```

| Method | Effect |
| --- | --- |
| `fund(package, version, path, sha256, size, beneficiary, lifetime)` | Payable. Locks the deposit, fixes the terms, and returns an escrow ID. |
| `deliver(id)` | Checks both mirrors before expiry and emits the full native payout on a match. |
| `refund(id)` | At expiry or later, emits the full native refund to the original sponsor. |
| `get_escrow(id)` and `locked_wei()` | Read terms, disposition, verified evidence, and the total amount reserved by funded escrows. |

Version strings are numeric releases such as `1.1.1`. Package names are unscoped, paths are relative to the package root, files are capped at 64 KiB, and lifetimes range from 60 seconds to seven days. Closing an escrow deducts its amount from the reserved total and consumes that escrow before emitting the native transfer. Native EVM transfers execute on finalization. Sponsors and beneficiaries should use addresses that accept plain native transfers. [GenLayer value transfers](https://docs.genlayer.com/developers/intelligent-contracts/features/value-transfers)

## What validators verify

The contract derives jsDelivr and unpkg URLs from the pinned release and path. The leader and each validator fetch both files within the nondeterministic block, inspect HTTP status, count the raw response bytes, and hash them independently. They compare the canonical evidence and exact match decision. For either mirror, a bad status, length mismatch, or digest mismatch keeps the escrow funded. The file can be checked again until the deadline.

The demo artifact is the `LICENSE` from `picocolors@1.1.1`. Both mirrors serve `787` bytes with SHA-256 `6582629e2979466878f6014313dcc2f3756c9616148682227ce3063dde310750`. The two CDNs share the npm release as their upstream. [jsDelivr bytes](https://cdn.jsdelivr.net/npm/picocolors@1.1.1/LICENSE) · [unpkg bytes](https://unpkg.com/picocolors@1.1.1/LICENSE)

## StudioNet proof

| Finalized transaction | Observed result | Agree votes |
| --- | --- | --- |
| [Deploy](https://explorer-studio.genlayer.com/tx/0xd82a226e9c00b696f87e598905d08649b166df43a525c4ca1f1c97068a34e5bf) | MirrorEscrow deployed. | 3 / 5 |
| [Fund](https://explorer-studio.genlayer.com/tx/0xc2b5913bf403b8bc7deec2cfb36492bd17377080c0ac71d262f14e7107e71fa4) | Escrow `0` locked `0.001` test GEN. | 3 / 5 |
| [Deliver](https://explorer-studio.genlayer.com/tx/0xcf7a83046f1fc83894ca820d1578ceabc71b39684698eed005645305e15dd0c4) | Both responses matched. A separate relayer triggered the native payout. | 3 / 5 |

The demo beneficiary went from `0` to `0.001` test GEN, and the contract balance returned from `0.001` to `0`. The read-only verifier checks the finalized receipts and release record, reads the beneficiary balance, and fetches both mirrors again. [Beneficiary](https://explorer-studio.genlayer.com/address/0xC8eE213Fc8fE85bb943f6eDD6411844dD206350B) · [Hosted proof run](https://github.com/moorisi/mirror-escrow/actions/runs/46829928677)

```sh
npm ci
npm run verify
```

## Checks

```sh
python -m pip install -r requirements-dev.txt
genvm-lint download --version v0.2.16
genvm-lint check contracts/mirror_escrow.py
python -m pytest tests/direct -q
```
