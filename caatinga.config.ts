import { defineConfig } from "@caatinga/core";

export default defineConfig({
  project: "caatinga-zk-allowlist",
  defaultNetwork: "testnet",
  contracts: {
    verifier: {
      path: "./contracts/verifier",
      wasm: "./contracts/verifier/target/wasm32v1-none/release/verifier.wasm",
      // The verifier's constructor stores the account allowed to call upgrade();
      // `ctg deploy --source <identity>` fills in that identity's address.
      deployArgs: { admin: "${source.address}" }
    },
    allowlist: {
      path: "./contracts/allowlist",
      wasm: "./contracts/allowlist/target/wasm32v1-none/release/allowlist.wasm",
      // Deployed after the verifier so its real contract ID is known.
      dependsOn: ["verifier"],
      deployArgs: {
        admin: "${source.address}",
        verifier: "${contracts.verifier.contractId}"
      }
    }
  },
  networks: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015"
    },
    mainnet: {
      rpcUrl: "https://mainnet.sorobanrpc.com",
      networkPassphrase: "Public Global Stellar Network ; September 2015"
    }
  },
  zk: {
    circuits: {
      main: {
        path: "./circuits",
        protocol: "groth16",
        curve: "bls12381",
        verifierContract: "verifier"
      }
    }
  }
});
