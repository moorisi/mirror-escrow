# MirrorEscrow

**Category** · Intelligent Contracts

MirrorEscrow holds a native GEN reward for making a pinned npm release file available on two mirrors. The sponsor fixes the exact file, expected length and SHA-256, payout address, and deadline while depositing the reward. Anyone can trigger delivery or an expired refund. The fixed destinations allow third-party relaying without redirecting funds.

The leader and every validator fetch the artifact bytes independently from jsDelivr and unpkg. They check each response's status, byte length, and computed SHA-256, then compare the complete normalized evidence and match decision. A match closes the escrow and emits a native transfer to the designated beneficiary. An expired escrow can refund the sponsor. Both operations close the record before emitting funds, so each deposit leaves the escrow at most once.

The direct tests cover altered bytes with the same length, changed length, unavailable mirrors, validator disagreement, permissionless relaying, the exact expiry boundary, refund isolation, and replay prevention.
