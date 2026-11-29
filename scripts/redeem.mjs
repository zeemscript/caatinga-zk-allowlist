#!/usr/bin/env node
// Submits a real `allowlist.redeem` call on-chain, using the generated
// Groth16 proof (.artifacts/zk/main/proof.json + public.json) and the
// same proof-argument encoding Caatinga's own `ctg zk invoke` uses
// (@caatinga/zk's serializeProof -> hex-encoded G1/G2 point bytes), since
// `redeem`'s `proof: Proof` argument has the identical shape as the
// verifier's `verify_proof_embedded`.
//
// Usage: node scripts/redeem.mjs [memberIndex] [--tamper-nullifier] [--tamper-root] [--source <alias>]
//
// With a memberIndex given, this first regenerates circuits/input.json
// and re-proves for that specific allowlist member (via
// make-proof-input.mjs + `ctg zk prove main`) before redeeming, so each
// member index always submits a fresh, real proof of their own
// membership rather than reusing whatever proof.json happened to be on
// disk. Omit it to redeem whatever proof is already in .artifacts/zk/main.

import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serializeProof } from "@caatinga/zk";
import { concatG1Bytes, concatG2Bytes } from "@caatinga/zk/browser";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ZK_DIR = path.join(ROOT, ".artifacts", "zk", "main");

const args = process.argv.slice(2);
const tamperNullifier = args.includes("--tamper-nullifier");
const tamperRoot = args.includes("--tamper-root");
const sourceIdx = args.indexOf("--source");
const source = sourceIdx >= 0 ? args[sourceIdx + 1] : "alice";
let positional;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--source") {
    i++; // skip this flag's value
    continue;
  }
  if (args[i].startsWith("--")) continue; // boolean flag, no value to skip
  positional = args[i];
  break;
}
const memberIndex = positional !== undefined ? Number(positional) : undefined;

function reproveFor(index) {
  console.log(`regenerating proof for member #${index}...`);
  execFileSync("node", [path.join(__dirname, "make-proof-input.mjs"), String(index)], {
    cwd: ROOT,
    stdio: "inherit",
  });
  execFileSync("npx", ["--yes", "@caatinga/cli@3.14.0", "zk", "prove", "main"], {
    cwd: ROOT,
    stdio: "inherit",
  });
}

function hex(bytes) {
  return Buffer.from(bytes).toString("hex");
}

async function main() {
  if (memberIndex !== undefined) {
    reproveFor(memberIndex);
  }

  const proofJson = JSON.parse(await readFile(path.join(ZK_DIR, "proof.json"), "utf-8"));
  const [nullifierHashDec, rootDec] = JSON.parse(
    await readFile(path.join(ZK_DIR, "public.json"), "utf-8")
  );

  const serialized = serializeProof(proofJson);
  const proofArg = JSON.stringify({
    a: hex(concatG1Bytes(serialized.a)),
    b: hex(concatG2Bytes(serialized.b)),
    c: hex(concatG1Bytes(serialized.c)),
  });

  let nullifierHash = BigInt(nullifierHashDec);
  let root = BigInt(rootDec);
  if (tamperNullifier) nullifierHash += 1n;
  if (tamperRoot) root += 1n;

  console.log(`redeem: nullifier_hash=${nullifierHash} root=${root} (tampered: nullifier=${tamperNullifier}, root=${tamperRoot})`);

  const cliArgs = [
    "--yes",
    "@caatinga/cli@3.14.0",
    "invoke",
    "allowlist.redeem",
    "--network",
    "testnet",
    "--source",
    source,
    "--",
    "--nullifier_hash",
    `\\${nullifierHash.toString()}`,
    "--root",
    `\\${root.toString()}`,
    "--proof",
    proofArg,
  ];

  try {
    const out = execFileSync("npx", cliArgs, { cwd: ROOT, encoding: "utf-8" });
    console.log(out);
  } catch (err) {
    console.log("--- ctg invoke failed (this may be the expected outcome) ---");
    console.log(err.stdout?.toString() ?? "");
    console.error(err.stderr?.toString() ?? String(err));
    process.exitCode = 1;
  }
}

main();
