import { describe, it, expect } from 'vitest';
import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { createApp } from '../src/index.js';
import { STELLAR_TESTNET_DEFAULTS } from '../src/config/catalog.js';
import { MemoryReplayStore } from '../src/x402/store.js';
import { decodeBase64Json, encodeBase64Json } from '../src/x402/challenge.js';
import { inspectStellarPaymentEnvelope } from '../src/stellar/xdr-inspector.js';
import type {
  Env,
  X402ChallengeEnvelope,
  X402SettlementReceipt,
} from '../src/types.js';
import type { HorizonClient } from '../src/stellar/horizon.js';
import type { SorobanClient } from '../src/stellar/soroban.js';

const MERCHANT_KP = Keypair.random();
const AGENT_KP = Keypair.random();

const TEST_ENV: Env = {
  MERCHANT_ADDRESS: MERCHANT_KP.publicKey(),
  HORIZON_URL: STELLAR_TESTNET_DEFAULTS.HORIZON_URL,
  SOROBAN_RPC_URL: STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL,
  FRIENDBOT_URL: STELLAR_TESTNET_DEFAULTS.FRIENDBOT_URL,
  STELLAR_NETWORK_PASSPHRASE: STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE,
  CAIP2_NETWORK: STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
  CHALLENGE_SECRET: 'integration-test-secret-hmac-key-0123456789',
  CHALLENGE_TTL_SECONDS: '300',
  PUBLIC_BASE_URL: 'https://orbit402-stellar-mcp.example.workers.dev',
};

function createTestHarness() {
  const store = new MemoryReplayStore();
  const horizon: HorizonClient = {
    getLatestLedger: async () => ({
      sequence: 6262100,
      hash: 'd'.repeat(64),
      closed_at: new Date().toISOString(),
      successful_transaction_count: 20,
      failed_transaction_count: 0,
      operation_count: 35,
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
      return {
        hash: parsed.hashHex,
        ledger: 6262101,
        successful: true,
        created_at: new Date().toISOString(),
      };
    },
    getAccount: async (id) => ({
      id,
      account_id: id,
      sequence: '100',
      subentry_count: 0,
      num_sponsoring: 0,
      num_sponsored: 0,
      thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
      flags: {
        auth_required: false,
        auth_revocable: false,
        auth_immutable: false,
        auth_clawback_enabled: false,
      },
      balances: [{ asset_type: 'native', balance: '9999.9000000' }],
      signers: [{ key: id, weight: 1, type: 'ed25519_public_key' }],
    }),
    getAccountTransactions: async () => [],
    getOrderBook: async () => ({
      bids: [{ price: '0.20', amount: '100', price_r: { n: 1, d: 5 } }],
      asks: [{ price: '0.21', amount: '100', price_r: { n: 21, d: 100 } }],
      base: { asset_type: 'native' },
      counter: { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER },
    }),
    findStrictSendPaths: async () => [
      {
        source_asset_type: 'native',
        source_amount: '25.0000000',
        destination_asset_type: 'credit_alphanum4',
        destination_asset_code: 'USDC',
        destination_asset_issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
        destination_amount: '5.1000000',
        path: [],
      },
    ],
    fundWithFriendbot: async () => ({ status: 200, hash: 'e'.repeat(64) }),
  };

  const soroban: SorobanClient = {
    getHealth: async () => ({
      status: 'healthy',
      latestLedger: 6262100,
      oldestLedger: 6140000,
      ledgerRetentionWindow: 122100,
    }),
    getLedgerEntries: async () => ({ entries: [], latestLedger: 6262100 }),
    getContractEvents: async () => ({ events: [], latestLedger: 6262100 }),
    simulateTransaction: async () => ({ latestLedger: 6262100, results: [] }),
    getTransaction: async () => ({ status: 'NOT_FOUND', latestLedger: 6262100 }),
  };

  const app = createApp({ horizon, soroban, replayStore: store });
  return { app, store };
}

function buildPaymentHeaderFromChallenge(
  challenge: X402ChallengeEnvelope,
  seq = '200'
): string {
  const q = challenge.accepts[0]!;
  const tx = new TransactionBuilder(new Account(AGENT_KP.publicKey(), seq), {
    fee: '1000',
    networkPassphrase: TEST_ENV.STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: q.payTo,
        asset: Asset.native(),
        amount: q.amountXlm,
      })
    )
    .addMemo(Memo.text(q.memo))
    .setTimeout(180)
    .build();
  tx.sign(AGENT_KP);

  return encodeBase64Json({
    x402Version: 2,
    scheme: q.scheme,
    network: q.network,
    challengeId: q.challengeId,
    challengeSignature: q.signature,
    expiresAt: q.expiresAt,
    resource: q.resource,
    amount: q.amount,
    payTo: q.payTo,
    memo: q.memo,
    mode: 'tx-envelope',
    txXdr: tx.toXDR(),
  });
}

describe('Orbit402 Worker HTTP REST & Streamable HTTP MCP Integration', () => {
  it('serves playground UI, browser wallet bundle, health, and discovery endpoints', async () => {
    const { app } = createTestHarness();

    const home = await app.request('/', {}, TEST_ENV);
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('Orbit402');

    const bundle = await app.request('/assets/stellar-wallet.js', {}, TEST_ENV);
    expect(bundle.status).toBe(200);
    expect(await bundle.text()).toContain('Orbit402BrowserWallet');

    const x402Disc = await app.request('/.well-known/x402.json', {}, TEST_ENV);
    expect(x402Disc.status).toBe(200);
    const x402Json = (await x402Disc.json()) as { network: string; resources: unknown[] };
    expect(x402Json.network).toBe('stellar:testnet');
    expect(x402Json.resources.length).toBe(3);

    const mcpDisc = await app.request('/.well-known/mcp.json', {}, TEST_ENV);
    expect(mcpDisc.status).toBe(200);
  });

  it('executes full REST HTTP 402 -> Stellar payment -> 200 OK -> 409 replay protection', async () => {
    const { app } = createTestHarness();

    // 1. Unpaid request -> 402 + PAYMENT-REQUIRED header
    const r1 = await app.request(
      '/api/v1/dex/route',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceAsset: 'XLM', amount: '25' }),
      },
      TEST_ENV
    );
    expect(r1.status).toBe(402);
    const reqHdr = r1.headers.get('PAYMENT-REQUIRED');
    expect(reqHdr).toBeTruthy();
    const challenge = decodeBase64Json<X402ChallengeEnvelope>(reqHdr!);

    // 2. Retry with valid signed Stellar payment XDR -> 200 + PAYMENT-RESPONSE
    const paymentHeader = buildPaymentHeaderFromChallenge(challenge, '501');
    const r2 = await app.request(
      '/api/v1/dex/route',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'PAYMENT-SIGNATURE': paymentHeader,
        },
        body: JSON.stringify({ sourceAsset: 'XLM', amount: '25' }),
      },
      TEST_ENV
    );
    expect(r2.status).toBe(200);
    const respHdr = r2.headers.get('PAYMENT-RESPONSE');
    expect(respHdr).toBeTruthy();
    const receipt = decodeBase64Json<X402SettlementReceipt>(respHdr!);
    expect(receipt.settled).toBe(true);
    expect(receipt.amountXlm).toBe('0.05');

    // 3. Replay exact same PAYMENT-SIGNATURE -> 409 Conflict
    const r3 = await app.request(
      '/api/v1/dex/route',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'PAYMENT-SIGNATURE': paymentHeader,
        },
        body: JSON.stringify({ sourceAsset: 'XLM', amount: '25' }),
      },
      TEST_ENV
    );
    expect(r3.status).toBe(409);

    // 4. Verify receipt appears in /api/receipts
    const rec = await app.request('/api/receipts', {}, TEST_ENV);
    const recJson = (await rec.json()) as { receipts: X402SettlementReceipt[] };
    expect(recJson.receipts).toHaveLength(1);
    expect(recJson.receipts[0]?.txHash).toBe(receipt.txHash);
  });

  it('handles Streamable HTTP MCP initialize, tools/list, free tool, and x402 paid tool', async () => {
    const { app } = createTestHarness();

    const postMcp = (body: unknown, extraHeaders: Record<string, string> = {}) =>
      app.request(
        '/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...extraHeaders },
          body: JSON.stringify(body),
        },
        TEST_ENV
      );

    const init = await postMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect(init.status).toBe(200);
    const initJson = (await init.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe('orbit402-stellar-mcp');

    const list = await postMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const listJson = (await list.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toContain('stellar_dex_route_optimizer');

    // Free tool works without payment
    const freeCall = await postMcp({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'orbit_network_pulse', arguments: {} },
    });
    const freeJson = (await freeCall.json()) as { result: { isError?: boolean } };
    expect(freeJson.result.isError).toBeUndefined();

    // Paid MCP tool without payment returns PAYMENT-REQUIRED + structured challenge
    const unpaid = await postMcp({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'stellar_account_soroban_inspector',
        arguments: { target: AGENT_KP.publicKey() },
      },
    });
    const challengeHdr = unpaid.headers.get('PAYMENT-REQUIRED');
    expect(challengeHdr).toBeTruthy();
    const challenge = decodeBase64Json<X402ChallengeEnvelope>(challengeHdr!);

    // Retry paid MCP tool via arguments.paymentProof -> settles & returns data
    const paymentHeader = buildPaymentHeaderFromChallenge(challenge, '601');
    const paid = await postMcp({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'stellar_account_soroban_inspector',
        arguments: {
          target: AGENT_KP.publicKey(),
          paymentProof: paymentHeader,
        },
      },
    });
    expect(paid.status).toBe(200);
    expect(paid.headers.get('PAYMENT-RESPONSE')).toBeTruthy();
    const paidJson = (await paid.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(paidJson.result.isError).toBeUndefined();
    expect(paidJson.result.content[0]?.text).toContain('stellar_account');
  });
});
