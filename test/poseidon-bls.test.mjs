import { describe, expect, it } from "vitest";
import { poseidonBls, BLS12_381_FR } from "../scripts/poseidon-bls.mjs";

describe("poseidonBls", () => {
  it("matches a real compiled Circom circuit's witness (2 inputs, under -p bls12381)", () => {
    // Ground truth obtained by compiling a one-off Poseidon(2) test circuit
    // with circom -p bls12381 and reading the witness directly -- see
    // docs/caatinga-friction-log.md finding #1 for how/why this check exists.
    expect(poseidonBls([1n, 2n]).toString()).toBe(
      "45600944414554403871798976199491457883572483230756428072454398611940799568185"
    );
  });

  it("matches a second, separately compiled Circom circuit's witness (1 input, under -p bls12381)", () => {
    // Ground truth obtained the same way as the check above, but from an
    // independently compiled Poseidon(1) circuit, to rule out a check that
    // only happens to pass for one specific arity.
    expect(poseidonBls([12345n]).toString()).toBe(
      "30210038655452570927876935731677491109181541264348558594944850742778338046562"
    );
  });

  it("is deterministic and sensitive to every input", () => {
    const a = poseidonBls([7n, 9n]);
    const b = poseidonBls([7n, 9n]);
    const c = poseidonBls([9n, 7n]);
    const d = poseidonBls([7n, 10n]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
  });

  it("always returns a value strictly less than the BLS12-381 scalar field prime", () => {
    for (const inputs of [[1n], [1n, 2n], [123456789n, 987654321n]]) {
      expect(poseidonBls(inputs) < BLS12_381_FR).toBe(true);
    }
  });

  it("rejects an unsupported arity rather than silently misbehaving", () => {
    expect(() => poseidonBls([])).toThrow();
  });
});
