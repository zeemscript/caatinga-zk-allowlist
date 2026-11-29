#!/usr/bin/env node
// Builds a demo allowlist: generates MEMBER_COUNT random member secrets,
// computes their commitments, builds the depth-8 Merkle tree, and writes
// everything needed later (by make-proof-input.mjs and the demo scripts)
// to .artifacts/allowlist.json. In a real deployment the commitments would
// come from members registering independently (each keeps their own
// `secret` private and only ever publishes `commitmentOf(secret)`); this
// script plays the role of that off-chain registration step for a demo.

import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildTree, commitmentOf, randomSecret, rootOf } from "./merkle.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, ".artifacts");
const OUT_FILE = path.join(OUT_DIR, "allowlist.json");

const MEMBER_COUNT = Number(process.argv[2] ?? 12);

function toJson(obj) {
  return JSON.stringify(
    obj,
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
    2
  );
}

async function main() {
  const secrets = Array.from({ length: MEMBER_COUNT }, () => randomSecret());
  const commitments = secrets.map(commitmentOf);
  const levels = buildTree(commitments);
  const root = rootOf(levels);

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(
    OUT_FILE,
    toJson({
      depth: 8,
      memberCount: MEMBER_COUNT,
      root,
      members: secrets.map((secret, i) => ({ index: i, secret, commitment: commitments[i] })),
    })
  );

  console.log(`Wrote ${OUT_FILE}`);
  console.log(`  members: ${MEMBER_COUNT}`);
  console.log(`  root:    ${root.toString()}`);
}

main();
