import { describe, it, expect } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { runDexRouteOptimizer, parseAssetSpec } from '../src/tools/dex-route.js';
import { runAccountOrSorobanInspector } from '../src/tools/account-soroban.js';
import { runTxReceiptAuditor } from '../src/tools/tx-auditor.js';
import { runNetworkPulse } from '../src/tools/network-pulse.js';
import { MemoryReplayStore } from '../src/x402/store.js';
import { STELLAR_TESTNET_DEFAULTS } from '../src/config/catalog.js';
import type { HorizonClient } from '../src/stellar/horizon.js';
import type { SorobanClient } from '../src/stellar/soroban.js';

const SAMPLE_ACCOUNT = Keypair.random().publicKey();

function mockHorizon(overrides: Partial<HorizonClient> = {}): HorizonClient {
  return {
    getLatestLedger: async () => ({
      sequence: 6262000,
      hash: '1'.repeat(64),
      closed_at: '2026-12-15T11:00:00Z',
      successful_transaction_count: 42,
      failed_transaction_count: 1,
      operation_count: 88,
      base_fee_in_stroops: 100,
      base_reserve_in_stroops: 5_000_000,
      protocol_version: 30,
    }),
    getTransaction: async (hash) => ({
      id: hash,
      hash,
      ledger: 6261999,
      created_at: '2026-12-15T10:59:55Z',
      source_account: SAMPLE_ACCOUNT,
      successful: true,
      fee_charged: '200',
      max_fee: '1000',
      operation_count: 1,
      memo_type: 'text',
      memo: 'o402:abcdef0123456789',
    }),
    getTransactionOperations: async () => [
      {
        id: '999',
        type: 'payment',
        transaction_successful: true,
        source_account: SAMPLE_ACCOUNT,
        from: SAMPLE_ACCOUNT,
        to: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
        asset_type: 'native',
        amount: '0.0500000',
        created_at: '2026-12-15T10:59:55Z',
      },
    ],
    getTransactionEffects: async () => [{ type: 'account_debited' }, { type: 'account_credited' }],
    submitTransaction: async () => ({ hash: '2'.repeat(64), ledger: 6262001, successful: true }),
    getAccount: async (id) => ({
      id,
      account_id: id,
      sequence: '50000',
      subentry_count: 2,
      num_sponsoring: 0,
      num_sponsored: 0,
      thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
      flags: {
        auth_required: false,
        auth_revocable: false,
        auth_immutable: false,
        auth_clawback_enabled: false,
      },
      balances: [
        { asset_type: 'native', balance: '9999.9500000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
          balance: '125.5000000',
          limit: '100000.0000000',
        },
      ],
      signers: [{ key: id, weight: 1, type: 'ed25519_public_key' }],
    }),
    getAccountTransactions: async () => [],
    getOrderBook: async () => ({
      bids: [
        { price: '0.2500000', amount: '5.0000000', price_r: { n: 1, d: 4 } },
        { price: '0.2400000', amount: '10.0000000', price_r: { n: 6, d: 25 } },
      ],
      asks: [{ price: '0.2550000', amount: '20.0000000', price_r: { n: 51, d: 200 } }],
      base: { asset_type: 'native' },
      counter: {
        asset_type: 'credit_alphanum4',
        asset_code: 'USDC',
        asset_issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
      },
    }),
    findStrictSendPaths: async () => [
      {
        source_asset_type: 'native',
        source_amount: '25.0000000',
        destination_asset_type: 'credit_alphanum4',
        destination_asset_code: 'USDC',
        destination_asset_issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
        destination_amount: '6.3500000',
        path: [],
      },
    ],
    fundWithFriendbot: async () => ({ status: 200, hash: '3'.repeat(64) }),
    ...overrides,
  };
}

function mockSoroban(overrides: Partial<SorobanClient> = {}): SorobanClient {
  return {
    getHealth: async () => ({
      status: 'healthy',
      latestLedger: 6261999,
      oldestLedger: 6140000,
      ledgerRetentionWindow: 121999,
    }),
    getLedgerEntries: async () => ({
      entries: [],
      latestLedger: 6261999,
    }),
    getContractEvents: async () => ({
      events: [],
      latestLedger: 6261999,
    }),
    simulateTransaction: async () => ({
      latestLedger: 6261999,
      results: [],
    }),
    getTransaction: async () => ({
      status: 'NOT_FOUND',
      latestLedger: 6261999,
    }),
    ...overrides,
  };
}

describe('Stellar Intelligence Tools', () => {
  it('parses native XLM and credit assets and rejects invalid formats', () => {
    expect(parseAssetSpec('XLM')).toEqual({ raw: 'XLM', type: 'native' });
    const usdc = parseAssetSpec(`USDC:${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER}`);
    expect(usdc.type).toBe('credit_alphanum4');
    expect(() => parseAssetSpec('BAD:NOTASTELLARKEY')).toThrow();
  });

  it('computes live Stellar network pulse across Horizon & Soroban RPC', async () => {
    const pulse = await runNetworkPulse(mockHorizon(), mockSoroban());
    expect(pulse.horizon.latestLedger).toBe(6262000);
    expect(pulse.horizon.protocolVersion).toBe(30);
    expect(pulse.sorobanRpc.status).toBe('healthy');
    expect(pulse.horizonSorobanLedgerDelta).toBe(1);
  });

  it('computes SDEX spread, slippage simulation, and ranks optimal strict-send route', async () => {
    const res = await runDexRouteOptimizer(
      {
        sourceAsset: 'XLM',
        destinationAsset: `USDC:${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER}`,
        amount: '25',
      },
      mockHorizon()
    );
    expect(res.orderbookSummary.bestBid).toBe(0.25);
    expect(res.orderbookSummary.bestAsk).toBe(0.255);
    expect(res.orderbookSummary.spreadBps).toBeGreaterThan(0);
    expect(res.orderbookSummary.directOrderbookSimulation.fullyFilled).toBe(true);
    expect(res.optimalRoute?.destinationAmount).toBe('6.3500000');
    expect(res.recommendation).toContain('pathPaymentStrictSend');
  });

  it('inspects Stellar G... accounts with accurate reserve headroom math', async () => {
    const res = await runAccountOrSorobanInspector(
      { target: SAMPLE_ACCOUNT, recentTxLimit: 5 },
      mockHorizon(),
      mockSoroban()
    );
    expect(res.kind).toBe('stellar_account');
    if (res.kind === 'stellar_account' && res.exists && res.reserveAnalysis) {
      // (2 base + 2 subentries) * 0.5 XLM = 2.0 XLM minimum reserve
      expect(res.reserveAnalysis.minimumReserveXlm).toBe(2);
      expect(res.reserveAnalysis.spendableXlm).toBeCloseTo(9997.95, 4);
      expect(res.balances).toHaveLength(2);
    }
  });

  it('inspects Soroban C... contract IDs via Soroban RPC getLedgerEntries', async () => {
    const res = await runAccountOrSorobanInspector(
      { target: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC, recentTxLimit: 3 },
      mockHorizon(),
      mockSoroban()
    );
    expect(res.kind).toBe('soroban_contract');
    expect(res.target).toBe(STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC);
  });

  it('audits Stellar tx hashes and cross-checks Orbit402 settlement receipts', async () => {
    const store = new MemoryReplayStore();
    const hash = 'c'.repeat(64);
    const audit = await runTxReceiptAuditor({ txHash: hash }, mockHorizon(), store);
    expect(audit.verifiedOnChain).toBe(true);
    expect(audit.memo?.isOrbit402Bound).toBe(true);
    expect(audit.payments).toHaveLength(1);
    expect(
      audit.orbit402Settlement && 'redeemed' in audit.orbit402Settlement
        ? audit.orbit402Settlement.redeemed
        : true
    ).toBe(false);
  });
});
