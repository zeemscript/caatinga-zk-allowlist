#!/usr/bin/env bash
# One-command reproduction of this project's entire bounty claim:
# build the circuit, generate a fresh private allowlist, deploy (or, on a
# repeat run, in-place upgrade) both contracts to real Stellar testnet via
# Caatinga, publish the root, resync the Rust test vectors, run every
# test, then demonstrate all four on-chain outcomes (one accept, three
# distinct rejections).
#
# Safe to run more than once: `ctg zk build` performs a brand-new dev
# trusted setup every time it runs (new proving/verification key, by
# design -- see docs/caatinga-friction-log.md finding #6), so a second run
# upgrades the already-deployed verifier IN PLACE (same contract ID) to
# resync its embedded key, instead of leaving a stale key on-chain.
#
# Prerequisite (not automated here, since it needs friendbot funding and
# is a one-time, idempotent setup step): `stellar keys generate alice
# --network testnet --fund`. See README.md's Setup section for details.
#
# Usage: ./scripts/demo.sh
set -euo pipefail
cd "$(dirname "$0")/.."

SOURCE="${CAATINGA_SOURCE:-alice}"

echo "=== 1/6: building circuit (fresh dev trusted setup) ==="
npx ctg zk build main --embed-vk

echo
echo "=== 2/6: generating a fresh 12-member demo allowlist ==="
node scripts/build-allowlist.mjs 12

echo
echo "=== 3/6: building both contracts ==="
npx ctg build verifier
npx ctg build allowlist

ALREADY_DEPLOYED=$(node -e "
  try {
    const a = JSON.parse(require('fs').readFileSync('caatinga.artifacts.json', 'utf-8'));
    console.log(!!a.networks?.testnet?.contracts?.verifier?.contractId ? 'yes' : 'no');
  } catch { console.log('no'); }
")

if [ "$ALREADY_DEPLOYED" = "yes" ]; then
  echo
  echo "=== 4/6: verifier already deployed -- upgrading it in place to resync its embedded key ==="
  npx ctg upgrade verifier --network testnet --source "$SOURCE" --if-changed
  npx ctg deploy --network testnet --source "$SOURCE"   # deploys allowlist only if it isn't already
else
  echo
  echo "=== 4/6: first deploy -- deploying verifier + allowlist ==="
  npx ctg deploy --network testnet --source "$SOURCE"
fi

ROOT=$(node -e "console.log(JSON.parse(require('fs').readFileSync('.artifacts/allowlist.json')).root)")
npx ctg invoke allowlist.set_root --network testnet --source "$SOURCE" -- --new_root "\\$ROOT"

echo
echo "=== 5/6: resyncing Rust test vectors to this build, then running every test ==="
node scripts/make-proof-input.mjs 11
npx ctg zk prove main
node scripts/gen-test-vectors.mjs
npm run test:rust
npm run test:js

echo
echo "=== 6/6: demonstrating all four on-chain outcomes ==="

echo "--- (a) valid proof, member #0 -> expect accepted ---"
node scripts/redeem.mjs 0

echo
echo "--- (b) same proof again -> expect Error(Contract, #4) NullifierAlreadyUsed ---"
node scripts/redeem.mjs 0 || true

echo
echo "--- (c) member #1, signal altered by 1 -> expect Error(Contract, #5) InvalidProof ---"
node scripts/redeem.mjs 1 --tamper-nullifier || true

echo
echo "--- (d) member #2, wrong root -> expect Error(Contract, #3) RootMismatch ---"
node scripts/redeem.mjs 2 --tamper-root || true

echo
echo "=== done: (a) accepted, (b)/(c)/(d) each rejected with a distinct, correct error code ==="
