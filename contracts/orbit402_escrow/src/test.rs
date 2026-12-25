#![cfg(test)]

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{storage::Persistent as _, Address as _, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, IntoVal, Symbol,
};

fn setup_env() -> (
    Env,
    Address,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.sequence_number = 123_456;
        li.timestamp = 1_798_180_000;
    });

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let payer = Address::generate(&env);
    let agent = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    let stellar_asset = StellarAssetClient::new(&env, &token_id);
    stellar_asset.mint(&payer, &10_000_000); // 1.0 XLM in stroops
    stellar_asset.mint(&agent, &20_000_000); // 2.0 XLM in stroops

    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id, &treasury);

    (env, admin, treasury, payer, agent, token_id, contract_id)
}

fn challenge_hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

#[test]
fn test_initialize_and_double_init_rejected() {
    let (env, admin, treasury, _, _, token_id, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);

    let cfg = client.get_config();
    assert_eq!(
        cfg,
        Config {
            admin: admin.clone(),
            token: token_id.clone(),
            treasury: treasury.clone(),
        }
    );
    assert_eq!(
        client.get_stats(),
        Stats {
            total_calls: 0,
            total_volume: 0,
        }
    );

    // Re-initializing must deterministically revert with AlreadyInitialized (#1).
    let err = client.try_initialize(&admin, &token_id, &treasury);
    assert_eq!(err, Err(Ok(Orbit402Error::AlreadyInitialized)));
}

#[test]
fn test_uninitialized_contract_rejects_calls() {
    let env = Env::default();
    env.mock_all_auths();

    let payer = Address::generate(&env);
    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);

    assert_eq!(
        client.try_get_config(),
        Err(Ok(Orbit402Error::NotInitialized))
    );
    assert_eq!(
        client.try_pay_for_tool(&payer, &symbol_short!("dex_opt"), &challenge_hash(&env, 1), &500_000),
        Err(Ok(Orbit402Error::NotInitialized))
    );
    assert_eq!(
        client.try_deposit_budget(&payer, &500_000),
        Err(Ok(Orbit402Error::NotInitialized))
    );
}

#[test]
fn test_pay_for_tool_happy_path_receipt_stats_and_event() {
    let (env, _, treasury, payer, _, token_id, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token_id);

    let tool_id = Symbol::new(&env, "dex_route_optimizer");
    let ch = challenge_hash(&env, 0xAB);
    let amount: i128 = 500_000; // 0.05 XLM

    let receipt = client.pay_for_tool(&payer, &tool_id, &ch, &amount);

    // Capture events immediately after the invocation (Soroban testutils resets events on each call).
    let contract_events = env.events().all().filter_by_contract(&contract_id);
    assert_eq!(contract_events.events().len(), 1);

    assert_eq!(receipt.payer, payer);
    assert_eq!(receipt.tool_id, tool_id);
    assert_eq!(receipt.amount, amount);
    assert_eq!(receipt.ledger, 123_456);
    assert_eq!(receipt.timestamp, 1_798_180_000);

    // Token balances updated atomically.
    assert_eq!(token_client.balance(&payer), 9_500_000);
    assert_eq!(token_client.balance(&treasury), 500_000);

    // Receipt queryable from persistent storage.
    assert_eq!(client.get_receipt(&ch), Some(receipt));
    assert_eq!(client.get_receipt(&challenge_hash(&env, 0xFF)), None);

    // Global stats incremented accurately.
    assert_eq!(
        client.get_stats(),
        Stats {
            total_calls: 1,
            total_volume: 500_000,
        }
    );
}

#[test]
fn test_pay_for_tool_replay_protection() {
    let (env, _, treasury, payer, _, token_id, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token_id);

    let tool_id = symbol_short!("dex_opt");
    let ch = challenge_hash(&env, 0x42);

    client.pay_for_tool(&payer, &tool_id, &ch, &500_000);

    // Replaying the exact same challenge_hash MUST fail with DuplicateChallenge (#4).
    let replay = client.try_pay_for_tool(&payer, &tool_id, &ch, &500_000);
    assert_eq!(replay, Err(Ok(Orbit402Error::DuplicateChallenge)));

    // Even a different payer or tool with the same challenge_hash is rejected.
    let other_payer = Address::generate(&env);
    let replay_other = client.try_pay_for_tool(
        &other_payer,
        &symbol_short!("tx_audit"),
        &ch,
        &200_000,
    );
    assert_eq!(replay_other, Err(Ok(Orbit402Error::DuplicateChallenge)));

    // Balances and stats remain unchanged after rejected replays.
    assert_eq!(token_client.balance(&treasury), 500_000);
    assert_eq!(
        client.get_stats(),
        Stats {
            total_calls: 1,
            total_volume: 500_000,
        }
    );
}

#[test]
fn test_zero_and_negative_amounts_rejected() {
    let (env, _, _, payer, agent, _, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    let tool = symbol_short!("inspect");

    assert_eq!(
        client.try_pay_for_tool(&payer, &tool, &challenge_hash(&env, 1), &0),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_pay_for_tool(&payer, &tool, &challenge_hash(&env, 2), &-100),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_deposit_budget(&agent, &0),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_deposit_budget(&agent, &-1),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_withdraw_budget(&agent, &0),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_withdraw_budget(&agent, &-50),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_spend_budget(&agent, &tool, &challenge_hash(&env, 3), &0),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
    assert_eq!(
        client.try_spend_budget(&agent, &tool, &challenge_hash(&env, 4), &-500),
        Err(Ok(Orbit402Error::InvalidAmount))
    );
}

#[test]
fn test_micro_budget_deposit_spend_withdraw_lifecycle() {
    let (env, _, treasury, _, agent, token_id, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token_id);

    assert_eq!(client.get_budget(&agent), 0);

    // 1. Agent deposits 1.0 XLM (10_000_000 stroops) into escrow.
    let bal_after_deposit = client.deposit_budget(&agent, &10_000_000);
    assert_eq!(bal_after_deposit, 10_000_000);
    assert_eq!(client.get_budget(&agent), 10_000_000);
    assert_eq!(token_client.balance(&agent), 10_000_000);
    assert_eq!(token_client.balance(&contract_id), 10_000_000);

    // 2. Agent spends 0.05 XLM (500_000) and 0.03 XLM (300_000) on two tools.
    let ch1 = challenge_hash(&env, 0x11);
    let ch2 = challenge_hash(&env, 0x22);
    let r1 = client.spend_budget(&agent, &Symbol::new(&env, "dex_route_optimizer"), &ch1, &500_000);
    assert_eq!(r1.payer, agent);
    assert_eq!(r1.amount, 500_000);
    assert_eq!(client.get_budget(&agent), 9_500_000);

    let r2 = client.spend_budget(&agent, &Symbol::new(&env, "account_inspector"), &ch2, &300_000);
    assert_eq!(r2.amount, 300_000);
    assert_eq!(client.get_budget(&agent), 9_200_000);

    // Treasury received 800_000 stroops atomically from contract escrow.
    assert_eq!(token_client.balance(&treasury), 800_000);
    assert_eq!(token_client.balance(&contract_id), 9_200_000);

    // Both receipts persisted and global stats updated.
    assert_eq!(client.get_receipt(&ch1), Some(r1));
    assert_eq!(client.get_receipt(&ch2), Some(r2));
    assert_eq!(
        client.get_stats(),
        Stats {
            total_calls: 2,
            total_volume: 800_000,
        }
    );

    // 3. Replaying ch1 via spend_budget OR pay_for_tool is rejected.
    assert_eq!(
        client.try_spend_budget(&agent, &symbol_short!("dex_opt"), &ch1, &500_000),
        Err(Ok(Orbit402Error::DuplicateChallenge))
    );
    assert_eq!(
        client.try_pay_for_tool(&agent, &symbol_short!("dex_opt"), &ch1, &500_000),
        Err(Ok(Orbit402Error::DuplicateChallenge))
    );

    // 4. Overspending or over-withdrawing fails with InsufficientBudget (#5).
    assert_eq!(
        client.try_spend_budget(&agent, &symbol_short!("dex_opt"), &challenge_hash(&env, 0x33), &9_200_001),
        Err(Ok(Orbit402Error::InsufficientBudget))
    );
    assert_eq!(
        client.try_withdraw_budget(&agent, &9_200_001),
        Err(Ok(Orbit402Error::InsufficientBudget))
    );

    // 5. Partial withdrawal then full withdrawal drains escrow cleanly to 0.
    assert_eq!(client.withdraw_budget(&agent, &4_200_000), 5_000_000);
    assert_eq!(client.get_budget(&agent), 5_000_000);
    assert_eq!(token_client.balance(&agent), 14_200_000);

    assert_eq!(client.withdraw_budget(&agent, &5_000_000), 0);
    assert_eq!(client.get_budget(&agent), 0);
    assert_eq!(token_client.balance(&agent), 19_200_000);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_combined_direct_and_budget_stats_accuracy() {
    let (env, _, treasury, payer, agent, token_id, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token_id);

    client.pay_for_tool(&payer, &symbol_short!("dex_opt"), &challenge_hash(&env, 1), &500_000);
    client.deposit_budget(&agent, &1_000_000);
    client.spend_budget(&agent, &symbol_short!("inspect"), &challenge_hash(&env, 2), &300_000);
    client.spend_budget(&agent, &symbol_short!("tx_audit"), &challenge_hash(&env, 3), &200_000);

    assert_eq!(token_client.balance(&treasury), 1_000_000);
    assert_eq!(
        client.get_stats(),
        Stats {
            total_calls: 3,
            total_volume: 1_000_000,
        }
    );
    assert_eq!(client.get_budget(&agent), 500_000);
}

#[test]
#[should_panic]
fn test_pay_for_tool_requires_payer_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let payer = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    // Mint & initialize using targeted mock_auths so we can test unauthenticated call after.
    env.mock_all_auths();
    StellarAssetClient::new(&env, &token_id).mint(&payer, &5_000_000);
    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id, &treasury);

    // Clear auth mocks by providing empty auth list: calling pay_for_tool without payer auth MUST fail.
    env.set_auths(&[]);
    client.pay_for_tool(
        &payer,
        &symbol_short!("dex_opt"),
        &challenge_hash(&env, 0x99),
        &500_000,
    );
}

#[test]
#[should_panic]
fn test_spend_budget_requires_agent_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let agent = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    env.mock_all_auths();
    StellarAssetClient::new(&env, &token_id).mint(&agent, &5_000_000);
    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id, &treasury);
    client.deposit_budget(&agent, &1_000_000);

    // Revoke all auths: unauthorized caller cannot spend agent's budget.
    env.set_auths(&[]);
    client.spend_budget(
        &agent,
        &symbol_short!("dex_opt"),
        &challenge_hash(&env, 0x88),
        &500_000,
    );
}

#[test]
#[should_panic]
fn test_withdraw_budget_requires_agent_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let agent = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    env.mock_all_auths();
    StellarAssetClient::new(&env, &token_id).mint(&agent, &5_000_000);
    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id, &treasury);
    client.deposit_budget(&agent, &1_000_000);

    // Revoke all auths: unauthorized caller cannot withdraw agent's budget.
    env.set_auths(&[]);
    client.withdraw_budget(&agent, &500_000);
}

#[test]
#[should_panic]
fn test_initialize_requires_admin_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(token_admin).address();

    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    // No auth mocked -> initialize MUST panic on missing admin auth.
    client.initialize(&admin, &token_id, &treasury);
}

#[test]
#[should_panic]
fn test_deposit_budget_requires_agent_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let agent = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(token_admin).address();

    env.mock_all_auths();
    StellarAssetClient::new(&env, &token_id).mint(&agent, &5_000_000);
    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id, &treasury);

    // Revoke all auths -> deposit_budget MUST panic on missing agent auth.
    env.set_auths(&[]);
    client.deposit_budget(&agent, &1_000_000);
}

#[test]
fn test_explicit_mock_auth_enforced_for_spend_and_withdraw() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let agent = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    env.mock_all_auths();
    StellarAssetClient::new(&env, &token_id).mint(&agent, &5_000_000);
    let contract_id = env.register(Orbit402EscrowContract, ());
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id, &treasury);
    client.deposit_budget(&agent, &1_000_000);

    // Explicitly authorize ONLY `agent` invoking `spend_budget` with exact args (no sub-auth needed since contract holds funds).
    let tool = symbol_short!("dex_opt");
    let ch = challenge_hash(&env, 0x77);
    let amount: i128 = 500_000;
    env.set_auths(&[]);
    client
        .mock_auths(&[MockAuth {
            address: &agent,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "spend_budget",
                args: (&agent, &tool, &ch, &amount).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .spend_budget(&agent, &tool, &ch, &amount);

    assert_eq!(client.get_budget(&agent), 500_000);
    assert_eq!(TokenClient::new(&env, &token_id).balance(&treasury), 500_000);
}

#[test]
fn test_receipt_persistent_ttl_extended_to_180_day_window() {
    // 1. Under default soroban-sdk 30.1.0 test env (max_entry_ttl = 6_312_000)
    let (env, _, _, payer, agent, _, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);

    let ch_direct = challenge_hash(&env, 0xA1);
    client.pay_for_tool(
        &payer,
        &Symbol::new(&env, "dex_route_optimizer"),
        &ch_direct,
        &500_000,
    );

    let direct_ttl = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .get_ttl(&DataKey::Receipt(ch_direct.clone()))
    });
    assert_eq!(direct_ttl, RECEIPT_TTL_EXTEND_TO);

    // 2. Under exact live Stellar Testnet Protocol 30 StateArchival limits
    //    (max_entry_ttl = 3_110_400, min_persistent_entry_ttl = 120_960):
    //    Soroban host clamps persistent live_until to sequence + max_entry_ttl - 1.
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = 120_960;
        li.max_entry_ttl = 3_110_400;
    });
    client.deposit_budget(&agent, &1_000_000);
    let ch_budget = challenge_hash(&env, 0xB2);
    client.spend_budget(
        &agent,
        &Symbol::new(&env, "account_soroban_inspector"),
        &ch_budget,
        &300_000,
    );

    let budget_ttl = env.as_contract(&contract_id, || {
        env.storage()
            .persistent()
            .get_ttl(&DataKey::Receipt(ch_budget.clone()))
    });
    assert_eq!(budget_ttl, 3_110_399);
}

#[test]
fn test_pay_for_tool_cei_atomic_rollback_on_insufficient_balance() {
    let (env, _, treasury, payer, _, token_id, contract_id) = setup_env();
    let client = Orbit402EscrowContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token_id);

    // Payer only has 10_000_000 stroops; attempting to pay 50_000_000 must fail
    // during token transfer and atomically revert the pre-written Receipt & Stats.
    let ch = challenge_hash(&env, 0xE5);
    let res = client.try_pay_for_tool(
        &payer,
        &Symbol::new(&env, "dex_route_optimizer"),
        &ch,
        &50_000_000,
    );
    assert!(res.is_err());
    assert_eq!(client.get_receipt(&ch), None);
    assert_eq!(
        client.get_stats(),
        Stats {
            total_calls: 0,
            total_volume: 0,
        }
    );
    assert_eq!(token_client.balance(&treasury), 0);
}
