// Poseidon hash, ported to the BLS12-381 scalar field.
//
// Why this exists: circomlib's circuits/poseidon.circom ships round
// constants/MDS-matrix data generated for BN254's scalar field (see
// node_modules/circomlib/circuits/poseidon_constants.circom's header
// comment citing the BN254 prime). Caatinga's ZK module only supports
// BLS12-381 (`circom ... -p bls12381`); compiling circomlib's Poseidon
// circuit under that flag does not fail -- circom just reduces every
// constant mod the BLS12-381 prime instead. Reproducing a matching hash
// off-chain (to build a Merkle tree / witness inputs) therefore requires
// the SAME algorithm and the SAME published constants, but with every
// field operation reduced mod BLS12-381's prime instead of BN254's.
//
// This module re-implements circomlibjs's reference "optimized Poseidon"
// algorithm (src/poseidon_opt.js) from scratch using plain BigInt
// arithmetic mod BLS12-381's Fr, reusing circomlibjs's published
// constants table as data (not code) -- read from the installed
// `circomlibjs` package at runtime, never vendored/copied into this
// repo. See docs/caatinga-friction-log.md for the full story and the
// validation this port was checked against.

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const BLS12_381_FR =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

// circomlibjs's package.json only declares an "exports" entry for ".", so
// resolving "circomlibjs/package.json" directly is refused by Node's package
// encapsulation. Resolve the (exported) main entry instead and walk up to
// the package root from there.
const require = createRequire(import.meta.url);
const circomlibjsMainPath = require.resolve("circomlibjs");
let circomlibjsRoot = path.dirname(circomlibjsMainPath);
while (!require("node:fs").existsSync(path.join(circomlibjsRoot, "package.json"))) {
  const parent = path.dirname(circomlibjsRoot);
  if (parent === circomlibjsRoot) {
    throw new Error("poseidon-bls: could not locate circomlibjs package root");
  }
  circomlibjsRoot = parent;
}
const constantsPath = path.join(circomlibjsRoot, "src", "poseidon_constants_opt.js");

const { default: rawConstants } = await import(pathToFileURL(constantsPath).href);

function toFieldElement(value) {
  if (typeof value === "bigint") return value % BLS12_381_FR;
  if (typeof value === "string") return BigInt(value) % BLS12_381_FR;
  throw new Error(`poseidon-bls: unexpected constant type ${typeof value}`);
}

function mapDeep(value) {
  return Array.isArray(value) ? value.map(mapDeep) : toFieldElement(value);
}

const C_ALL = mapDeep(rawConstants.C);
const S_ALL = mapDeep(rawConstants.S);
const M_ALL = mapDeep(rawConstants.M);
const P_ALL = mapDeep(rawConstants.P);

const N_ROUNDS_F = 8;
const N_ROUNDS_P = [56, 57, 56, 60, 60, 63, 64, 63, 60, 66, 60, 65, 70, 60, 64, 68];

const fAdd = (a, b) => (a + b) % BLS12_381_FR;
const fMul = (a, b) => (a * b) % BLS12_381_FR;
const pow5 = (a) => {
  const a2 = fMul(a, a);
  const a4 = fMul(a2, a2);
  return fMul(a4, a);
};

/**
 * Poseidon(inputs) over BLS12-381's scalar field, matching what a Circom
 * circuit using circomlib's `Poseidon(n)` template computes when compiled
 * with `-p bls12381`. `inputs` are field elements as bigint/number/string.
 */
export function poseidonBls(inputs) {
  if (inputs.length < 1 || inputs.length > N_ROUNDS_P.length) {
    throw new Error(`poseidon-bls: unsupported arity ${inputs.length}`);
  }

  const t = inputs.length + 1;
  const nRoundsP = N_ROUNDS_P[t - 2];
  const C = C_ALL[t - 2];
  const S = S_ALL[t - 2];
  const M = M_ALL[t - 2];
  const P = P_ALL[t - 2];

  let state = [0n, ...inputs.map(toFieldElement)];
  state = state.map((a, i) => fAdd(a, C[i]));

  for (let r = 0; r < N_ROUNDS_F / 2 - 1; r++) {
    state = state.map(pow5);
    state = state.map((a, i) => fAdd(a, C[(r + 1) * t + i]));
    state = state.map((_, i) => state.reduce((acc, a, j) => fAdd(acc, fMul(M[j][i], a)), 0n));
  }

  state = state.map(pow5);
  state = state.map((a, i) => fAdd(a, C[(N_ROUNDS_F / 2 - 1 + 1) * t + i]));
  state = state.map((_, i) => state.reduce((acc, a, j) => fAdd(acc, fMul(P[j][i], a)), 0n));

  for (let r = 0; r < nRoundsP; r++) {
    state[0] = pow5(state[0]);
    state[0] = fAdd(state[0], C[(N_ROUNDS_F / 2 + 1) * t + r]);

    const s0 = state.reduce((acc, a, j) => fAdd(acc, fMul(S[(t * 2 - 1) * r + j], a)), 0n);
    for (let k = 1; k < t; k++) {
      state[k] = fAdd(state[k], fMul(state[0], S[(t * 2 - 1) * r + t + k - 1]));
    }
    state[0] = s0;
  }

  for (let r = 0; r < N_ROUNDS_F / 2 - 1; r++) {
    state = state.map(pow5);
    state = state.map((a, i) => fAdd(a, C[(N_ROUNDS_F / 2 + 1) * t + nRoundsP + r * t + i]));
    state = state.map((_, i) => state.reduce((acc, a, j) => fAdd(acc, fMul(M[j][i], a)), 0n));
  }

  state = state.map(pow5);
  state = state.map((_, i) => state.reduce((acc, a, j) => fAdd(acc, fMul(M[j][i], a)), 0n));

  return state[0];
}
