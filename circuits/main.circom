pragma circom 2.1.6;

include "../node_modules/circomlib/circuits/poseidon.circom";

// Recomputes a binary Merkle root from a leaf and its authentication path,
// and constrains it to equal a given root. `pathIndices[i] == 0` means the
// current node is the LEFT child at level i (sibling is the right child);
// `1` means the reverse. Each level's parent is Poseidon(left, right).
//
// This is a from-scratch implementation of a standard construction (the
// same shape used by e.g. Tornado Cash-style membership circuits), written
// independently for this project -- see docs/caatinga-friction-log.md for
// why a hand-written Merkle checker was necessary here rather than reusing
// a pre-built one.
template MerkleTreeChecker(depth) {
    signal input leaf;
    signal input root;
    signal input pathElements[depth];
    signal input pathIndices[depth];

    signal computedHash[depth + 1];
    signal left[depth];
    signal right[depth];
    component hashers[depth];

    computedHash[0] <== leaf;

    for (var i = 0; i < depth; i++) {
        // pathIndices[i] must be boolean (0 or 1).
        pathIndices[i] * (1 - pathIndices[i]) === 0;

        // Select (computedHash[i], pathElements[i]) as (left, right), or
        // swapped, based on pathIndices[i] -- without a conditional branch,
        // since Circom has none: both orderings are linear combinations.
        left[i] <== computedHash[i] + pathIndices[i] * (pathElements[i] - computedHash[i]);
        right[i] <== pathElements[i] + pathIndices[i] * (computedHash[i] - pathElements[i]);

        hashers[i] = Poseidon(2);
        hashers[i].inputs[0] <== left[i];
        hashers[i].inputs[1] <== right[i];
        computedHash[i + 1] <== hashers[i].out;
    }

    root === computedHash[depth];
}

// Proves "I know a secret whose commitment is a leaf of the allowlist tree
// rooted at `root`" without revealing the secret, which leaf, or any other
// member's identity -- and exposes a `nullifierHash` the verifying
// application can record to block the same member from redeeming twice,
// without that nullifier being linkable back to the member's commitment
// (it is a different Poseidon hash of the same secret, domain-separated by
// a fixed tag so the two hashes are computationally unrelated without
// knowing `secret`).
template AllowlistMembership(depth) {
    signal input secret;
    signal input pathElements[depth];
    signal input pathIndices[depth];

    signal input root;             // public: the allowlist's current Merkle root
    signal output nullifierHash;   // public: one-time-use tag for this secret

    component commitmentHasher = Poseidon(2);
    commitmentHasher.inputs[0] <== secret;
    commitmentHasher.inputs[1] <== 0; // domain tag: "commitment"

    component nullifierHasher = Poseidon(2);
    nullifierHasher.inputs[0] <== secret;
    nullifierHasher.inputs[1] <== 1; // domain tag: "nullifier" (!= commitment tag)
    nullifierHash <== nullifierHasher.out;

    component tree = MerkleTreeChecker(depth);
    tree.leaf <== commitmentHasher.out;
    tree.root <== root;
    for (var i = 0; i < depth; i++) {
        tree.pathElements[i] <== pathElements[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
}

// Depth 8 => a 256-leaf allowlist.
component main {public [root]} = AllowlistMembership(8);
