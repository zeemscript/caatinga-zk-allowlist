# Caatinga friction log (ZK module)

Honest notes from building an original circuit (private allowlist
membership + nullifier, Groth16/BLS12-381) with Caatinga's ZK workflow,
end to end, deployed and exercised on real Stellar testnet. Every item
here was hit while actually running `ctg zk build`/`ctg zk prove`/`ctg
invoke` against real artifacts -- nothing is theoretical.

## What worked well

- **The ZK CLI loop itself is excellent.** `ctg zk init --minimal` → edit
  `circuits/main.circom` → `ctg zk build main --embed-vk` → `ctg zk prove
  main` worked first-try on a completely custom circuit (not the
  multiplier template), including lazy-installing `circom`/`snarkjs` with
  checksum verification and a BLS12-381 dev trusted setup, with zero
  hand-holding needed beyond reading the docs once.
- **`--embed-vk` + `ctg upgrade verifier`** is a clean design: the
  verifier contract keeps the same ID across a frozen-circuit upgrade,
  and the generated `vk.rs` is plain, readable, committed source -- never
  a hidden binary blob.
- **Clear, typed errors with codes, not message-text guessing**
  (`CAATINGA_ZK_INPUT_CONTAINS_PUBLIC_SIGNALS`, etc.) made the one actual
  input mistake we made (an invalid witness, see below) immediately
  diagnosable from the exact circuit line that failed.
- **The generic verifier contract is genuinely circuit-agnostic.** It
  never needed modification; all of our original-circuit work lived in
  `circuits/main.circom` and in a separate application contract
  (`contracts/allowlist`) that cross-calls it -- exactly the separation
  of concerns the bounty is asking for.

## Friction, in the order we hit it

### 1. The headline one: circomlib's Poseidon is parameterized for BN254, not BLS12-381 -- and nothing in Caatinga's docs says so

Caatinga's ZK module supports exactly one curve, BLS12-381
(`docs/zk.md`: "BN254: out of scope... Caatinga ships one curve end to
end"). The moment a real circuit needs *any* hash function -- which is
true of essentially every non-trivial ZK circuit, and certainly true of
every example project this bounty lane itself suggests (anonymous
voting, private allowlist membership, sealed-bid auctions: all of them
need a Merkle tree, which needs a hash) -- the obvious choice is
`circomlib`'s `Poseidon` template, `npm install circomlib` and
`include "circomlib/circuits/poseidon.circom"`.

That circuit's round constants were generated for **BN254's** scalar
field (circomlib's own `poseidon_constants.circom` header cites the
BN254 prime). Compiling it with Caatinga's `-p bls12381` flag does
**not** fail or warn -- circom just reduces every constant mod the
BLS12-381 prime instead, silently. The circuit is still internally
self-consistent (its own WASM witness calculator and R1CS agree with
each other), so `ctg zk build` and `ctg zk prove` both succeed without
complaint. The trap only bites the moment you try to build a Merkle tree
*off-chain* to match: the obvious tool, `circomlibjs`'s `buildPoseidon()`,
unconditionally hashes over **BN254's** field
(`getCurveFromName("bn128", true)`, no field parameter) -- so a tree
built with it would never match what the circuit computes, and every
proof would fail to satisfy the Merkle constraint, with no indication of
why short of independently knowing this.

**Fix:** reimplement Poseidon's standard "optimized" algorithm (same
structure as `circomlibjs`'s own reference `poseidon_opt.js`) in plain
BigInt, reusing circomlib's published round constants/MDS matrix as data,
but reducing every field operation mod BLS12-381's prime instead of
BN254's -- `scripts/poseidon-bls.mjs` in this repo. We did not trust our
own port on faith: we validated it against two separately compiled
one-off circuits before using it for anything real. Both are fully
reproducible from this repo's dependencies alone -- no external source
needed: (a) a `Poseidon(2)` test circuit compiled with `circom -p
bls12381`, whose real WASM-calculated witness for inputs `[1, 2]` matches
our JS port's output exactly; (b) a second, separately compiled
`Poseidon(1)` circuit, whose witness for input `12345` also matches
exactly. Both checks are encoded as the first two cases in
`test/poseidon-bls.test.mjs`.

**Suggested fix:** a short note in `docs/zk.md` -- "writing a hash into
your circuit" -- stating plainly that circomlib's Poseidon constants are
BN254-specific and will silently reduce mod BLS12-381 without erroring,
with either a pointer to a verified BLS12-381-parameterized
implementation or the reduction technique above. This is squarely in the
path of every circuit more complex than the multiplier template, and
directly in the path of this bounty lane's own suggested examples.

### 2. `Bls12381Fr` has no decimal-string (or any string) constructor

`circomlib`/snarkjs public signals and proof values arrive as decimal
strings (`public.json`, `proof.json`). The CLI happily accepts these
directly as `--arg` values (string → `Fr` conversion is handled
internally by `stellar contract invoke`'s spec-aware JSON parsing).
But writing a **Rust test** that embeds a real, large public-signal value
(not a toy `33`/`22` like the verifier scaffold's own generated test)
has no equivalent one-liner: `soroban_sdk::crypto::bls12_381::Bls12381Fr`
exposes `from_u256`, `from_bytes`, and `to_bytes` -- no `FromStr`, no
`From<&str>`. A 256-bit decimal string has to be converted to big-endian
bytes by hand before it can become an `Fr` in a test.

**Fix:** `scripts/gen-test-vectors.mjs` in this repo converts decimal
public-signal strings to 32-byte big-endian arrays itself (via `BigInt`)
and emits them as Rust byte-array literals, matching the existing
pattern Caatinga's own generated `test.rs` already uses for G1/G2
coordinates (`ark_bls12_381` parsing + `serialize_uncompressed`) --
just one level earlier, for the scalar field. Generating this file by
script rather than hand-transcribing 300-digit numbers is also simply
good practice regardless of the API gap.

### 3. The verifier scaffold's `crate-type = ["cdylib"]` blocks the natural cross-contract testing pattern

To unit-test `contracts/allowlist`'s `redeem` calling the *real* deployed
verifier (not a hand-rolled mock), the idiomatic Soroban pattern is to
depend on the verifier crate directly and `env.register(...)` both
contracts in one in-memory test `Env`. Caatinga's generated
`contracts/verifier/Cargo.toml` ships `crate-type = ["cdylib"]` only,
which compiles to a WASM dynamic library but produces no `rlib` --
so a sibling crate cannot `use verifier::Groth16Verifier` at all; Cargo
fails before any test code even runs.

**Fix:** add `"rlib"` alongside `"cdylib"` in the verifier's
`[lib]` section (`crate-type = ["cdylib", "rlib"]`). This changes
nothing about the deployed artifact -- `ctg build` still produces the
identical wasm32 cdylib -- it only additionally permits native
compilation as a plain Rust dependency. Once we did this, all four of
our cross-contract tests (one real valid proof, replay, tampered public
signal, wrong root) passed registering the *actual* verifier contract,
not a stand-in.

### 4. The generic `ctg invoke` CLI's alias-resolution heuristic resurfaces for every custom ZK application method

(First seen in our companion Backend/Automation submission against
ordinary oracle data; it resurfaces here for a different reason.) `ctg
zk invoke` itself never hits this -- its Node implementation builds args
programmatically (`@caatinga/core`'s `invokeContract`), bypassing the
CLI's user-facing argument parser entirely. But the moment a ZK workflow
needs a **custom application contract method** -- which is the normal
case for anything beyond a bare verifier demo, and exactly what this
bounty's "Build a Soroban application..." wording asks for -- there is no
`ctg zk invoke`-equivalent for it, so you fall back to the generic `ctg
invoke allowlist.redeem -- --nullifier_hash <huge decimal> --root <huge
decimal> --proof <json>`. Every bare decimal `Fr` argument then needs a
leading backslash (`\123...`) or it's misread as a CLI identity alias
(`CAATINGA_ADDRESS_ALIAS_UNRESOLVED`) -- exactly as with ordinary
integers in our other submission, just now for 77-digit field elements
instead of a price. The `--proof` JSON argument is unaffected (it does
not look like a bare alias).

**Suggested fix:** same as before -- a short "Escaping CLI arguments"
note with a worked example in `docs/cli.md`, and/or extending `ctg zk
invoke`'s pattern (or a documented helper) to custom methods that take a
circuit's public signals as named arguments, so this isn't rediscovered
per project.

### 5. No hash-function or Merkle-tree guidance anywhere in the ZK docs

A broader restatement of #1: we grepped `docs/`, `packages/`, and the
ADRs for "poseidon", "mimc", "pedersen", "merkle" -- nothing. For a ZK
module whose own bounty lane explicitly suggests "anonymous voting with
eligibility proofs" and "private allowlist membership verification" as
example projects -- both of which need a hash-based commitment scheme
and almost certainly a Merkle tree -- this is the single highest-value
documentation gap we'd flag: anyone attempting either suggested example
independently will hit friction items #1 and #2 above with no warning.

### 6. `ctg zk build --embed-vk` performs a brand-new trusted setup *every time it runs*, and `ctg deploy` silently skips an already-deployed verifier -- the two combined silently desync an on-chain contract from its own repo

**What happened:** we wrote a single "reproduce everything" script
(`scripts/demo.sh`) that rebuilds the circuit, then deploys. Rebuilding
the circuit a second time against an *already-deployed* project printed:
`New proving and verification keys were generated: re-run \`ctg zk prove
main\` before invoking` -- i.e. `ctg zk build` doesn't skip or reuse the
previous dev trusted setup, it silently re-randomizes it on every
invocation. `ctg deploy` then saw `verifier` already had a `contractId` in
`caatinga.artifacts.json` and printed `[skipped] verifier -- already
deployed on testnet` -- deploying nothing. The result: a brand-new local
verification key, an unchanged on-chain contract still holding the *old*
one, and every subsequent proof failing on-chain with `Error(Contract,
#5)` (`InvalidProof`) even though the proof was genuinely valid against
the new (correct, current) key. The two behaviors are individually
reasonable and even flagged in `ctg zk build`'s own warning text (which
does tell you to run `ctg upgrade verifier`) -- but nothing *forces* that
step, there's no mismatch check at deploy time, and the failure mode it
produces (`InvalidProof`) looks identical to an actually-broken circuit,
not a stale key. We only caught it because we scripted and actually ran
the full reproduction ourselves rather than trusting that documented
steps, run once, would stay correct forever.

A second, related trap: `contracts/allowlist/src/test.rs` embeds a real
proof generated against one specific trusted setup (see finding #2). The
same rebuild that desyncs the on-chain verifier also silently desyncs
these Rust tests against the *locally compiled* `vk.rs` the same way --
`cargo test` doesn't error about a mismatched key either, it just fails
both tests that call `redeem` with a `HostError` deep in the panic
backtrace, with no hint that the fix is "regenerate the test vectors,"
not "debug the contract."

**Fix:** `scripts/demo.sh` now detects whether the project is already
deployed and, if so, runs `ctg upgrade verifier --if-changed` (same
contract ID, matching the CLI's own documented procedure) instead of
`ctg deploy`, then always re-runs `scripts/gen-test-vectors.mjs` before
`cargo test`. Safe to run from a fresh clone or against an existing
deployment either way.

**Suggested fix:** have `ctg deploy`'s `[skipped] verifier -- already
deployed` message compare the local embedded VK hash against the one
already live on-chain (both are cheaply readable: one from
`vk.rs`/the build artifacts, the other via a view call or the contract's
own storage) and warn explicitly -- "local verification key differs from
the one deployed at `<contractId>`; run `ctg upgrade verifier` first" --
rather than silently doing nothing. This single check would have saved
us the exact debugging loop above, and would save it for anyone building
a ZK verifier that outlives its first deploy.
