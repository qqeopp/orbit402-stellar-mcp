import { describe, it, expect } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import {
  BudgetExceededError,
  Orbit402AgentClient,
} from '../src/client/agent-wallet.js';
import { createApp } from '../src/index.js';
import { STELLAR_TESTNET_DEFAULTS } from '../src/config/catalog.js';
import { MemoryReplayStore } from '../src/x402/store.js';
import { inspectStellarPaymentEnvelope } from '../src/stellar/xdr-inspector.js';
import type { Env } from '../src/types.js';
import type { HorizonClient } from '../src/stellar/horizon.js';
import type { SorobanClient } from '../src/stellar/soroban.js';

const MERCHANT_KP = Keypair.random();

const TEST_ENV: Env = {
  MERCHANT_ADDRESS: MERCHANT_KP.publicKey(),
  HORIZON_URL: STELLAR_TESTNET_DEFAULTS.HORIZON_URL,
  SOROBAN_RPC_URL: STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL,
  FRIENDBOT_URL: STELLAR_TESTNET_DEFAULTS.FRIENDBOT_URL,
  STELLAR_NETWORK_PASSPHRASE: STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE,
  CAIP2_NETWORK: STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
  CHALLENGE_SECRET: 'agent-sdk-test-secret-hmac-key-0123456789',
  CHALLENGE_TTL_SECONDS: '300',
};

describe('Orbit402AgentClient Spend Guard & Auto-402 Flow', () => {
  it('enforces per-call and cumulative session spend caps before signing', () => {
    const client = new Orbit402AgentClient({
      baseUrl: 'https://orbit402.local',
      budget: { maxPerCallXlm: '0.04', maxSessionXlm: '0.10' },
    });

    // 0.05 XLM (500_000 stroops) exceeds 0.04 XLM per-call cap
    expect(() => client.assertBudgetAllows(500_000n)).toThrow(BudgetExceededError);
    // 0.03 XLM passes
    expect(() => client.assertBudgetAllows(300_000n)).not.toThrow();
  });

  it('automatically handles 402 -> Stellar sign -> retry and tracks spent budget', async () => {
    let seq = 1000;
    const store = new MemoryReplayStore();
    const horizon: HorizonClient = {
      getLatestLedger: async () => ({
        sequence: 6262200,
        hash: 'a'.repeat(64),
        closed_at: new Date().toISOString(),
        successful_transaction_count: 5,
        failed_transaction_count: 0,
        operation_count: 5,
        base_fee_in_stroops: 100,
        base_reserve_in_stroops: 5_000_000,
        protocol_version: 30,
      }),
      getTransaction: async () => null,
      getTransactionOperations: async () => [],
      getTransactionEffects: async () => [],
      submitTransaction: async (xdrStr) => {
        const parsed = inspectStellarPaymentEnvelope(
          xdrStr,
          TEST_ENV.STELLAR_NETWORK_PASSPHRASE
        );
        return { hash: parsed.hashHex, ledger: 6262201, successful: true };
      },
      getAccount: async () => null,
      getAccountTransactions: async () => [],
      getOrderBook: async () => ({
        bids: [],
        asks: [],
        base: { asset_type: 'native' },
        counter: { asset_type: 'native' },
      }),
      findStrictSendPaths: async () => [],
      fundWithFriendbot: async () => ({ status: 200, hash: 'a'.repeat(64) }),
    };
    const soroban: SorobanClient = {
      getHealth: async () => ({
        status: 'healthy',
        latestLedger: 6262200,
        oldestLedger: 6140000,
        ledgerRetentionWindow: 122200,
      }),
      getLedgerEntries: async () => ({ entries: [], latestLedger: 6262200 }),
      getContractEvents: async () => ({ events: [], latestLedger: 6262200 }),
      simulateTransaction: async () => ({ latestLedger: 6262200, results: [] }),
      getTransaction: async () => ({ status: 'NOT_FOUND', latestLedger: 6262200 }),
    };
    const app = createApp({ horizon, soroban, replayStore: store });

    const routedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(TEST_ENV.HORIZON_URL + '/accounts/')) {
        seq += 1;
        return new Response(JSON.stringify({ sequence: String(seq) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const req = new Request(url, init);
      return app.fetch(req, TEST_ENV);
    };

    const agent = new Orbit402AgentClient({
      baseUrl: 'https://orbit402.local',
      budget: { maxPerCallXlm: '0.05', maxSessionXlm: '0.07' },
      fetchImpl: routedFetch,
    });

    // Call 1: 0.05 XLM succeeds
    const res1 = await agent.callPaidRest('/api/v1/dex/route', {
      sourceAsset: 'XLM',
      amount: '10',
    });
    expect(res1.status).toBe(200);
    expect(res1.receipt?.amountXlm).toBe('0.05');
    expect(agent.getBudgetSnapshot().spentXlm).toBe('0.05');

    // Call 2: another 0.05 XLM would push total to 0.10 > 0.07 session cap -> blocked locally!
    await expect(
      agent.callPaidRest('/api/v1/dex/route', { sourceAsset: 'XLM', amount: '10' })
    ).rejects.toThrow(BudgetExceededError);
  });
});
