#!/usr/bin/env node
// Writes circuits/input.json for a chosen member of the demo allowlist
// built by build-allowlist.mjs, ready for `ctg zk prove main`.
//
// Usage: node scripts/make-proof-input.mjs <memberIndex>

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildTree, pathFor } from "./merkle.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ALLOWLIST_FILE = path.join(ROOT, ".artifacts", "allowlist.json");
const INPUT_FILE = path.join(ROOT, "circuits", "input.json");

const memberIndex = Number(process.argv[2] ?? 0);

async function main() {
  const allowlist = JSON.parse(await readFile(ALLOWLIST_FILE, "utf-8"));
  const member = allowlist.members[memberIndex];
  if (!member) {
    throw new Error(`No member at index ${memberIndex} (allowlist has ${allowlist.members.length})`);
  }

  const commitments = allowlist.members.map((m) => BigInt(m.commitment));
  const levels = buildTree(commitments);
  const { pathElements, pathIndices } = pathFor(levels, memberIndex);

  const input = {
    secret: member.secret,
    pathElements: pathElements.map((x) => x.toString()),
    pathIndices: pathIndices.map((x) => x.toString()),
    root: allowlist.root,
  };

  await writeFile(INPUT_FILE, JSON.stringify(input, null, 2) + "\n");
  console.log(`Wrote ${INPUT_FILE} for member #${memberIndex}`);
}

main();
