# Caatinga ZK Allowlist

![Network](https://img.shields.io/badge/network-Stellar%20testnet-7B2FFE)
![License](https://img.shields.io/badge/license-MIT-blue)
![Tests](https://img.shields.io/badge/tests-21%20passing-34D399)
![Proof](https://img.shields.io/badge/proof%20system-Groth16%20%2F%20BLS12--381-orange)

An original Circom circuit, deployed as a Soroban application via
[Caatinga](https://github.com/Dione-b/caatinga), built for the
[GrantFox × NearX Caatinga Bounties](https://bounties.grantfox.xyz/events/caatinga-bounties)
hackathon, **Zero-Knowledge & Privacy** lane.

Prove you're a member of a private, 256-person allowlist — and redeem a
one-time on-chain benefit — **without ever revealing which member you
are**, using a from-scratch Merkle-membership + nullifier circuit verified
on real Stellar testnet via a Groth16/BLS12-381 proof. Every claim below
was exercised for real against live testnet; nothing is simulated.

> New to ZK or Soroban? You don't need prior background to run this —
> follow [Setup](#setup) top to bottom, or run `npm run demo` for the
> one-command version (build, deploy/upgrade, test, and demonstrate all
> four on-chain outcomes).

## Bounty checklist, at a glance

| Rule | Status | Where |
|---|---|---|
| Use Caatinga's ZK workflow (`ctg zk init`/`ctg zk build`) | ✅ | scaffolded with `ctg zk init --minimal`, built with `ctg zk build main --embed-vk` |
| Implement an original circuit, not the default template | ✅ | [`circuits/main.circom`](circuits/main.circom) — hand-written Merkle-membership + domain-separated nullifier, not the scaffold's identity/multiplier circuit |
| Deploy a proof verifier to Stellar testnet using Caatinga | ✅ | `ctg deploy`, both `verifier` and `allowlist` — see [Live, on real testnet](#live-on-real-testnet) |
| Demonstrate a valid proof accepted / invalid proof rejected on-chain | ✅ | [Demonstrated live, on-chain](#demonstrated-live-on-chain) — a real redemption, a replay, a tampered proof, and a wrong root, all against deployed testnet contracts |
| Document the threat model | ✅ | [`docs/threat-model.md`](docs/threat-model.md) |
| Public GitHub repository with circuit, verifier, proof scripts | ✅ | this repo |
| Reproducible deployment instructions | ✅ | [Setup](#setup), or `npm run demo` ([`scripts/demo.sh`](scripts/demo.sh)) for one command end to end |
| Automated test demonstrating invalid-proof rejection | ✅ | 4 Rust tests against the *real* deployed verifier logic (not a mock) + 11 JS tests — [Testing](#testing) |
| Demo video (≤3 min) | ✅ | linked in the GrantFox submission |
| Caatinga friction log | ✅ | [`docs/caatinga-friction-log.md`](docs/caatinga-friction-log.md) — including a real cryptographic correctness trap found and fixed |

## What this proves, in one sentence

"I know a secret in this 256-member allowlist" — without saying which
one, and without being able to redeem twice, because a deterministic
one-time nullifier is bound to the secret but mathematically unlinkable
to it.

## Architecture

```mermaid
flowchart LR
    subgraph offchain["Off-chain (member's machine)"]
        S["Member's secret"] -->|"Poseidon(secret, 0)"| C["Commitment = leaf"]
        S -->|"Poseidon(secret, 1)"| N["nullifierHash"]
        C --> T["256-leaf Merkle tree"]
        T --> R["root"]
        S --> P["Groth16 proof generation"]
        R --> P
    end
    P -->|"proof + nullifierHash + root"| A
    subgraph onchain["On-chain (Soroban, Stellar testnet)"]
        A["allowlist contract"] -->|"cross-call verify_proof_embedded"| V["verifier contract<br/>Caatinga groth16_verifier"]
        A -->|"record nullifierHash once"| NDB[("nullifier set")]
    end
```

- **Circuit** (`circuits/main.circom`): proves knowledge of `secret` such
  that `Poseidon(secret, 0)` is a leaf of the tree rooted at the public
  `root`, and exposes `nullifierHash = Poseidon(secret, 1)` as a public
  output — a from-scratch `MerkleTreeChecker` template, not Caatinga's
  default multiplier/identity scaffold.
- **Verifier contract** (`contracts/verifier`): Caatinga's own generic,
  circuit-agnostic `groth16_verifier` pattern, deployed unmodified with
  `--embed-vk` for this circuit's verification key.
- **Allowlist contract** (`contracts/allowlist`): the actual "application"
  — admin-settable `root`, cross-calls the verifier, and records
  `nullifierHash` so the same secret can never redeem twice.

## Live, on real testnet

| Contract | ID |
|---|---|
| `verifier` | `CB5ADVZWPPC7X3VYRGKA23NEEBPARQ62TLKVQBRYJM37ZFVM6WOXROPF` |
| `allowlist` | `CA3NICTAFI67FCTD4S7KQ5GWA64V43HYW6KUFHCUHRETA2Q7AVURYFX7` |

Both committed in [`caatinga.artifacts.json`](caatinga.artifacts.json),
written by `ctg deploy` — the `allowlist` entry's `verifier` constructor
argument was resolved automatically from
`${contracts.verifier.contractId}` via Caatinga's dependency graph
(`dependsOn: ["verifier"]`), never hand-copied.

## Demonstrated live, on-chain

All four of these are real `stellar contract invoke` calls against the
contracts above — run `node scripts/redeem.mjs` yourself to reproduce them
(see [Setup](#setup)):

1. **Valid proof, accepted.** A real Groth16 proof for a real member of a
   12-person demo allowlist, redeemed successfully.
   `is_nullifier_used` flips from `false` to `true`.
2. **Replay, rejected.** The exact same valid proof submitted again:
   `Error(Contract, #4)` — `NullifierAlreadyUsed`.
3. **Tampered proof, rejected.** The same real proof, checked against a
   public signal altered by 1: `Error(Contract, #5)` — `InvalidProof`.
   This is the verifier's actual Groth16 pairing check failing on-chain,
   not an application-level shortcut.
4. **Wrong root, rejected.** The same real proof, checked against a root
   that doesn't match the contract's current one:
   `Error(Contract, #3)` — `RootMismatch`, caught before ever calling the
   verifier.

## Setup

### Prerequisites

- Node.js 22+
- Rust (`cargo test` targets native, not wasm, so no extra Rust target
  needed for testing — `wasm32v1-none` is only needed to build/deploy)
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli) 23.0.0+

```bash
npm install -g @caatinga/cli@3.14.0
```

### 1. Install dependencies

```bash
npm install
```

Installs `circomlib`/`circomlibjs` (circuit include + constants source —
see [Caveat on `circomlibjs`](#caveat-on-circomlibjs) below) alongside
Caatinga's own tooling.

### 2. Build the circuit and generate a demo allowlist

```bash
npx ctg zk build main --embed-vk     # compiles circuits/main.circom, dev trusted setup
node scripts/build-allowlist.mjs 12  # generates 12 demo member secrets + the Merkle tree
node scripts/make-proof-input.mjs 0  # writes circuits/input.json for member #0
npx ctg zk prove main                # generates .artifacts/zk/main/proof.json + public.json
```

### 3. Create a signing identity and deploy both contracts

```bash
stellar keys generate alice --network testnet --fund
npx ctg build verifier
npx ctg build allowlist
npx ctg deploy --network testnet --source alice   # deploys verifier, then allowlist (dependsOn)
```

### 4. Publish the allowlist's root and redeem

```bash
ROOT=$(node -e "console.log(JSON.parse(require('fs').readFileSync('.artifacts/allowlist.json')).root)")
npx ctg invoke allowlist.set_root --network testnet --source alice -- --new_root "\\$ROOT"

node scripts/redeem.mjs 0                      # member #0's real proof -> accepted
node scripts/redeem.mjs 0                      # same proof again -> NullifierAlreadyUsed
node scripts/redeem.mjs 1 --tamper-nullifier   # member #1, signal altered -> InvalidProof
node scripts/redeem.mjs 2 --tamper-root        # member #2, wrong root -> RootMismatch
```

(If a CLI command fails with a bare `dns error`/`fetch failed` behind a
proxy or sandboxed CI, see
[friction log items #2–3 from our companion submission](https://github.com/zeemscript/caatinga-price-oracle/blob/main/docs/caatinga-friction-log.md) —
same Stellar-tooling-ecosystem issue, same fixes.)

> **Re-running step 2 against an already-deployed project?** `ctg zk
> build` performs a brand-new trusted setup every time, which silently
> desyncs the on-chain verifier's embedded key from step 3's deploy (it
> gets skipped as "already deployed"). Run `npx ctg upgrade verifier
> --network testnet --source alice --if-changed` afterward to resync it
> in place (same contract ID), then `node scripts/gen-test-vectors.mjs`
> to resync the Rust tests too — see
> [friction log finding #6](docs/caatinga-friction-log.md#6-ctg-zk-build---embed-vk-performs-a-brand-new-trusted-setup-every-time-it-runs-and-ctg-deploy-silently-skips-an-already-deployed-verifier----the-two-combined-silently-desync-an-on-chain-contract-from-its-own-repo).
> `npm run demo` (below) handles this automatically.

## Testing

```bash
npm run test:rust   # 10 contract tests: 6 verifier (Caatinga's own) + 4 allowlist (ours)
npm run test:js     # 11 tests: Poseidon-over-BLS12-381 correctness + Merkle tree logic
npm test             # both
```

The 4 allowlist contract tests deploy the **real** verifier contract
crate in-process (not a mock) with its real embedded verification key for
this circuit, and a **real** Groth16 proof generated by this project's own
circuit — embedded via `scripts/gen-test-vectors.mjs` so the 300-digit
coordinates are never hand-transcribed:

- `accepts_a_real_valid_proof_once`
- `rejects_replay_of_the_same_nullifier`
- `rejects_a_tampered_public_signal`
- `rejects_wrong_root`

## Threat model

See [`docs/threat-model.md`](docs/threat-model.md): exactly what the
proof guarantees (membership, zero-knowledge, one-time redemption,
root-binding), and what it explicitly does not (dev trusted setup,
non-purpose-generated Poseidon parameters, centralized root
administration, front-running considerations, and more) — including one
limitation (no recipient-binding) that would matter a great deal the
moment this design is extended to pay out a reward, flagged before anyone
asked.

## Caatinga friction log

See [`docs/caatinga-friction-log.md`](docs/caatinga-friction-log.md).
Headline finding: `circomlib`'s Poseidon hash is parameterized for
BN254's scalar field, not BLS12-381 (the only curve Caatinga's ZK module
supports) — compiling it under `-p bls12381` neither fails nor warns, it
silently produces a different, non-standard permutation, which would
make an off-chain Merkle tree built with the obvious tool
(`circomlibjs`'s `buildPoseidon()`) never match what the circuit actually
computes. Found, diagnosed, fixed (`scripts/poseidon-bls.mjs`), and
validated two independent ways before being trusted for anything real —
see the friction log for the full story, including why this sits
directly in the path of this bounty lane's own suggested example
projects.

## Caveat on `circomlibjs`

`npm audit` flags `circomlibjs`'s transitive dependency on an old
`ethers`/`elliptic`. We depend on `circomlibjs` only to read its bundled
`src/poseidon_constants_opt.js` data file (see the friction log) — no
code path in this repo ever calls `ethers` or `elliptic`. Downgrading to
avoid the advisory would risk losing that exact file (a breaking version
change) for no actual security benefit here, so this is a deliberate,
assessed tradeoff, not an oversight.

## License

MIT
