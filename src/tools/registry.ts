import type { Env, ReplayStore } from '../types.js';
import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  TESTNET_USDC_ASSET_SPEC,
  TOOL_CATALOG,
  stroopsToXlm,
} from '../config/catalog.js';
import { getEscrowContractId } from '../stellar/escrow.js';
import { runNetworkPulse } from './network-pulse.js';
import { runDexRouteOptimizer } from './dex-route.js';
import { runAccountOrSorobanInspector } from './account-soroban.js';
import { runTxReceiptAuditor } from './tx-auditor.js';
import { runSorobanEscrowReceipt } from './soroban-receipt.js';

export interface ToolExecutionContext {
  env: Env;
  horizon: HorizonClient;
  soroban: SorobanClient;
  store: ReplayStore;
}

export async function buildPricingCatalogPayload(
  env: Env,
  store: ReplayStore
) {
  const stats = await store.getStats();
  const escrowContractId = getEscrowContractId(env);
  const nativeXlmSac = env.NATIVE_XLM_SAC_ID || STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC;

  return {
    service: env.SERVICE_NAME ?? 'Orbit402 Stellar x402 Gateway & MCP',
    protocol: {
      x402Version: 2,
      scheme: 'exact-stellar',
      network: env.CAIP2_NETWORK || STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
      networkPassphrase:
        env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE,
      headers: {
        challenge: 'PAYMENT-REQUIRED',
        payment: 'PAYMENT-SIGNATURE',
        receipt: 'PAYMENT-RESPONSE',
      },
      settlementModes: escrowContractId
        ? ['tx-envelope', 'tx-hash', 'soroban-escrow']
        : ['tx-envelope', 'tx-hash'],
      supportedAssets: [
        {
          asset: 'XLM',
          code: 'XLM',
          issuer: null,
          sacContractId: nativeXlmSac,
          decimals: 7,
        },
        {
          asset: TESTNET_USDC_ASSET_SPEC,
          code: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE,
          issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
          sacContractId: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC,
          decimals: 7,
        },
      ],
    },
    merchant: {
      address: env.MERCHANT_ADDRESS,
      explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX}${env.MERCHANT_ADDRESS}`,
      nativeXlmSac,
      testnetUsdc: {
        code: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE,
        issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
        contractId: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC,
      },
    },
    sorobanEscrow: escrowContractId
      ? {
          configured: true,
          contractId: escrowContractId,
          tokenSacId: nativeXlmSac,
          treasury: env.MERCHANT_ADDRESS,
          explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${escrowContractId}`,
          methods: [
            'pay_for_tool',
            'deposit_budget',
            'withdraw_budget',
            'spend_budget',
            'get_budget',
            'get_receipt',
            'get_stats',
          ],
        }
      : {
          configured: false,
          contractId: null,
          tokenSacId: nativeXlmSac,
          treasury: env.MERCHANT_ADDRESS,
          explorerUrl: null,
        },
    endpoints: {
      mcp: '/mcp',
      catalog: '/api/catalog',
      receipts: '/api/receipts',
      sorobanStats: '/api/v1/soroban/stats',
      sorobanReceipt: '/api/v1/soroban/receipt/:challengeHash',
      sorobanBudget: '/api/v1/soroban/budget/:address',
      discoveryX402: '/.well-known/x402.json',
      discoveryMcp: '/.well-known/mcp.json',
    },
    gatewayStats: {
      totalSettledPayments: stats.totalSettled,
      totalSettledXlm: stroopsToXlm(stats.totalXlmStroops),
    },
    tools: TOOL_CATALOG,
  };
}

export async function executeToolById(
  toolId: string,
  args: unknown,
  ctx: ToolExecutionContext
): Promise<unknown> {
  switch (toolId) {
    case 'pricing-catalog':
      return buildPricingCatalogPayload(ctx.env, ctx.store);
    case 'network-pulse':
      return runNetworkPulse(
        ctx.horizon,
        ctx.soroban,
        ctx.env.CAIP2_NETWORK,
        ctx.env.STELLAR_NETWORK_PASSPHRASE
      );
    case 'soroban-x402-receipt':
      return runSorobanEscrowReceipt(args, ctx.soroban, ctx.env);
    case 'dex-route-optimizer':
      return runDexRouteOptimizer(args, ctx.horizon);
    case 'account-soroban-inspector':
      return runAccountOrSorobanInspector(args, ctx.horizon, ctx.soroban);
    case 'tx-receipt-auditor':
      return runTxReceiptAuditor(args, ctx.horizon, ctx.store, ctx.env.HORIZON_URL);
    default:
      throw new Error(`Unknown tool id: ${toolId}`);
  }
}
