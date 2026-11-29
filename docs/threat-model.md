# Threat model

What this system is: an on-chain Soroban application (`contracts/allowlist`)
that lets someone prove, in zero knowledge, that they know a secret whose
commitment is a leaf of a fixed-size (256-member) Merkle tree -- the
"allowlist" -- and redeem a one-time benefit if so, without revealing
*which* member they are, or anything about any other member.

## What the proof guarantees

Given a valid Groth16 proof that `contracts/allowlist`'s `redeem` accepts
for public signals `(nullifierHash, root)`:

1. **Membership.** The prover knows a value `secret` such that
   `Poseidon(secret, 0)` is one of the 256 leaves of the Merkle tree whose
   root is `root` -- without the proof revealing `secret`, the leaf's
   index, or anything about the other 255 leaves. This is the circuit's
   core soundness property (`circuits/main.circom`'s `MerkleTreeChecker`).
2. **Zero-knowledge.** Groth16's standard zero-knowledge property holds
   given an honestly-run trusted setup (see Limitations: ours is not
   honest in the production sense). The verifier, and anyone observing
   the chain, learns only that *some* member redeemed -- not which one.
3. **One redemption per secret.** `nullifierHash = Poseidon(secret, 1)` is
   a deterministic function of `secret`, domain-separated from the
   commitment so the two are not linkable to each other without knowing
   `secret`. The contract records `nullifierHash` on a successful redeem
   and rejects any later proof carrying the same one
   (`AllowlistError::NullifierAlreadyUsed`) -- demonstrated live against
   real testnet (see README).
4. **Binding to the published root.** `redeem` additionally checks the
   proof's `root` public signal against the contract's own stored
   `current_root` (`AllowlistError::RootMismatch` otherwise), so a proof
   can only be redeemed against the allowlist version it was actually
   generated for.

## What it does **not** guarantee -- limitations, by design or by scope

- **Trusted setup is a development ceremony, not a production one.**
  `ctg zk build` runs Caatinga's single-party dev trusted setup (recorded
  as `dev-single-party` in `.artifacts/zk/main/ceremony.json`). Whoever
  ran that setup holds the "toxic waste" and could, in principle, forge a
  proof that passes verification without knowing any real member's
  secret -- a full soundness break for a production deployment. Running
  an audited multi-party ceremony is explicitly out of scope for this
  bounty; Caatinga supports importing one later via
  `ctg zk import-ceremony`, which this project does not use. **Do not
  treat this deployment as production-secure; treat it as what it is: a
  demonstration that the circuit, contracts, and Caatinga workflow are
  correct.**
- **Poseidon's round constants were not purpose-generated for
  BLS12-381.** They are circomlib's published constants (generated for
  BN254's scalar field) reduced mod BLS12-381's prime instead -- a
  technique validated two independent ways for this project (see
  `docs/caatinga-friction-log.md`), and functionally self-consistent, but
  not the formally recommended parameter set for that field. A
  production deployment handling real value should use constants
  generated directly for BLS12-381 (e.g. via the standard Grain-LFSR
  generator) and have the circuit independently audited.
- **The allowlist is centrally administered.** A single `admin` address
  controls `set_root` (and `upgrade`). The proof only guarantees "this
  secret is in the tree the admin most recently published" -- it says
  nothing about whether the admin published a fair or correct list. This
  is a standard, explicit trust boundary for any allowlist system, ZK or
  not.
- **Root rotation is all-or-nothing.** Calling `set_root` to add or
  remove a member changes the root for *everyone*: every member's cached
  Merkle path becomes stale (even members who are still included need a
  freshly computed path against the new tree), and any proof generated
  against the old root can no longer be redeemed (`RootMismatch`) even if
  it was never used. There is no way to revoke or add a single member
  without rebuilding and republishing the whole tree.
- **No front-running protection, and this matters more than it looks
  like it should.** `redeem`'s arguments (a valid proof and its public
  signals) are visible in the public mempool before confirmation, and the
  circuit does not bind the proof to any particular submitting address.
  In *this* contract that is low-stakes -- the only effect of redeeming
  is marking a nullifier used, which is identical no matter who submits
  it, so "stealing" someone else's pending transaction accomplishes
  nothing. **It would stop being low-stakes the moment `redeem` paid out
  a reward or granted an on-chain benefit to the calling address**: an
  observer could copy a valid pending proof out of the mempool and
  resubmit it themselves, redirecting the payout. Fixing that requires
  binding the proof to a specific recipient (e.g. a public `recipient`
  signal the circuit constrains), which this circuit deliberately does
  not do -- flagged here explicitly as a known gap, not an oversight, for
  anyone building on top of this.
- **The admin controls which verifier contract is trusted.** `redeem`
  cross-calls whatever address is stored as `verifier` at construction
  time. A dishonest or compromised admin could in principle redeploy with
  a fake "always returns true" verifier, defeating the ZK check entirely.
  This is a trust-in-admin assumption, not a flaw in the Groth16 scheme,
  but worth stating plainly.
- **Secrets are bearer values.** `secret` is a single random field element
  a member is expected to keep private, generated once off-chain
  (`scripts/merkle.mjs`'s `randomSecret()`). Anyone who obtains a member's
  `secret` can redeem on their behalf -- the same custody responsibility
  as any private key, with no recovery mechanism.
- **Fixed capacity.** The circuit is depth-8 (256 leaves). A larger
  allowlist needs a deeper circuit, which means a new trusted setup, new
  verification key, and redeployment -- it is not dynamically resizable.
