#![no_std]

//! # Orbit402 Escrow (`orbit402_escrow`)
//!
//! On-chain Soroban settlement and AI-agent micro-budget escrow contract for the
//! Orbit402 Stellar x402 payment gateway & Remote MCP server.
//!
//! ## Core Capabilities
//! - **Direct x402 Tool Settlement (`pay_for_tool`)**: Atomically transfers SEP-41
//!   tokens from `payer` to `treasury`, enforces on-chain cryptographic replay
//!   protection keyed by `challenge_hash: BytesN<32>`, persists an immutable
//!   `Receipt`, updates global `Stats`, and emits a structured contract event.
//! - **Autonomous AI Agent Micro-Budget Escrow (`deposit_budget`, `spend_budget`,
//!   `withdraw_budget`, `get_budget`)**: Lets autonomous agents pre-fund an escrow
//!   balance and settle micro-payments per tool call with strict authorization,
//!   balance enforcement, and replay protection.
//! - **Permissionless Read Views (`get_receipt`, `get_stats`, `get_budget`,
//!   `get_config`)**: Queryable by Cloudflare Workers and auditors via Soroban RPC
//!   `simulateTransaction` without submitting a transaction.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Symbol,
};

/// Ledger TTL thresholds (~5.8 days threshold, ~29 days extension at ~5s/ledger)
/// for contract instance and active agent micro-budget storage.
const INSTANCE_TTL_THRESHOLD: u32 = 100_000;
const INSTANCE_TTL_EXTEND_TO: u32 = 500_000;

const PERSISTENT_TTL_THRESHOLD: u32 = 100_000;
const PERSISTENT_TTL_EXTEND_TO: u32 = 500_000;

/// Extended persistent TTL for immutable x402 settlement receipts (~180 days at ~5s/ledger).
/// Matches Stellar Testnet Protocol 30 `state_archival.max_entry_ttl` (`3_110_400` ledgers;
/// Soroban host clamps persistent `live_until` to `sequence + max_entry_ttl - 1`).
const RECEIPT_TTL_THRESHOLD: u32 = 1_555_200;
const RECEIPT_TTL_EXTEND_TO: u32 = 3_110_400;

/// Contract error codes surfaced deterministically via Soroban host errors.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Orbit402Error {
    /// Contract has already been initialized.
    AlreadyInitialized = 1,
    /// Contract has not been initialized yet.
    NotInitialized = 2,
    /// Payment, deposit, spend, or withdrawal amount must be strictly positive (`> 0`).
    InvalidAmount = 3,
    /// The `challenge_hash` has already been settled on-chain (replay attack rejected).
    DuplicateChallenge = 4,
    /// Agent's escrowed micro-budget is insufficient for the requested spend or withdrawal.
    InsufficientBudget = 5,
    /// Checked integer arithmetic overflow.
    ArithmeticOverflow = 6,
}

/// Immutable contract configuration set once during `initialize`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
    pub treasury: Address,
}

/// Immutable on-chain settlement receipt stored per unique `challenge_hash`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub payer: Address,
    pub tool_id: Symbol,
    pub amount: i128,
    pub ledger: u32,
    pub timestamp: u64,
}

/// Cumulative gateway settlement metrics stored in contract instance storage.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    pub total_calls: u64,
    pub total_volume: i128,
}

/// Storage keys partitioning instance config/stats and persistent receipts/budgets.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    Stats,
    Receipt(BytesN<32>),
    Budget(Address),
}

/// Emitted once when the contract is initialized.
#[contractevent(topics = ["orbit402", "init"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InitializedEvent {
    pub admin: Address,
    pub token: Address,
    pub treasury: Address,
}

/// Emitted when a direct x402 tool payment settles via `pay_for_tool`.
#[contractevent(topics = ["orbit402", "pay"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ToolPaidEvent {
    #[topic]
    pub payer: Address,
    #[topic]
    pub tool_id: Symbol,
    pub challenge_hash: BytesN<32>,
    pub amount: i128,
    pub ledger: u32,
    pub timestamp: u64,
}

/// Emitted when an autonomous agent deposits funds into its micro-budget escrow.
#[contractevent(topics = ["orbit402", "deposit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BudgetDepositedEvent {
    #[topic]
    pub agent: Address,
    pub amount: i128,
    pub new_balance: i128,
}

/// Emitted when an autonomous agent withdraws funds from its micro-budget escrow.
#[contractevent(topics = ["orbit402", "withdraw"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BudgetWithdrawnEvent {
    #[topic]
    pub agent: Address,
    pub amount: i128,
    pub new_balance: i128,
}

/// Emitted when an autonomous agent settles an x402 tool call from its escrowed budget.
#[contractevent(topics = ["orbit402", "spend"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BudgetSpentEvent {
    #[topic]
    pub agent: Address,
    #[topic]
    pub tool_id: Symbol,
    pub challenge_hash: BytesN<32>,
    pub amount: i128,
    pub remaining_budget: i128,
    pub ledger: u32,
    pub timestamp: u64,
}

#[contract]
pub struct Orbit402EscrowContract;

#[contractimpl]
impl Orbit402EscrowContract {
    /// Initializes the contract with its admin, SEP-41 settlement token (e.g. XLM SAC),
    /// and Orbit402 merchant treasury address. Reverts if called more than once.
    pub fn initialize(
        env: Env,
        admin: Address,
        token: Address,
        treasury: Address,
    ) -> Result<(), Orbit402Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Orbit402Error::AlreadyInitialized);
        }

        admin.require_auth();

        let config = Config {
            admin: admin.clone(),
            token: token.clone(),
            treasury: treasury.clone(),
        };
        let initial_stats = Stats {
            total_calls: 0,
            total_volume: 0,
        };

        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::Stats, &initial_stats);
        bump_instance_ttl(&env);

        InitializedEvent {
            admin,
            token,
            treasury,
        }
        .publish(&env);

        Ok(())
    }

    /// Direct x402 payment for an Orbit402 tool call.
    ///
    /// Enforces `payer` auth, `amount > 0`, and cryptographic replay protection on
    /// `challenge_hash`, transfers `amount` of the configured SEP-41 token directly
    /// from `payer` to `treasury`, records an immutable `Receipt`, updates global
    /// `Stats`, and emits a `ToolPaidEvent`.
    pub fn pay_for_tool(
        env: Env,
        payer: Address,
        tool_id: Symbol,
        challenge_hash: BytesN<32>,
        amount: i128,
    ) -> Result<Receipt, Orbit402Error> {
        let config = load_config(&env)?;
        payer.require_auth();
        ensure_positive_amount(amount)?;

        let receipt_key = DataKey::Receipt(challenge_hash.clone());
        if env.storage().persistent().has(&receipt_key) {
            return Err(Orbit402Error::DuplicateChallenge);
        }

        let receipt = Receipt {
            payer: payer.clone(),
            tool_id: tool_id.clone(),
            amount,
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };

        // Checks-effects-interactions: persist receipt, stats, and TTL before external token transfer.
        save_receipt(&env, &receipt_key, &receipt);
        increment_stats(&env, amount)?;
        bump_instance_ttl(&env);

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&payer, &config.treasury, &amount);

        ToolPaidEvent {
            payer,
            tool_id,
            challenge_hash,
            amount,
            ledger: receipt.ledger,
            timestamp: receipt.timestamp,
        }
        .publish(&env);

        Ok(receipt)
    }

    /// Pre-funds an autonomous AI agent's escrowed micro-budget inside the contract.
    /// Returns the agent's updated escrowed balance.
    pub fn deposit_budget(env: Env, agent: Address, amount: i128) -> Result<i128, Orbit402Error> {
        let config = load_config(&env)?;
        agent.require_auth();
        ensure_positive_amount(amount)?;

        let current_balance = read_budget(&env, &agent);
        let new_balance = current_balance
            .checked_add(amount)
            .ok_or(Orbit402Error::ArithmeticOverflow)?;

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&agent, &contract_addr, &amount);

        write_budget(&env, &agent, new_balance);
        bump_instance_ttl(&env);

        BudgetDepositedEvent {
            agent,
            amount,
            new_balance,
        }
        .publish(&env);

        Ok(new_balance)
    }

    /// Withdraws unused funds from an autonomous AI agent's escrowed micro-budget back
    /// to `agent`. Returns the agent's remaining escrowed balance.
    pub fn withdraw_budget(env: Env, agent: Address, amount: i128) -> Result<i128, Orbit402Error> {
        let config = load_config(&env)?;
        agent.require_auth();
        ensure_positive_amount(amount)?;

        let current_balance = read_budget(&env, &agent);
        if current_balance < amount {
            return Err(Orbit402Error::InsufficientBudget);
        }

        let new_balance = current_balance
            .checked_sub(amount)
            .ok_or(Orbit402Error::ArithmeticOverflow)?;

        // Update state before external token transfer (checks-effects-interactions).
        write_budget(&env, &agent, new_balance);
        bump_instance_ttl(&env);

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&contract_addr, &agent, &amount);

        BudgetWithdrawnEvent {
            agent,
            amount,
            new_balance,
        }
        .publish(&env);

        Ok(new_balance)
    }

    /// Settles an x402 tool call out of an agent's pre-funded micro-budget escrow.
    ///
    /// Enforces `agent` auth, `amount > 0`, replay protection on `challenge_hash`,
    /// and sufficient escrowed balance, then atomically settles `amount` from contract
    /// escrow to `treasury`, stores an immutable `Receipt`, increments global `Stats`,
    /// and emits a `BudgetSpentEvent`.
    pub fn spend_budget(
        env: Env,
        agent: Address,
        tool_id: Symbol,
        challenge_hash: BytesN<32>,
        amount: i128,
    ) -> Result<Receipt, Orbit402Error> {
        let config = load_config(&env)?;
        agent.require_auth();
        ensure_positive_amount(amount)?;

        let receipt_key = DataKey::Receipt(challenge_hash.clone());
        if env.storage().persistent().has(&receipt_key) {
            return Err(Orbit402Error::DuplicateChallenge);
        }

        let current_balance = read_budget(&env, &agent);
        if current_balance < amount {
            return Err(Orbit402Error::InsufficientBudget);
        }

        let remaining_budget = current_balance
            .checked_sub(amount)
            .ok_or(Orbit402Error::ArithmeticOverflow)?;

        let receipt = Receipt {
            payer: agent.clone(),
            tool_id: tool_id.clone(),
            amount,
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };

        // Checks-effects-interactions: persist budget deduction, receipt, and stats first.
        write_budget(&env, &agent, remaining_budget);
        save_receipt(&env, &receipt_key, &receipt);
        increment_stats(&env, amount)?;
        bump_instance_ttl(&env);

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&contract_addr, &config.treasury, &amount);

        BudgetSpentEvent {
            agent,
            tool_id,
            challenge_hash,
            amount,
            remaining_budget,
            ledger: receipt.ledger,
            timestamp: receipt.timestamp,
        }
        .publish(&env);

        Ok(receipt)
    }

    /// Returns the current escrowed micro-budget balance for `agent` (0 if unfunded).
    pub fn get_budget(env: Env, agent: Address) -> i128 {
        read_budget(&env, &agent)
    }

    /// Returns the immutable settlement `Receipt` for `challenge_hash`, if settled.
    pub fn get_receipt(env: Env, challenge_hash: BytesN<32>) -> Option<Receipt> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(challenge_hash))
    }

    /// Returns global cumulative settlement statistics (`total_calls`, `total_volume`).
    pub fn get_stats(env: Env) -> Stats {
        env.storage()
            .instance()
            .get(&DataKey::Stats)
            .unwrap_or(Stats {
                total_calls: 0,
                total_volume: 0,
            })
    }

    /// Returns the immutable contract `Config` (`admin`, `token`, `treasury`).
    pub fn get_config(env: Env) -> Result<Config, Orbit402Error> {
        load_config(&env)
    }
}

fn load_config(env: &Env) -> Result<Config, Orbit402Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Orbit402Error::NotInitialized)
}

fn ensure_positive_amount(amount: i128) -> Result<(), Orbit402Error> {
    if amount <= 0 {
        return Err(Orbit402Error::InvalidAmount);
    }
    Ok(())
}

fn read_budget(env: &Env, agent: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Budget(agent.clone()))
        .unwrap_or(0)
}

fn write_budget(env: &Env, agent: &Address, new_balance: i128) {
    let key = DataKey::Budget(agent.clone());
    if new_balance == 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &new_balance);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
    }
}

fn save_receipt(env: &Env, key: &DataKey, receipt: &Receipt) {
    env.storage().persistent().set(key, receipt);
    env.storage()
        .persistent()
        .extend_ttl(key, RECEIPT_TTL_THRESHOLD, RECEIPT_TTL_EXTEND_TO);
}

fn increment_stats(env: &Env, amount: i128) -> Result<(), Orbit402Error> {
    let mut stats: Stats = env
        .storage()
        .instance()
        .get(&DataKey::Stats)
        .unwrap_or(Stats {
            total_calls: 0,
            total_volume: 0,
        });

    stats.total_calls = stats
        .total_calls
        .checked_add(1)
        .ok_or(Orbit402Error::ArithmeticOverflow)?;
    stats.total_volume = stats
        .total_volume
        .checked_add(amount)
        .ok_or(Orbit402Error::ArithmeticOverflow)?;

    env.storage().instance().set(&DataKey::Stats, &stats);
    Ok(())
}

fn bump_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
