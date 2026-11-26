# MirrorEscrow

**Fund a reward for a pinned release file. Pay when GenLayer validates both mirrors.**

[![GenVM checks](https://github.com/moorisi/mirror-escrow/actions/workflows/checks.yml/badge.svg)](https://github.com/moorisi/mirror-escrow/actions/workflows/checks.yml)
[Contract](contracts/mirror_escrow.py) · [Direct tests](tests/direct) · [Submission](SUBMISSION.md)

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

## Checks

```sh
python -m pip install -r requirements-dev.txt
genvm-lint download --version v0.2.16
genvm-lint check contracts/mirror_escrow.py
python -m pytest tests/direct -q
```
