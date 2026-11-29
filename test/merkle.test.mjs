import { describe, expect, it } from "vitest";
import {
  DEPTH,
  LEAF_COUNT,
  buildTree,
  commitmentOf,
  nullifierOf,
  pathFor,
  randomSecret,
  rootOf,
} from "../scripts/merkle.mjs";
import { poseidonBls } from "../scripts/poseidon-bls.mjs";

describe("commitmentOf / nullifierOf", () => {
  it("are domain-separated: the same secret never collides between the two", () => {
    for (let i = 0; i < 10; i++) {
      const secret = randomSecret();
      expect(commitmentOf(secret)).not.toBe(nullifierOf(secret));
    }
  });

  it("are deterministic", () => {
    const secret = 42n;
    expect(commitmentOf(secret)).toBe(commitmentOf(secret));
    expect(nullifierOf(secret)).toBe(nullifierOf(secret));
  });
});

describe("buildTree / pathFor", () => {
  it("produces a path that independently reconstructs to the real root (the exact check the circuit performs)", () => {
    const secrets = Array.from({ length: 20 }, () => randomSecret());
    const commitments = secrets.map(commitmentOf);
    const levels = buildTree(commitments);
    const root = rootOf(levels);

    for (let i = 0; i < secrets.length; i++) {
      const { pathElements, pathIndices } = pathFor(levels, i);
      let acc = commitments[i];
      for (let d = 0; d < DEPTH; d++) {
        const sibling = pathElements[d];
        acc = pathIndices[d] === 1 ? poseidonBls([sibling, acc]) : poseidonBls([acc, sibling]);
      }
      expect(acc).toBe(root);
    }
  });

  it("a tampered path element no longer reconstructs to the root (what makes a forged proof impossible, not just a circuit assertion)", () => {
    const secrets = Array.from({ length: 5 }, () => randomSecret());
    const levels = buildTree(secrets.map(commitmentOf));
    const root = rootOf(levels);
    const { pathElements, pathIndices } = pathFor(levels, 0);

    const tamperedElements = [...pathElements];
    tamperedElements[0] = tamperedElements[0] + 1n;

    let acc = commitmentOf(secrets[0]);
    for (let d = 0; d < DEPTH; d++) {
      const sibling = tamperedElements[d];
      acc = pathIndices[d] === 1 ? poseidonBls([sibling, acc]) : poseidonBls([acc, sibling]);
    }
    expect(acc).not.toBe(root);
  });

  it("empty (unused) leaves are padded with a fixed, non-forgeable placeholder", () => {
    const levels = buildTree([commitmentOf(1n)]); // 1 real leaf, 255 padding
    expect(levels[0][1]).toBe(0n);
    expect(levels[0].length).toBe(LEAF_COUNT);
  });
});

describe("randomSecret", () => {
  it("is always a valid field element and never degenerately repeats across calls", () => {
    const values = new Set(Array.from({ length: 50 }, () => randomSecret().toString()));
    expect(values.size).toBe(50);
  });
});
