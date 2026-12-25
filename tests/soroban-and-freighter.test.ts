import { describe, it, expect, afterEach } from 'vitest';
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { createApp } from '../src/index.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  TESTNET_USDC_ASSET_SPEC,
  TOOL_CATALOG,
  findToolById,
  toolIdToSorobanSymbol,
} from '../src/config/catalog.js';
import deployedTestnet from '../contracts/DEPLOYED_TESTNET.json';
import {
  clearEscrowConfigCache,
  queryEscrowConfig,
  queryEscrowEvents,
  resolveEscrowStartLedger,
} from '../src/stellar/escrow.js';
import {
  createPaymentChallenge,
  decodeBase64Json,
  deriveChallengeHash,
  encodeBase64Json,
} from '../src/x402/challenge.js';
import { MemoryReplayStore } from '../src/x402/store.js';
import { verifyAndSettleX402Payment } from '../src/x402/verifier.js';
import {
  hexToBytes,
  inspectSorobanContractEnvelope,
  inspectStellarPaymentEnvelope,
} from '../src/stellar/xdr-inspector.js';
import type { Env, X402ChallengeEnvelope } from '../src/types.js';
import type { HorizonClient } from '../src/stellar/horizon.js';
import type { SorobanClient } from '../src/stellar/soroban.js';

const MERCHANT_KP = Keypair.random();
const AGENT_KP = Keypair.random();
// Valid StrKey C... contract address for unit tests
const MOCK_ESCROW_CONTRACT_ID = STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC;
const OTHER_CONTRACT_ID = STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC;

const SOROBAN_ENV: Env = {
  MERCHANT_ADDRESS: MERCHANT_KP.publicKey(),
  HORIZON_URL: STELLAR_TESTNET_DEFAULTS.HORIZON_URL,
  SOROBAN_RPC_URL: STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL,
  FRIENDBOT_URL: STELLAR_TESTNET_DEFAULTS.FRIENDBOT_URL,
  STELLAR_NETWORK_PASSPHRASE: STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE,
  CAIP2_NETWORK: STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
  CHALLENGE_SECRET: 'soroban-multi-asset-freighter-test-secret-012345',
  CHALLENGE_TTL_SECONDS: '300',
  SOROBAN_ESCROW_CONTRACT_ID: MOCK_ESCROW_CONTRACT_ID,
  PUBLIC_BASE_URL: 'https://orbit402-stellar-mcp.example.workers.dev',
};

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildSignedEscrowTx(params: {
  contractId: string;
  method: 'pay_for_tool' | 'spend_budget';
  payer: Keypair;
  toolSymbol: string;
  challengeHashHex: string;
  amountStroops: bigint;
}) {
  const contract = new Contract(params.contractId);
  const op = contract.call(
    params.method,
    Address.fromString(params.payer.publicKey()).toScVal(),
    nativeToScVal(params.toolSymbol, { type: 'symbol' }),
    nativeToScVal(hexToBytes(params.challengeHashHex), { type: 'bytes' }),
    nativeToScVal(params.amountStroops, { type: 'i128' })
  );
  const tx = new TransactionBuilder(new Account(params.payer.publicKey(), '500'), {
    fee: '1000',
    networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(180)
    .build();
  tx.sign(params.payer);
  return {
    xdr: tx.toXDR(),
    hash: bytesToHex(tx.hash()),
  };
}

function makeMockHorizon(overrides: Partial<HorizonClient> = {}): HorizonClient {
  return {
    getLatestLedger: async () => ({
      sequence: 6300000,
      hash: 'a'.repeat(64),
      closed_at: new Date().toISOString(),
      successful_transaction_count: 15,
      failed_transaction_count: 0,
      operation_count: 25,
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
        SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE
      );
      return {
        hash: parsed.hashHex,
        ledger: 6300010,
        successful: true,
        created_at: new Date().toISOString(),
      };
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
    fundWithFriendbot: async () => ({ status: 200, hash: 'f'.repeat(64) }),
    ...overrides,
  };
}

function makeConfigScVal(treasury: string = MERCHANT_KP.publicKey()) {
  return nativeToScVal(
    {
      admin: Address.fromString(MERCHANT_KP.publicKey()),
      token: Address.fromString(STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC),
      treasury: Address.fromString(treasury),
    },
    {
      type: {
        admin: ['symbol', 'address'],
        token: ['symbol', 'address'],
        treasury: ['symbol', 'address'],
      },
    }
  );
}

function makeMockSoroban(overrides: Partial<SorobanClient> = {}): SorobanClient {
  const defaultConfigXdr = makeConfigScVal().toXdr('base64');
  return {
    getHealth: async () => ({
      status: 'healthy',
      latestLedger: 6300005,
      oldestLedger: 6180000,
      ledgerRetentionWindow: 120005,
    }),
    getLedgerEntries: async () => ({ entries: [], latestLedger: 6300005 }),
    getContractEvents: async () => ({ events: [], latestLedger: 6300005 }),
    simulateTransaction: async (txXdr) => {
      try {
        const parsed = inspectSorobanContractEnvelope(
          txXdr,
          SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE
        );
        if (parsed.sorobanInvocations[0]?.functionName === 'get_config') {
          return { latestLedger: 6300005, results: [{ xdr: defaultConfigXdr }] };
        }
      } catch {
        // ignore non-contract XDR in unrelated tests
      }
      return { latestLedger: 6300005, results: [] };
    },
    getTransaction: async () => ({ status: 'NOT_FOUND', latestLedger: 6300005 }),
    ...overrides,
  };
}

describe('Multi-Asset x402 Pricing (Native XLM + Testnet USDC SAC)', () => {
  const dexTool = findToolById('dex-route-optimizer')!;

  it('emits both native XLM and Testnet USDC SAC quotes in PAYMENT-REQUIRED accepts[]', async () => {
    const challenge = await createPaymentChallenge(SOROBAN_ENV, dexTool, dexTool.restPath);
    expect(challenge.accepts).toHaveLength(2);

    const xlmQuote = challenge.accepts.find((q) => q.asset === 'XLM');
    const usdcQuote = challenge.accepts.find((q) => q.asset === TESTNET_USDC_ASSET_SPEC);

    expect(xlmQuote).toBeDefined();
    expect(xlmQuote?.amountDecimal).toBe('0.05');
    expect(xlmQuote?.sacContractId).toBe(STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC);
    expect(xlmQuote?.settlementModes).toContain('soroban-escrow');
    expect(xlmQuote?.sorobanEscrow?.contractId).toBe(MOCK_ESCROW_CONTRACT_ID);
    expect(xlmQuote?.challengeHash).toHaveLength(64);

    expect(usdcQuote).toBeDefined();
    expect(usdcQuote?.assetCode).toBe('USDC');
    expect(usdcQuote?.amountDecimal).toBe('0.01');
    expect(usdcQuote?.amount).toBe('100000');
    expect(usdcQuote?.sacContractId).toBe(STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC);
    expect(usdcQuote?.signature).not.toBe(xlmQuote?.signature);
  });

  it('settles a valid Testnet USDC payment envelope and rejects cross-asset spoofing', async () => {
    const store = new MemoryReplayStore();
    const horizon = makeMockHorizon();
    const challenge = await createPaymentChallenge(SOROBAN_ENV, dexTool, dexTool.restPath);
    const usdcQuote = challenge.accepts.find((q) => q.assetCode === 'USDC')!;
    const usdcAsset = new Asset(
      STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE,
      STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER
    );

    const usdcTx = new TransactionBuilder(new Account(AGENT_KP.publicKey(), '101'), {
      fee: '1000',
      networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
    })
      .addOperation(
        Operation.payment({
          destination: usdcQuote.payTo,
          asset: usdcAsset,
          amount: usdcQuote.amountDecimal,
        })
      )
      .addMemo(Memo.text(usdcQuote.memo))
      .setTimeout(180)
      .build();
    usdcTx.sign(AGENT_KP);

    const okRes = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        asset: usdcQuote.asset,
        challengeId: usdcQuote.challengeId,
        challengeSignature: usdcQuote.signature,
        expiresAt: usdcQuote.expiresAt,
        resource: usdcQuote.resource,
        amount: usdcQuote.amount,
        payTo: usdcQuote.payTo,
        memo: usdcQuote.memo,
        mode: 'tx-envelope',
        txXdr: usdcTx.toXDR(),
      },
      horizon,
      store,
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.receipt.asset).toBe(TESTNET_USDC_ASSET_SPEC);
      expect(okRes.receipt.assetCode).toBe('USDC');
      expect(okRes.receipt.amountDecimal).toBe('0.01');
    }

    // Attempt cross-asset spoofing: pay XLM (0.01 XLM) against the 0.01 USDC quote
    const spoofTx = new TransactionBuilder(new Account(AGENT_KP.publicKey(), '102'), {
      fee: '1000',
      networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
    })
      .addOperation(
        Operation.payment({
          destination: usdcQuote.payTo,
          asset: Asset.native(),
          amount: usdcQuote.amountDecimal,
        })
      )
      .addMemo(Memo.text(usdcQuote.memo))
      .setTimeout(180)
      .build();
    spoofTx.sign(AGENT_KP);

    const spoofRes = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        asset: usdcQuote.asset,
        challengeId: usdcQuote.challengeId,
        challengeSignature: usdcQuote.signature,
        expiresAt: usdcQuote.expiresAt,
        resource: usdcQuote.resource,
        amount: usdcQuote.amount,
        payTo: usdcQuote.payTo,
        memo: usdcQuote.memo,
        mode: 'tx-envelope',
        txXdr: spoofTx.toXDR(),
      },
      horizon,
      store,
    });
    expect(spoofRes.ok).toBe(false);
    if (!spoofRes.ok) {
      expect(spoofRes.error.code).toBe('WRONG_ASSET');
    }
  });
});

describe('Soroban orbit402_escrow x402 Verifier & Live RPC Read Endpoints', () => {
  const dexTool = findToolById('dex-route-optimizer')!;

  afterEach(() => {
    clearEscrowConfigCache();
  });

  it('verifies real Soroban pay_for_tool & spend_budget txs and blocks replay with 409', async () => {
    const store = new MemoryReplayStore();
    const horizon = makeMockHorizon();
    const now = Date.now();
    const challenge = await createPaymentChallenge(SOROBAN_ENV, dexTool, dexTool.restPath, now);
    const quote = challenge.accepts[0]!;
    const expectedHash = await deriveChallengeHash(quote.memo);
    expect(quote.challengeHash).toBe(expectedHash);

    const payTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'pay_for_tool',
      payer: AGENT_KP,
      toolSymbol: 'dex_route_optimizer',
      challengeHashHex: expectedHash,
      amountStroops: 500_000n,
    });

    const soroban = makeMockSoroban({
      getTransaction: async (hash) =>
        hash === payTx.hash
          ? {
              status: 'SUCCESS',
              latestLedger: 6300050,
              ledger: 6300049,
              createdAt: Math.floor(now / 1000),
              txHash: payTx.hash,
              envelopeXdr: payTx.xdr,
            }
          : { status: 'NOT_FOUND', latestLedger: 6300050 },
    });

    const payload = {
      asset: 'XLM',
      challengeId: quote.challengeId,
      challengeHash: expectedHash,
      challengeSignature: quote.signature,
      expiresAt: quote.expiresAt,
      resource: quote.resource,
      amount: quote.amount,
      payTo: quote.payTo,
      memo: quote.memo,
      mode: 'soroban-escrow' as const,
      txHash: payTx.hash,
    };

    const verified = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload,
      horizon,
      soroban,
      store,
      nowMs: now + 2000,
    });

    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.receipt.settlementChannel).toBe('soroban-escrow');
      expect(verified.receipt.contractId).toBe(MOCK_ESCROW_CONTRACT_ID);
      expect(verified.receipt.contractMethod).toBe('pay_for_tool');
      expect(verified.receipt.challengeHash).toBe(expectedHash);
      expect(verified.receipt.payer).toBe(AGENT_KP.publicKey());
      expect(verified.receipt.amountXlm).toBe('0.05');
    }

    // Replaying the same Soroban txHash must fail with HTTP 409 REPLAY_DETECTED
    const replay = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload,
      horizon,
      soroban,
      store,
      nowMs: now + 3000,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.error.status).toBe(409);
      expect(replay.error.code).toBe('REPLAY_DETECTED');
    }
  });

  it('auto-detects Soroban spend_budget tx via mode tx-hash and rejects contract/hash/amount mismatches', async () => {
    const store = new MemoryReplayStore();
    const now = Date.now();
    const challenge = await createPaymentChallenge(SOROBAN_ENV, dexTool, dexTool.restPath, now);
    const quote = challenge.accepts[0]!;
    const expectedHash = await deriveChallengeHash(quote.memo);

    const spendTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'spend_budget',
      payer: AGENT_KP,
      toolSymbol: 'dex_route_optimizer',
      challengeHashHex: expectedHash,
      amountStroops: 500_000n,
    });
    const wrongContractTx = buildSignedEscrowTx({
      contractId: OTHER_CONTRACT_ID,
      method: 'pay_for_tool',
      payer: AGENT_KP,
      toolSymbol: 'dex_route_optimizer',
      challengeHashHex: expectedHash,
      amountStroops: 500_000n,
    });
    const wrongHashTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'pay_for_tool',
      payer: AGENT_KP,
      toolSymbol: 'dex_route_optimizer',
      challengeHashHex: 'ff'.repeat(32),
      amountStroops: 500_000n,
    });
    const underpayTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'spend_budget',
      payer: AGENT_KP,
      toolSymbol: 'dex_route_optimizer',
      challengeHashHex: expectedHash,
      amountStroops: 100_000n,
    });

    const txMap = new Map([
      [spendTx.hash, spendTx.xdr],
      [wrongContractTx.hash, wrongContractTx.xdr],
      [wrongHashTx.hash, wrongHashTx.xdr],
      [underpayTx.hash, underpayTx.xdr],
    ]);

    const horizon = makeMockHorizon({
      getTransaction: async (hash) =>
        txMap.has(hash)
          ? {
              id: hash,
              hash,
              ledger: 6300060,
              created_at: new Date(now).toISOString(),
              source_account: AGENT_KP.publicKey(),
              successful: true,
              fee_charged: '100',
              max_fee: '1000',
              operation_count: 1,
              memo_type: 'none',
            }
          : null,
      getTransactionOperations: async () => [
        {
          id: 'op-1',
          type: 'invoke_host_function',
          transaction_successful: true,
          source_account: AGENT_KP.publicKey(),
          created_at: new Date(now).toISOString(),
        },
      ],
    });

    const soroban = makeMockSoroban({
      getTransaction: async (hash) => {
        const envelopeXdr = txMap.get(hash);
        return envelopeXdr
          ? {
              status: 'SUCCESS',
              latestLedger: 6300065,
              ledger: 6300060,
              createdAt: Math.floor(now / 1000),
              txHash: hash,
              envelopeXdr,
            }
          : { status: 'NOT_FOUND', latestLedger: 6300065 };
      },
    });

    // Wrong contract -> CONTRACT_MISMATCH
    const badContract = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        challengeId: quote.challengeId,
        challengeSignature: quote.signature,
        expiresAt: quote.expiresAt,
        resource: quote.resource,
        amount: quote.amount,
        payTo: quote.payTo,
        memo: quote.memo,
        mode: 'soroban-escrow',
        txHash: wrongContractTx.hash,
      },
      horizon,
      soroban,
      store,
      nowMs: now + 1000,
    });
    expect(badContract.ok).toBe(false);
    if (!badContract.ok) expect(badContract.error.code).toBe('CONTRACT_MISMATCH');

    // Wrong challenge_hash -> CHALLENGE_HASH_MISMATCH
    const badHash = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        challengeId: quote.challengeId,
        challengeSignature: quote.signature,
        expiresAt: quote.expiresAt,
        resource: quote.resource,
        amount: quote.amount,
        payTo: quote.payTo,
        memo: quote.memo,
        mode: 'soroban-escrow',
        txHash: wrongHashTx.hash,
      },
      horizon,
      soroban,
      store,
      nowMs: now + 1000,
    });
    expect(badHash.ok).toBe(false);
    if (!badHash.ok) expect(badHash.error.code).toBe('CHALLENGE_HASH_MISMATCH');

    // Underpayment -> UNDERPAYMENT
    const badAmt = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        challengeId: quote.challengeId,
        challengeSignature: quote.signature,
        expiresAt: quote.expiresAt,
        resource: quote.resource,
        amount: quote.amount,
        payTo: quote.payTo,
        memo: quote.memo,
        mode: 'soroban-escrow',
        txHash: underpayTx.hash,
      },
      horizon,
      soroban,
      store,
      nowMs: now + 1000,
    });
    expect(badAmt.ok).toBe(false);
    if (!badAmt.ok) expect(badAmt.error.code).toBe('UNDERPAYMENT');

    // Valid spend_budget auto-detected via mode: 'tx-hash'
    const autoDetected = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        challengeId: quote.challengeId,
        challengeSignature: quote.signature,
        expiresAt: quote.expiresAt,
        resource: quote.resource,
        amount: quote.amount,
        payTo: quote.payTo,
        memo: quote.memo,
        mode: 'tx-hash',
        txHash: spendTx.hash,
      },
      horizon,
      soroban,
      store,
      nowMs: now + 1000,
    });
    expect(autoDetected.ok).toBe(true);
    if (autoDetected.ok) {
      expect(autoDetected.receipt.settlementChannel).toBe('soroban-escrow');
      expect(autoDetected.receipt.contractMethod).toBe('spend_budget');
    }
  });

  it('serves GET /api/v1/soroban/stats, /receipt/:hash, /budget/:addr and MCP stellar_soroban_x402_receipt', async () => {
    const sampleHash = '12'.repeat(32);
    const statsScVal = nativeToScVal(
      { total_calls: 7n, total_volume: 3_500_000n },
      { type: { total_calls: ['symbol', 'u64'], total_volume: ['symbol', 'i128'] } }
    );
    const receiptScVal = nativeToScVal(
      {
        payer: Address.fromString(AGENT_KP.publicKey()),
        tool_id: 'dex_route_optimizer',
        amount: 500_000n,
        ledger: 6300049,
        timestamp: 1798180000n,
      },
      {
        type: {
          payer: ['symbol', 'address'],
          tool_id: ['symbol', 'symbol'],
          amount: ['symbol', 'i128'],
          ledger: ['symbol', 'u32'],
          timestamp: ['symbol', 'u64'],
        },
      }
    );
    const budgetScVal = nativeToScVal(12_500_000n, { type: 'i128' });
    const voidScVal = xdr.ScVal.scvVoid();

    const soroban = makeMockSoroban({
      simulateTransaction: async (txXdr) => {
        const parsed = inspectSorobanContractEnvelope(
          txXdr,
          SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE
        );
        const fn = parsed.sorobanInvocations[0]?.functionName;
        if (fn === 'get_stats') {
          return { latestLedger: 6300100, results: [{ xdr: statsScVal.toXdr('base64') }] };
        }
        if (fn === 'get_receipt') {
          const argHash = String(parsed.sorobanInvocations[0]?.args[0] ?? '').toLowerCase();
          return {
            latestLedger: 6300100,
            results: [
              { xdr: (argHash === sampleHash ? receiptScVal : voidScVal).toXdr('base64') },
            ],
          };
        }
        if (fn === 'get_budget') {
          return { latestLedger: 6300100, results: [{ xdr: budgetScVal.toXdr('base64') }] };
        }
        return { latestLedger: 6300100, results: [] };
      },
      getContractEvents: async () => ({
        latestLedger: 6300100,
        events: [
          {
            id: 'ev-1',
            type: 'contract',
            ledger: 6300049,
            ledgerClosedAt: '2026-12-25T15:00:00Z',
            contractId: MOCK_ESCROW_CONTRACT_ID,
            topic: [nativeToScVal('pay_for_tool', { type: 'symbol' }).toXdr('base64')],
            value: nativeToScVal(500_000n, { type: 'i128' }).toXdr('base64'),
            txHash: 'e'.repeat(64),
          },
        ],
      }),
    });

    const app = createApp({
      horizon: makeMockHorizon(),
      soroban,
      replayStore: new MemoryReplayStore(),
    });

    // 1. GET /api/v1/soroban/stats
    const statsRes = await app.request('/api/v1/soroban/stats', {}, SOROBAN_ENV);
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as {
      configured: boolean;
      contractId: string;
      stats: { totalCalls: number; totalVolumeXlm: string };
      recentEvents: Array<{ topics: unknown[]; value: unknown }>;
    };
    expect(statsJson.configured).toBe(true);
    expect(statsJson.contractId).toBe(MOCK_ESCROW_CONTRACT_ID);
    expect(statsJson.stats.totalCalls).toBe(7);
    expect(statsJson.stats.totalVolumeXlm).toBe('0.35');
    expect(statsJson.recentEvents).toHaveLength(1);
    expect(statsJson.recentEvents[0]?.topics[0]).toBe('pay_for_tool');

    // 2. GET /api/v1/soroban/receipt/:challengeHash (found & missing & invalid)
    const foundRes = await app.request(`/api/v1/soroban/receipt/${sampleHash}`, {}, SOROBAN_ENV);
    expect(foundRes.status).toBe(200);
    const foundJson = (await foundRes.json()) as {
      found: boolean;
      receipt: { payer: string; toolId: string; amountXlm: string; ledger: number };
    };
    expect(foundJson.found).toBe(true);
    expect(foundJson.receipt.payer).toBe(AGENT_KP.publicKey());
    expect(foundJson.receipt.toolId).toBe('dex_route_optimizer');
    expect(foundJson.receipt.amountXlm).toBe('0.05');

    const missRes = await app.request(`/api/v1/soroban/receipt/${'00'.repeat(32)}`, {}, SOROBAN_ENV);
    expect(missRes.status).toBe(200);
    expect(((await missRes.json()) as { found: boolean }).found).toBe(false);

    const badHashRes = await app.request('/api/v1/soroban/receipt/not-hex', {}, SOROBAN_ENV);
    expect(badHashRes.status).toBe(400);

    // 3. GET /api/v1/soroban/budget/:address
    const budgetRes = await app.request(
      `/api/v1/soroban/budget/${AGENT_KP.publicKey()}`,
      {},
      SOROBAN_ENV
    );
    expect(budgetRes.status).toBe(200);
    const budgetJson = (await budgetRes.json()) as { budgetXlm: string; budgetStroops: string };
    expect(budgetJson.budgetXlm).toBe('1.25');
    expect(budgetJson.budgetStroops).toBe('12500000');

    const badAddrRes = await app.request('/api/v1/soroban/budget/INVALID', {}, SOROBAN_ENV);
    expect(badAddrRes.status).toBe(400);

    // 4. MCP tool stellar_soroban_x402_receipt
    const mcpRes = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'stellar_soroban_x402_receipt',
            arguments: {
              challengeHash: sampleHash,
              agentAddress: AGENT_KP.publicKey(),
            },
          },
        }),
      },
      SOROBAN_ENV
    );
    expect(mcpRes.status).toBe(200);
    const mcpJson = (await mcpRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(mcpJson.result.isError).toBeUndefined();
    const toolBody = JSON.parse(mcpJson.result.content[0]!.text) as {
      data: {
        stats: { totalCalls: number };
        receiptLookup: { found: boolean };
        budgetLookup: { budgetXlm: string };
      };
    };
    expect(toolBody.data.stats.totalCalls).toBe(7);
    expect(toolBody.data.receiptLookup.found).toBe(true);
    expect(toolBody.data.budgetLookup.budgetXlm).toBe('1.25');

    // 5. /.well-known/x402.json exposes sorobanEscrow & multi-asset support
    const wellKnown = await app.request('/.well-known/x402.json', {}, SOROBAN_ENV);
    const wkJson = (await wellKnown.json()) as {
      sorobanEscrow: { configured: boolean; contractId: string };
      supportedAssets: Array<{ code: string }>;
    };
    expect(wkJson.sorobanEscrow.configured).toBe(true);
    expect(wkJson.sorobanEscrow.contractId).toBe(MOCK_ESCROW_CONTRACT_ID);
    expect(wkJson.supportedAssets.map((a) => a.code)).toEqual(['XLM', 'USDC']);
  });

  it('enforces Soroban args[1] tool_id Symbol matching and keeps paid tool catalog symbols consistent', async () => {
    // 1. Verify 100% consistency between TOOL_CATALOG paid tools, toolIdToSorobanSymbol, and 402 quote hints
    const paidTools = TOOL_CATALOG.filter((t) => t.tier === 'paid');
    const seenSymbols = new Set<string>();
    for (const paidTool of paidTools) {
      const sym = toolIdToSorobanSymbol(paidTool.id);
      expect(sym).toMatch(/^[a-zA-Z0-9_]{1,32}$/);
      expect(seenSymbols.has(sym)).toBe(false);
      seenSymbols.add(sym);
      const ch = await createPaymentChallenge(SOROBAN_ENV, paidTool, paidTool.restPath);
      expect(ch.accepts[0]?.sorobanEscrow?.toolSymbol).toBe(sym);
    }
    expect(toolIdToSorobanSymbol('dex-route-optimizer')).toBe('dex_route_optimizer');
    expect(toolIdToSorobanSymbol('account-soroban-inspector')).toBe('account_soroban_inspector');
    expect(toolIdToSorobanSymbol('tx-receipt-auditor')).toBe('tx_receipt_auditor');

    const now = Date.now();
    const challenge = await createPaymentChallenge(SOROBAN_ENV, dexTool, dexTool.restPath, now);
    const quote = challenge.accepts[0]!;
    const expectedHash = await deriveChallengeHash(quote.memo);

    // 2. Wrong tool_id Symbol in pay_for_tool -> rejected with TOOL_ID_MISMATCH
    const wrongToolPayTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'pay_for_tool',
      payer: AGENT_KP,
      toolSymbol: 'account_soroban_inspector',
      challengeHashHex: expectedHash,
      amountStroops: 500_000n,
    });

    // 3. Wrong tool_id Symbol in spend_budget -> rejected with TOOL_ID_MISMATCH
    const wrongToolSpendTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'spend_budget',
      payer: AGENT_KP,
      toolSymbol: 'tx_receipt_auditor',
      challengeHashHex: expectedHash,
      amountStroops: 500_000n,
    });

    // 4. Non-Symbol ScVal::String in args[1] -> rejected with TOOL_ID_MISMATCH
    const contract = new Contract(MOCK_ESCROW_CONTRACT_ID);
    const stringArgTx = new TransactionBuilder(new Account(AGENT_KP.publicKey(), '501'), {
      fee: '1000',
      networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call(
          'pay_for_tool',
          Address.fromString(AGENT_KP.publicKey()).toScVal(),
          nativeToScVal('dex_route_optimizer', { type: 'string' }),
          nativeToScVal(hexToBytes(expectedHash), { type: 'bytes' }),
          nativeToScVal(500_000n, { type: 'i128' })
        )
      )
      .setTimeout(180)
      .build();
    stringArgTx.sign(AGENT_KP);
    const stringArgHash = bytesToHex(stringArgTx.hash());

    // 5. Missing args[1] altogether -> rejected with TOOL_ID_MISMATCH
    const missingArgTx = new TransactionBuilder(new Account(AGENT_KP.publicKey(), '502'), {
      fee: '1000',
      networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
    })
      .addOperation(
        contract.call('pay_for_tool', Address.fromString(AGENT_KP.publicKey()).toScVal())
      )
      .setTimeout(180)
      .build();
    missingArgTx.sign(AGENT_KP);
    const missingArgHash = bytesToHex(missingArgTx.hash());

    const txMap = new Map([
      [wrongToolPayTx.hash, wrongToolPayTx.xdr],
      [wrongToolSpendTx.hash, wrongToolSpendTx.xdr],
      [stringArgHash, stringArgTx.toXDR()],
      [missingArgHash, missingArgTx.toXDR()],
    ]);

    const soroban = makeMockSoroban({
      getTransaction: async (hash) => {
        const envelopeXdr = txMap.get(hash);
        return envelopeXdr
          ? {
              status: 'SUCCESS',
              latestLedger: 6300080,
              ledger: 6300079,
              createdAt: Math.floor(now / 1000),
              txHash: hash,
              envelopeXdr,
            }
          : { status: 'NOT_FOUND', latestLedger: 6300080 };
      },
    });

    for (const badHash of [
      wrongToolPayTx.hash,
      wrongToolSpendTx.hash,
      stringArgHash,
      missingArgHash,
    ]) {
      const outcome = await verifyAndSettleX402Payment({
        env: SOROBAN_ENV,
        tool: dexTool,
        expectedResource: dexTool.restPath,
        payload: {
          asset: 'XLM',
          challengeId: quote.challengeId,
          challengeHash: expectedHash,
          challengeSignature: quote.signature,
          expiresAt: quote.expiresAt,
          resource: quote.resource,
          amount: quote.amount,
          payTo: quote.payTo,
          memo: quote.memo,
          mode: 'soroban-escrow',
          txHash: badHash,
        },
        horizon: makeMockHorizon(),
        soroban,
        store: new MemoryReplayStore(),
        nowMs: now + 1000,
      });
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.error.status).toBe(402);
        expect(outcome.error.code).toBe('TOOL_ID_MISMATCH');
      }
    }

    // 6. Matching tx-receipt-auditor tool_id succeeds cleanly
    const auditorTool = findToolById('tx-receipt-auditor')!;
    const auditorChallenge = await createPaymentChallenge(
      SOROBAN_ENV,
      auditorTool,
      auditorTool.restPath,
      now
    );
    const auditorQuote = auditorChallenge.accepts[0]!;
    const auditorHash = await deriveChallengeHash(auditorQuote.memo);
    const auditorTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'pay_for_tool',
      payer: AGENT_KP,
      toolSymbol: 'tx_receipt_auditor',
      challengeHashHex: auditorHash,
      amountStroops: 200_000n,
    });
    txMap.set(auditorTx.hash, auditorTx.xdr);

    const okAuditor = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: auditorTool,
      expectedResource: auditorTool.restPath,
      payload: {
        asset: 'XLM',
        challengeId: auditorQuote.challengeId,
        challengeHash: auditorHash,
        challengeSignature: auditorQuote.signature,
        expiresAt: auditorQuote.expiresAt,
        resource: auditorQuote.resource,
        amount: auditorQuote.amount,
        payTo: auditorQuote.payTo,
        memo: auditorQuote.memo,
        mode: 'soroban-escrow',
        txHash: auditorTx.hash,
      },
      horizon: makeMockHorizon(),
      soroban,
      store: new MemoryReplayStore(),
      nowMs: now + 1000,
    });
    expect(okAuditor.ok).toBe(true);
  });

  it('verifies on-chain get_config().treasury == MERCHANT_ADDRESS (fail closed) and caches per (rpcUrl, contractId)', async () => {
    const attackerKp = Keypair.random();
    const now = Date.now();
    const challenge = await createPaymentChallenge(SOROBAN_ENV, dexTool, dexTool.restPath, now);
    const quote = challenge.accepts[0]!;
    const expectedHash = await deriveChallengeHash(quote.memo);

    const validPayTx = buildSignedEscrowTx({
      contractId: MOCK_ESCROW_CONTRACT_ID,
      method: 'pay_for_tool',
      payer: AGENT_KP,
      toolSymbol: 'dex_route_optimizer',
      challengeHashHex: expectedHash,
      amountStroops: 500_000n,
    });

    const basePayload = {
      asset: 'XLM',
      challengeId: quote.challengeId,
      challengeHash: expectedHash,
      challengeSignature: quote.signature,
      expiresAt: quote.expiresAt,
      resource: quote.resource,
      amount: quote.amount,
      payTo: quote.payTo,
      memo: quote.memo,
      mode: 'soroban-escrow' as const,
      txHash: validPayTx.hash,
    };

    const makeTxSoroban = (simulateTransaction: SorobanClient['simulateTransaction']) =>
      makeMockSoroban({
        simulateTransaction,
        getTransaction: async (hash) =>
          hash === validPayTx.hash
            ? {
                status: 'SUCCESS',
                latestLedger: 6300090,
                ledger: 6300089,
                createdAt: Math.floor(now / 1000),
                txHash: validPayTx.hash,
                envelopeXdr: validPayTx.xdr,
              }
            : { status: 'NOT_FOUND', latestLedger: 6300090 },
      });

    // 1. Live RPC simulation returns mismatched treasury -> fail closed with TREASURY_MISMATCH
    const badTreasuryXdr = makeConfigScVal(attackerKp.publicKey()).toXdr('base64');
    const badTreasurySoroban = makeTxSoroban(async () => ({
      latestLedger: 6300090,
      results: [{ xdr: badTreasuryXdr }],
    }));

    const rpcMismatch = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: basePayload,
      horizon: makeMockHorizon(),
      soroban: badTreasurySoroban,
      store: new MemoryReplayStore(),
      nowMs: now + 1000,
    });
    expect(rpcMismatch.ok).toBe(false);
    if (!rpcMismatch.ok) {
      expect(rpcMismatch.error.status).toBe(502);
      expect(rpcMismatch.error.code).toBe('TREASURY_MISMATCH');
    }

    // 2. Cleanly injected fetchEscrowConfig returning wrong treasury -> fail closed with TREASURY_MISMATCH
    clearEscrowConfigCache();
    const injectedMismatch = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: basePayload,
      horizon: makeMockHorizon(),
      soroban: makeTxSoroban(async () => ({ latestLedger: 6300090, results: [] })),
      store: new MemoryReplayStore(),
      nowMs: now + 1000,
      fetchEscrowConfig: async () => ({
        admin: MERCHANT_KP.publicKey(),
        token: STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC,
        treasury: attackerKp.publicKey(),
        latestLedger: 6300090,
      }),
    });
    expect(injectedMismatch.ok).toBe(false);
    if (!injectedMismatch.ok) {
      expect(injectedMismatch.error.status).toBe(502);
      expect(injectedMismatch.error.code).toBe('TREASURY_MISMATCH');
    }

    // 3. RPC error while reading get_config() -> fail closed with ESCROW_CONFIG_ERROR (and never cached)
    clearEscrowConfigCache();
    const failingSoroban = makeTxSoroban(async () => {
      throw new Error('Soroban RPC timeout');
    });
    const rpcErr = await verifyAndSettleX402Payment({
      env: SOROBAN_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: basePayload,
      horizon: makeMockHorizon(),
      soroban: failingSoroban,
      store: new MemoryReplayStore(),
      nowMs: now + 1000,
    });
    expect(rpcErr.ok).toBe(false);
    if (!rpcErr.ok) {
      expect(rpcErr.error.status).toBe(502);
      expect(rpcErr.error.code).toBe('ESCROW_CONFIG_ERROR');
    }

    // 4. Per-isolate TTL/memo cache keyed by (rpcUrl, contractId) avoids repeated RPC calls
    let simCalls = 0;
    const goodConfigXdr = makeConfigScVal(MERCHANT_KP.publicKey()).toXdr('base64');
    const countingSoroban = makeMockSoroban({
      simulateTransaction: async () => {
        simCalls++;
        return { latestLedger: 6300095, results: [{ xdr: goodConfigXdr }] };
      },
    });

    const c1 = await queryEscrowConfig(countingSoroban, SOROBAN_ENV, MOCK_ESCROW_CONTRACT_ID, {
      nowMs: 1_000,
      ttlMs: 60_000,
    });
    const c2 = await queryEscrowConfig(countingSoroban, SOROBAN_ENV, MOCK_ESCROW_CONTRACT_ID, {
      nowMs: 30_000,
      ttlMs: 60_000,
    });
    expect(c1.treasury).toBe(MERCHANT_KP.publicKey());
    expect(c2.treasury).toBe(MERCHANT_KP.publicKey());
    expect(simCalls).toBe(1); // Cache hit on same (rpcUrl, contractId)

    // Different rpcUrl misses cache
    await queryEscrowConfig(
      countingSoroban,
      { ...SOROBAN_ENV, SOROBAN_RPC_URL: 'https://alt-rpc.testnet.stellar.org' },
      MOCK_ESCROW_CONTRACT_ID,
      { nowMs: 30_000, ttlMs: 60_000 }
    );
    expect(simCalls).toBe(2);

    // Different contractId misses cache
    await queryEscrowConfig(countingSoroban, SOROBAN_ENV, OTHER_CONTRACT_ID, {
      nowMs: 30_000,
      ttlMs: 60_000,
    });
    expect(simCalls).toBe(3);

    // Expired TTL misses cache
    await queryEscrowConfig(countingSoroban, SOROBAN_ENV, MOCK_ESCROW_CONTRACT_ID, {
      nowMs: 70_000,
      ttlMs: 60_000,
    });
    expect(simCalls).toBe(4);
  });

  it('queryEscrowEvents honors env.ORBIT402_ESCROW_START_LEDGER and DEPLOYED_TESTNET.json deploy ledger', async () => {
    const expectedJsonStart = Math.max(1, deployedTestnet.transactions.deployContract.ledger - 5);
    expect(resolveEscrowStartLedger()).toBe(expectedJsonStart);
    expect(resolveEscrowStartLedger({ ORBIT402_ESCROW_START_LEDGER: '6412345' })).toBe(6412345);
    expect(resolveEscrowStartLedger({ ORBIT402_ESCROW_START_LEDGER: 'not-a-number' })).toBe(
      expectedJsonStart
    );

    const seenStartLedgers: number[] = [];
    const soroban = makeMockSoroban({
      getHealth: async () => ({
        status: 'healthy',
        latestLedger: 6450000,
        oldestLedger: 6350000,
        ledgerRetentionWindow: 100000,
      }),
      getContractEvents: async (_contractId, startLedger) => {
        seenStartLedgers.push(startLedger);
        return { events: [], latestLedger: 6450000 };
      },
    });

    // 1. With optional env.ORBIT402_ESCROW_START_LEDGER configured
    await queryEscrowEvents(soroban, MOCK_ESCROW_CONTRACT_ID, 5, {
      ORBIT402_ESCROW_START_LEDGER: '6412345',
    });
    expect(seenStartLedgers).toEqual([6445000, 6412345]);

    // 2. Without env var -> falls back to DEPLOYED_TESTNET.json deployContract.ledger minus buffer
    seenStartLedgers.length = 0;
    await queryEscrowEvents(soroban, MOCK_ESCROW_CONTRACT_ID, 5, {});
    expect(seenStartLedgers).toEqual([6445000, expectedJsonStart]);
  });
});

describe('Freighter Wallet Integration & Browser Signer Flow', () => {
  afterEach(() => {
    delete (globalThis as unknown as { freighterApi?: unknown }).freighterApi;
  });

  it('connects Freighter, builds unsigned XDR, signs via Freighter, and settles against Orbit402 x402 verifier', async () => {
    const freighterKp = Keypair.random();

    // Inject realistic Freighter window bridge signing real Stellar XDRs
    (globalThis as unknown as { freighterApi: unknown }).freighterApi = {
      isConnected: async () => true,
      requestAccess: async () => ({ address: freighterKp.publicKey() }),
      getNetwork: async () => ({
        network: 'TESTNET',
        networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
      }),
      signTransaction: async (unsignedXdr: string, opts: { networkPassphrase: string }) => {
        const parsed = TransactionBuilder.fromXDR(unsignedXdr, opts.networkPassphrase);
        parsed.sign(freighterKp);
        return {
          signedTxXdr: parsed.toXDR(),
          signerAddress: freighterKp.publicKey(),
        };
      },
    };

    // Import browser-entry module to register globalThis.Orbit402BrowserWallet
    await import('../src/client/browser-entry.js');
    const bw = (
      globalThis as unknown as {
        Orbit402BrowserWallet: {
          detectFreighter: () => Promise<{ installed: boolean; source: string }>;
          connectFreighter: () => Promise<{ address: string; isTestnet: boolean }>;
          buildUnsignedPaymentXdr: (p: {
            sourcePublicKey: string;
            sequence: string;
            destination: string;
            amountDecimal: string;
            asset?: string;
            memo: string;
            networkPassphrase: string;
          }) => { txXdr: string; txHash: string };
          signWithFreighter: (p: {
            unsignedXdr: string;
            networkPassphrase: string;
            address: string;
          }) => Promise<{ signedTxXdr: string; signerAddress: string; txHash: string }>;
        };
      }
    ).Orbit402BrowserWallet;

    const det = await bw.detectFreighter();
    expect(det.installed).toBe(true);

    const conn = await bw.connectFreighter();
    expect(conn.address).toBe(freighterKp.publicKey());
    expect(conn.isTestnet).toBe(true);

    // Execute end-to-end 402 -> Freighter sign -> 200 OK against createApp()
    const app = createApp({
      horizon: makeMockHorizon(),
      soroban: makeMockSoroban(),
      replayStore: new MemoryReplayStore(),
    });

    const probe = await app.request(
      '/api/v1/dex/route',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceAsset: 'XLM', amount: '25' }),
      },
      SOROBAN_ENV
    );
    expect(probe.status).toBe(402);
    const challenge = decodeBase64Json<X402ChallengeEnvelope>(
      probe.headers.get('PAYMENT-REQUIRED')!
    );
    const quote = challenge.accepts[0]!;

    const unsigned = bw.buildUnsignedPaymentXdr({
      sourcePublicKey: conn.address,
      sequence: '777',
      destination: quote.payTo,
      amountDecimal: quote.amountDecimal,
      asset: quote.asset,
      memo: quote.memo,
      networkPassphrase: quote.networkPassphrase,
    });
    const signed = await bw.signWithFreighter({
      unsignedXdr: unsigned.txXdr,
      networkPassphrase: quote.networkPassphrase,
      address: conn.address,
    });
    expect(signed.signerAddress).toBe(freighterKp.publicKey());
    expect(signed.txHash).toHaveLength(64);

    const paymentHeader = encodeBase64Json({
      x402Version: 2,
      scheme: quote.scheme,
      network: quote.network,
      asset: quote.asset,
      challengeId: quote.challengeId,
      challengeHash: quote.challengeHash,
      challengeSignature: quote.signature,
      expiresAt: quote.expiresAt,
      resource: quote.resource,
      amount: quote.amount,
      payTo: quote.payTo,
      memo: quote.memo,
      mode: 'tx-envelope',
      txXdr: signed.signedTxXdr,
    });

    const settled = await app.request(
      '/api/v1/dex/route',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'PAYMENT-SIGNATURE': paymentHeader,
        },
        body: JSON.stringify({ sourceAsset: 'XLM', amount: '25' }),
      },
      SOROBAN_ENV
    );
    expect(settled.status).toBe(200);
    const body = (await settled.json()) as {
      paymentReceipt: { payer: string; txHash: string };
    };
    expect(body.paymentReceipt.payer).toBe(freighterKp.publicKey());
    expect(body.paymentReceipt.txHash).toBe(signed.txHash);
  });

  it('gracefully detects absent Freighter and builds unsigned USDC multi-asset XDR', async () => {
    delete (globalThis as unknown as { freighterApi?: unknown }).freighterApi;
    await import('../src/client/browser-entry.js');
    const bw = (
      globalThis as unknown as {
        Orbit402BrowserWallet: {
          detectFreighter: () => Promise<{ installed: boolean; source: string }>;
          connectFreighter: () => Promise<unknown>;
          buildUnsignedPaymentXdr: (p: {
            sourcePublicKey: string;
            sequence: string;
            destination: string;
            amountDecimal: string;
            asset?: string;
            memo: string;
            networkPassphrase: string;
          }) => { txXdr: string; txHash: string };
        };
      }
    ).Orbit402BrowserWallet;

    const det = await bw.detectFreighter();
    expect(det.installed).toBe(false);
    await expect(bw.connectFreighter()).rejects.toThrow(/Friendbot/i);

    const unsignedUsdc = bw.buildUnsignedPaymentXdr({
      sourcePublicKey: AGENT_KP.publicKey(),
      sequence: '888',
      destination: MERCHANT_KP.publicKey(),
      amountDecimal: '0.01',
      asset: TESTNET_USDC_ASSET_SPEC,
      memo: 'o402:abcdef0123456789',
      networkPassphrase: SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
    });
    expect(unsignedUsdc.txHash).toHaveLength(64);
    const parsed = inspectStellarPaymentEnvelope(
      unsignedUsdc.txXdr,
      SOROBAN_ENV.STELLAR_NETWORK_PASSPHRASE,
      { requireSignatures: false }
    );
    expect(parsed.payments[0]?.asset).toBe(TESTNET_USDC_ASSET_SPEC);
    expect(parsed.payments[0]?.amountStroops).toBe(100_000n);
  });

  it('renders Freighter UI, 5-stage x402 wire inspector, 409 replay button, and Soroban Contract ID in playground HTML', async () => {
    const app = createApp({
      horizon: makeMockHorizon(),
      soroban: makeMockSoroban(),
      replayStore: new MemoryReplayStore(),
    });
    const res = await app.request('/', {}, SOROBAN_ENV);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Connect Freighter Wallet');
    expect(html).toContain('Interactive x402 Protocol Wire Inspector');
    expect(html).toContain('Test Replay Attack (HTTP 409)');
    expect(html).toContain(MOCK_ESCROW_CONTRACT_ID);
    expect(html).toContain('/api/v1/soroban/stats');
  });

  it('handles unconfigured Soroban escrow gracefully across REST & verifier', async () => {
    const noEscrowEnv: Env = { ...SOROBAN_ENV, SOROBAN_ESCROW_CONTRACT_ID: undefined };
    const app = createApp({
      horizon: makeMockHorizon(),
      soroban: makeMockSoroban(),
      replayStore: new MemoryReplayStore(),
    });
    const statsRes = await app.request('/api/v1/soroban/stats', {}, noEscrowEnv);
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as { configured: boolean; contractId: string | null };
    expect(statsJson.configured).toBe(false);
    expect(statsJson.contractId).toBeNull();

    const dexTool = findToolById('dex-route-optimizer')!;
    const challenge = await createPaymentChallenge(noEscrowEnv, dexTool, dexTool.restPath);
    const q = challenge.accepts[0]!;
    const out = await verifyAndSettleX402Payment({
      env: noEscrowEnv,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        challengeId: q.challengeId,
        challengeSignature: q.signature,
        expiresAt: q.expiresAt,
        resource: q.resource,
        amount: q.amount,
        payTo: q.payTo,
        memo: q.memo,
        mode: 'soroban-escrow',
        txHash: 'a'.repeat(64),
      },
      horizon: makeMockHorizon(),
      soroban: makeMockSoroban(),
      store: new MemoryReplayStore(),
    });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.status).toBe(400);
      expect(out.error.code).toBe('SOROBAN_NOT_CONFIGURED');
    }
  });

  it('supports Orbit402AgentClient selecting Testnet USDC preferredAsset automatically', async () => {
    const { Orbit402AgentClient } = await import('../src/client/agent-wallet.js');
    const app = createApp({
      horizon: makeMockHorizon(),
      soroban: makeMockSoroban(),
      replayStore: new MemoryReplayStore(),
    });

    const routedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(SOROBAN_ENV.HORIZON_URL + '/accounts/')) {
        return new Response(JSON.stringify({ sequence: '420' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return app.fetch(new Request(url, init), SOROBAN_ENV);
    };

    const usdcAgent = new Orbit402AgentClient({
      baseUrl: 'https://orbit402.local',
      preferredAsset: 'USDC',
      budget: { maxPerCallXlm: '0.05', maxSessionXlm: '0.20' },
      fetchImpl: routedFetch,
    });

    const res = await usdcAgent.callPaidRest('/api/v1/dex/route', {
      sourceAsset: 'XLM',
      amount: '25',
    });
    expect(res.status).toBe(200);
    expect(res.receipt?.asset).toBe(TESTNET_USDC_ASSET_SPEC);
    expect(res.receipt?.assetCode).toBe('USDC');
    expect(res.receipt?.amountDecimal).toBe('0.01');
  });
});
