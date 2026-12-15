import { describe, it, expect } from 'vitest';
import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  STELLAR_TESTNET_DEFAULTS,
  findToolById,
  stroopsToXlm,
  xlmToStroops,
} from '../src/config/catalog.js';
import {
  createPaymentChallenge,
  decodeBase64Json,
  encodeBase64Json,
  parsePaymentHeader,
} from '../src/x402/challenge.js';
import { MemoryReplayStore } from '../src/x402/store.js';
import { verifyAndSettleX402Payment } from '../src/x402/verifier.js';
import { inspectStellarPaymentEnvelope } from '../src/stellar/xdr-inspector.js';
import type { Env } from '../src/types.js';
import type { HorizonClient } from '../src/stellar/horizon.js';

const MERCHANT_KP = Keypair.random();
const AGENT_KP = Keypair.random();

const TEST_ENV: Env = {
  MERCHANT_ADDRESS: MERCHANT_KP.publicKey(),
  HORIZON_URL: STELLAR_TESTNET_DEFAULTS.HORIZON_URL,
  SOROBAN_RPC_URL: STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL,
  FRIENDBOT_URL: STELLAR_TESTNET_DEFAULTS.FRIENDBOT_URL,
  STELLAR_NETWORK_PASSPHRASE: STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE,
  CAIP2_NETWORK: STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
  CHALLENGE_SECRET: 'test-super-secret-hmac-key-32-bytes-minimum',
  CHALLENGE_TTL_SECONDS: '300',
};

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function signTestPaymentTx(opts: {
  destination: string;
  amountXlm: string;
  memo?: string;
  signed?: boolean;
  asset?: Asset;
}) {
  const account = new Account(AGENT_KP.publicKey(), '1000');
  const builder = new TransactionBuilder(account, {
    fee: '1000',
    networkPassphrase: TEST_ENV.STELLAR_NETWORK_PASSPHRASE,
  }).addOperation(
    Operation.payment({
      destination: opts.destination,
      asset: opts.asset ?? Asset.native(),
      amount: opts.amountXlm,
    })
  );
  if (opts.memo) {
    builder.addMemo(Memo.text(opts.memo));
  }
  const tx = builder.setTimeout(180).build();
  if (opts.signed !== false) {
    tx.sign(AGENT_KP);
  }
  return {
    xdr: tx.toXDR(),
    hash: bytesToHex(tx.hash()),
  };
}

function makeMockHorizon(overrides: Partial<HorizonClient> = {}): HorizonClient {
  return {
    getLatestLedger: async () => ({
      sequence: 6261757,
      hash: 'a'.repeat(64),
      closed_at: new Date().toISOString(),
      successful_transaction_count: 10,
      failed_transaction_count: 0,
      operation_count: 15,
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
        ledger: 6261800,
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

describe('XLM stroop conversions & x402 challenge codecs', () => {
  it('accurately converts between XLM and stroops', () => {
    expect(xlmToStroops('0.05')).toBe(500_000n);
    expect(xlmToStroops('1.2345678')).toBe(12_345_678n);
    expect(stroopsToXlm(500_000n)).toBe('0.05');
    expect(stroopsToXlm('10000000')).toBe('1');
    expect(() => xlmToStroops('-1')).toThrow();
  });

  it('round-trips base64 JSON headers cleanly', () => {
    const sample = { x402Version: 2, memo: 'o402:1234567890abcdef' };
    const encoded = encodeBase64Json(sample);
    expect(decodeBase64Json(encoded)).toEqual(sample);
  });

  it('rejects malformed PAYMENT-SIGNATURE payloads', () => {
    expect(() => parsePaymentHeader(encodeBase64Json({ mode: 'invalid' }))).toThrow();
    expect(() =>
      parsePaymentHeader(
        encodeBase64Json({
          mode: 'tx-hash',
          challengeId: 'abc',
          challengeSignature: 'sig',
          expiresAt: new Date().toISOString(),
          resource: '/api/v1/dex/route',
          amount: '500000',
          payTo: MERCHANT_KP.publicKey(),
          memo: 'o402:abc',
          txHash: 'not-a-64-hex-hash',
        })
      )
    ).toThrow();
  });
});

describe('Stellar XDR inspector & dual-mode x402 settlement verifier', () => {
  const dexTool = findToolById('dex-route-optimizer')!;

  it('inspects valid signed Stellar payment XDR and rejects unsigned envelopes', () => {
    const valid = signTestPaymentTx({
      destination: MERCHANT_KP.publicKey(),
      amountXlm: '0.05',
      memo: 'o402:0123456789abcdef',
    });
    const parsed = inspectStellarPaymentEnvelope(
      valid.xdr,
      TEST_ENV.STELLAR_NETWORK_PASSPHRASE
    );
    expect(parsed.hashHex).toBe(valid.hash);
    expect(parsed.hashHex).toHaveLength(64);
    expect(parsed.memoText).toBe('o402:0123456789abcdef');
    expect(parsed.signatureCount).toBe(1);
    expect(parsed.payments[0]?.amountStroops).toBe(500_000n);

    const unsigned = signTestPaymentTx({
      destination: MERCHANT_KP.publicKey(),
      amountXlm: '0.05',
      memo: 'o402:0123456789abcdef',
      signed: false,
    });
    expect(() =>
      inspectStellarPaymentEnvelope(unsigned.xdr, TEST_ENV.STELLAR_NETWORK_PASSPHRASE)
    ).toThrow(/zero cryptographic signatures/i);
  });

  it('settles valid tx-envelope payment and blocks replay with 409', async () => {
    const store = new MemoryReplayStore();
    const horizon = makeMockHorizon();
    const challenge = await createPaymentChallenge(TEST_ENV, dexTool, dexTool.restPath);
    const quote = challenge.accepts[0]!;
    const signed = signTestPaymentTx({
      destination: quote.payTo,
      amountXlm: quote.amountXlm,
      memo: quote.memo,
    });

    const payload = {
      x402Version: 2,
      scheme: quote.scheme,
      network: quote.network,
      challengeId: quote.challengeId,
      challengeSignature: quote.signature,
      expiresAt: quote.expiresAt,
      resource: quote.resource,
      amount: quote.amount,
      payTo: quote.payTo,
      memo: quote.memo,
      mode: 'tx-envelope' as const,
      txXdr: signed.xdr,
    };

    const res1 = await verifyAndSettleX402Payment({
      env: TEST_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload,
      horizon,
      store,
    });
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.receipt.txHash).toBe(signed.hash);
      expect(res1.receipt.amountXlm).toBe('0.05');
      expect(res1.receipt.mode).toBe('tx-envelope');
    }

    // Replay the exact same tx -> must fail with 409 REPLAY_DETECTED
    const res2 = await verifyAndSettleX402Payment({
      env: TEST_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload,
      horizon,
      store,
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.status).toBe(409);
      expect(res2.error.code).toBe('REPLAY_DETECTED');
    }
  });

  it('rejects tampered HMAC signature, wrong memo, underpayment, and expired quote', async () => {
    const store = new MemoryReplayStore();
    const horizon = makeMockHorizon();
    const now = Date.now();
    const challenge = await createPaymentChallenge(TEST_ENV, dexTool, dexTool.restPath, now);
    const quote = challenge.accepts[0]!;
    const goodTx = signTestPaymentTx({
      destination: quote.payTo,
      amountXlm: quote.amountXlm,
      memo: quote.memo,
    });

    // Tampered signature
    const badSig = await verifyAndSettleX402Payment({
      env: TEST_ENV,
      tool: dexTool,
      expectedResource: dexTool.restPath,
      payload: {
        challengeId: quote.challengeId,
        challengeSignature: '00'.repeat(32),
        expiresAt: quote.expiresAt,
        resource: quote.resource,
        amount: quote.amount,
        payTo: quote.payTo,
        memo: quote.memo,
        mode: 'tx-envelope',
        txXdr: goodTx.xdr,
      },
      horizon,
      store,
      nowMs: now + 1000,
    });
    expect(badSig.ok).toBe(false);
    if (!badSig.ok) expect(badSig.error.code).toBe('INVALID_CHALLENGE_SIGNATURE');

    // Expired quote
    const expired = await verifyAndSettleX402Payment({
      env: TEST_ENV,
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
        mode: 'tx-envelope',
        txXdr: goodTx.xdr,
      },
      horizon,
      store,
      nowMs: now + 400_000,
    });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.error.code).toBe('CHALLENGE_EXPIRED');

    // Wrong memo in XDR
    const wrongMemoTx = signTestPaymentTx({
      destination: quote.payTo,
      amountXlm: quote.amountXlm,
      memo: 'o402:wrongmemo123456',
    });
    const badMemo = await verifyAndSettleX402Payment({
      env: TEST_ENV,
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
        mode: 'tx-envelope',
        txXdr: wrongMemoTx.xdr,
      },
      horizon,
      store,
      nowMs: now + 1000,
    });
    expect(badMemo.ok).toBe(false);
    if (!badMemo.ok) expect(badMemo.error.code).toBe('MEMO_MISMATCH');

    // Underpayment in XDR
    const underpayTx = signTestPaymentTx({
      destination: quote.payTo,
      amountXlm: '0.01',
      memo: quote.memo,
    });
    const underpay = await verifyAndSettleX402Payment({
      env: TEST_ENV,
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
        mode: 'tx-envelope',
        txXdr: underpayTx.xdr,
      },
      horizon,
      store,
      nowMs: now + 1000,
    });
    expect(underpay.ok).toBe(false);
    if (!underpay.ok) expect(underpay.error.code).toBe('UNDERPAYMENT');
  });

  it('verifies direct tx-hash settlement via Horizon tx + operations lookup', async () => {
    const store = new MemoryReplayStore();
    const challenge = await createPaymentChallenge(TEST_ENV, dexTool, dexTool.restPath);
    const quote = challenge.accepts[0]!;
    const txHash = 'b'.repeat(64);
    const nowIso = new Date().toISOString();

    const horizon = makeMockHorizon({
      getTransaction: async (h) =>
        h === txHash
          ? {
              id: txHash,
              hash: txHash,
              ledger: 6261901,
              created_at: nowIso,
              source_account: AGENT_KP.publicKey(),
              successful: true,
              fee_charged: '100',
              max_fee: '1000',
              operation_count: 1,
              memo_type: 'text',
              memo: quote.memo,
            }
          : null,
      getTransactionOperations: async () => [
        {
          id: '12345',
          type: 'payment',
          transaction_successful: true,
          source_account: AGENT_KP.publicKey(),
          from: AGENT_KP.publicKey(),
          to: quote.payTo,
          asset_type: 'native',
          amount: '0.0500000',
          created_at: nowIso,
        },
      ],
    });

    const outcome = await verifyAndSettleX402Payment({
      env: TEST_ENV,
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
        txHash,
      },
      horizon,
      store,
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.receipt.mode).toBe('tx-hash');
      expect(outcome.receipt.ledger).toBe(6261901);
      expect(outcome.receipt.payer).toBe(AGENT_KP.publicKey());
    }
  });
});
