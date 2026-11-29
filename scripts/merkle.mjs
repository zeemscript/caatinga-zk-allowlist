import { poseidonBls, BLS12_381_FR } from "./poseidon-bls.mjs";

export const DEPTH = 8;
export const LEAF_COUNT = 2 ** DEPTH; // 256

/** Deterministic placeholder for unused leaves -- never a valid commitment output. */
export const EMPTY_LEAF = 0n;

function hash2(a, b) {
  return poseidonBls([a, b]);
}

/** secret -> allowlist commitment (leaf value). Domain tag 0 separates this from the nullifier hash. */
export function commitmentOf(secret) {
  return poseidonBls([BigInt(secret), 0n]);
}

/** secret -> nullifier hash. Domain tag 1 keeps it unlinkable to the commitment without the secret. */
export function nullifierOf(secret) {
  return poseidonBls([BigInt(secret), 1n]);
}

/** Builds all levels of a fixed depth-DEPTH tree from a list of leaves (padded with EMPTY_LEAF). */
export function buildTree(leaves) {
  if (leaves.length > LEAF_COUNT) {
    throw new Error(`merkle: too many leaves (${leaves.length} > ${LEAF_COUNT})`);
  }
  const level0 = Array.from({ length: LEAF_COUNT }, (_, i) => leaves[i] ?? EMPTY_LEAF);
  const levels = [level0];
  for (let d = 0; d < DEPTH; d++) {
    const prev = levels[d];
    const next = [];
    for (let i = 0; i < prev.length; i += 2) {
      next.push(hash2(prev[i], prev[i + 1]));
    }
    levels.push(next);
  }
  return levels; // levels[0] = leaves, levels[DEPTH] = [root]
}

export function rootOf(levels) {
  return levels[DEPTH][0];
}

/** Authentication path (siblings + left/right indices) for leaf index `index`. */
export function pathFor(levels, index) {
  const pathElements = [];
  const pathIndices = [];
  let idx = index;
  for (let d = 0; d < DEPTH; d++) {
    const isRight = idx % 2 === 1;
    const siblingIdx = isRight ? idx - 1 : idx + 1;
    pathElements.push(levels[d][siblingIdx]);
    pathIndices.push(isRight ? 1 : 0);
    idx = Math.floor(idx / 2);
  }
  return { pathElements, pathIndices };
}

export function randomSecret() {
  // A field element strictly less than BLS12-381's Fr, from 31 random bytes
  // (248 bits < 255-bit modulus, so no rejection sampling needed).
  const bytes = new Uint8Array(31);
  crypto.getRandomValues(bytes);
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v % BLS12_381_FR;
}
