# MirrorEscrow

**Category** · Intelligent Contracts

MirrorEscrow holds a native GEN reward for making a pinned npm release file available on two mirrors. The sponsor fixes the exact file, expected length and SHA-256, payout address, and deadline while depositing the reward. Anyone can trigger delivery or an expired refund. The fixed destinations allow third-party relaying without redirecting funds.

The leader and every validator fetch the artifact bytes independently from jsDelivr and unpkg. They check each response's status, byte length, and computed SHA-256, then compare the complete normalized evidence and match decision. A match closes the escrow and emits a native transfer to the designated beneficiary. An expired escrow can refund the sponsor. Both operations close the record before emitting funds, so each deposit leaves the escrow at most once.

The direct tests cover altered bytes with the same length, changed length, unavailable mirrors, validator disagreement, permissionless relaying, the exact expiry boundary, refund isolation, and replay prevention.

## Live evidence

The demo deposited `0.001` test GEN for `picocolors@1.1.1/LICENSE`. Validators agreed that both mirrors returned the expected 787 bytes and SHA-256. A third-party relayer triggered delivery, and the beneficiary's native balance increased from `0` to `0.001` test GEN. The escrow contract balance cleared.

- [GitHub repository](https://github.com/moorisi/mirror-escrow)
- [StudioNet contract](https://explorer-studio.genlayer.com/address/0x732f3964D6555AC87557b7936e51A50fbd9bBED1)
- [Finalized deployment](https://explorer-studio.genlayer.com/tx/0xd82a226e9c00b696f87e598905d08649b166df43a525c4ca1f1c97068a34e5bf)
- [Finalized funding](https://explorer-studio.genlayer.com/tx/0xc2b5913bf403b8bc7deec2cfb36492bd17377080c0ac71d262f14e7107e71fa4)
- [Finalized delivery and payout](https://explorer-studio.genlayer.com/tx/0xcf7a83046f1fc83894ca820d1578ceabc71b39684698eed005645305e15dd0c4)
- [Replayable proof](https://github.com/moorisi/mirror-escrow/blob/main/proofs/studionet.json)
- [Passing GenVM checks](https://github.com/moorisi/mirror-escrow/actions/runs/46829725640)
