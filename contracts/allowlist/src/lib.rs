#![no_std]
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype,
    crypto::bls12_381::{Bls12381Fr as Fr, Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine},
    vec, Address, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AllowlistError {
    AdminNotSet = 1,
    RootNotSet = 2,
    RootMismatch = 3,
    NullifierAlreadyUsed = 4,
    InvalidProof = 5,
    VerifierNotSet = 6,
}

/// Mirrors the Groth16 verifier scaffold's `Proof` type field-for-field, so
/// values constructed here cross the contract-call boundary cleanly. This
/// contract never needs the verifier's own error type, so it declares its
/// own minimal one for the cross-call client instead of depending on the
/// verifier crate.
#[derive(Clone)]
#[contracttype]
pub struct Proof {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierError {
    Unexpected = 0,
}

#[contractclient(name = "VerifierClient")]
pub trait VerifierInterface {
    fn verify_proof_embedded(env: Env, proof: Proof, pub_signals: Vec<Fr>) -> Result<bool, VerifierError>;
}

#[contracttype]
pub enum DataKey {
    Admin,
    Verifier,
    Root,
    Nullifier(Fr),
}

#[contract]
pub struct Allowlist;

#[contractimpl]
impl Allowlist {
    /// `verifier` is the Caatinga-deployed Groth16 verifier's contract ID,
    /// built with `ctg zk build main --embed-vk` for this project's circuit.
    /// The root starts unset; call `set_root` once the off-chain allowlist
    /// tree has been built (see scripts/build-allowlist.mjs).
    pub fn __constructor(env: Env, admin: Address, verifier: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Verifier, &verifier);
    }

    pub fn admin(env: Env) -> Result<Address, AllowlistError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(AllowlistError::AdminNotSet)
    }

    pub fn verifier(env: Env) -> Result<Address, AllowlistError> {
        env.storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(AllowlistError::VerifierNotSet)
    }

    pub fn root(env: Env) -> Result<Fr, AllowlistError> {
        env.storage()
            .instance()
            .get(&DataKey::Root)
            .ok_or(AllowlistError::RootNotSet)
    }

    /// Admin-gated: publish a new allowlist Merkle root (e.g. after
    /// membership changes). Nullifiers already recorded stay recorded --
    /// rotating the root does not let anyone redeem twice. See
    /// docs/threat-model.md for what this contract does and does not
    /// guarantee across a root rotation.
    pub fn set_root(env: Env, new_root: Fr) -> Result<(), AllowlistError> {
        Self::admin(env.clone())?.require_auth();
        env.storage().instance().set(&DataKey::Root, &new_root);
        Ok(())
    }

    /// Replaces the contract WASM in place, keeping the contract ID. Only
    /// the admin may call it.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), AllowlistError> {
        Self::admin(env.clone())?.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }

    pub fn is_nullifier_used(env: Env, nullifier_hash: Fr) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Nullifier(nullifier_hash))
    }

    /// Redeems a one-time allowlist benefit by proving, in zero knowledge,
    /// membership in the tree committed to by the current `root` --
    /// without revealing which member, or any other member's identity.
    ///
    /// `nullifier_hash` and `root` must appear in exactly this order: they
    /// are the circuit's public signals in the order Circom assigns them
    /// (its one declared output, `nullifierHash`, then its one declared
    /// public input, `root` -- verified empirically against a real proof's
    /// `public.json`; see docs/caatinga-friction-log.md).
    ///
    /// On success, `nullifier_hash` is recorded so the same secret can
    /// never redeem again. Returns `InvalidProof` for a cryptographically
    /// invalid proof, a proof for different public signals, or a proof
    /// verified against a different circuit/verification key -- the
    /// verifier contract cannot distinguish those cases from each other,
    /// nor can this one.
    pub fn redeem(env: Env, nullifier_hash: Fr, root: Fr, proof: Proof) -> Result<(), AllowlistError> {
        let current_root = Self::root(env.clone())?;
        if root != current_root {
            return Err(AllowlistError::RootMismatch);
        }

        let key = DataKey::Nullifier(nullifier_hash.clone());
        if env.storage().persistent().has(&key) {
            return Err(AllowlistError::NullifierAlreadyUsed);
        }

        let verifier_id = Self::verifier(env.clone())?;
        let pub_signals: Vec<Fr> = vec![&env, nullifier_hash.clone(), root];

        let client = VerifierClient::new(&env, &verifier_id);
        let verified = client.try_verify_proof_embedded(&proof, &pub_signals);

        if !matches!(verified, Ok(Ok(true))) {
            return Err(AllowlistError::InvalidProof);
        }

        env.storage().persistent().set(&key, &true);
        Ok(())
    }
}

mod test;
