import type { Env, ReplayStore } from '../types.js';
import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  TOOL_CATALOG,
  stroopsToXlm,
} from '../config/catalog.js';
import { runNetworkPulse } from './network-pulse.js';
import { runDexRouteOptimizer } from './dex-route.js';
import { runAccountOrSorobanInspector } from './account-soroban.js';
import { runTxReceiptAuditor } from './tx-auditor.js';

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
      settlementModes: ['tx-envelope', 'tx-hash'],
    },
    merchant: {
      address: env.MERCHANT_ADDRESS,
      explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX}${env.MERCHANT_ADDRESS}`,
      testnetUsdc: {
        code: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE,
        issuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
        contractId: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC,
      },
    },
    endpoints: {
      mcp: '/mcp',
      catalog: '/api/catalog',
      receipts: '/api/receipts',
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
