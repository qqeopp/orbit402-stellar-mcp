import type { ToolCatalogEntry } from '../types.js';

export const STELLAR_TESTNET_DEFAULTS = {
  CAIP2_NETWORK: 'stellar:testnet',
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  HORIZON_URL: 'https://horizon-testnet.stellar.org',
  SOROBAN_RPC_URL: 'https://soroban-testnet.stellar.org',
  FRIENDBOT_URL: 'https://friendbot.stellar.org',
  TESTNET_USDC_CODE: 'USDC',
  TESTNET_USDC_ISSUER: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  TESTNET_USDC_SAC: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  EXPLORER_TX_PREFIX: 'https://stellar.expert/explorer/testnet/tx/',
  EXPLORER_ACCOUNT_PREFIX: 'https://stellar.expert/explorer/testnet/account/',
  EXPLORER_CONTRACT_PREFIX: 'https://stellar.expert/explorer/testnet/contract/',
} as const;

export const STROOPS_PER_XLM = 10_000_000n;

export function xlmToStroops(xlm: string): bigint {
  const trimmed = xlm.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(`Invalid XLM amount: ${xlm}`);
  }
  const [whole, frac = ''] = trimmed.split('.');
  const paddedFrac = frac.padEnd(7, '0');
  return BigInt(whole ?? '0') * STROOPS_PER_XLM + BigInt(paddedFrac);
}

export function stroopsToXlm(stroops: bigint | string): string {
  const val = typeof stroops === 'bigint' ? stroops : BigInt(stroops);
  const sign = val < 0n ? '-' : '';
  const abs = val < 0n ? -val : val;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return frac.length > 0 ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

export const TOOL_CATALOG: ToolCatalogEntry[] = [
  {
    id: 'pricing-catalog',
    mcpName: 'orbit_pricing_catalog',
    title: 'Orbit402 Pricing & Discovery Catalog',
    description:
      'Returns the live x402 pricing catalog, Stellar Testnet merchant treasury address, CAIP-2 network parameters, and settlement modes (free).',
    tier: 'free',
    restMethod: 'GET',
    restPath: '/api/catalog',
    priceXlm: '0',
    priceStroops: '0',
    assetCode: 'XLM',
    assetIssuer: null,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    exampleInput: {},
  },
  {
    id: 'network-pulse',
    mcpName: 'orbit_network_pulse',
    title: 'Stellar Testnet Horizon & Soroban Pulse',
    description:
      'Fetches live permissionless telemetry from Stellar Horizon Testnet and Soroban Testnet RPC: latest ledger, protocol version, base fee, and ledger retention window (free).',
    tier: 'free',
    restMethod: 'GET',
    restPath: '/api/v1/network/pulse',
    priceXlm: '0',
    priceStroops: '0',
    assetCode: 'XLM',
    assetIssuer: null,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    exampleInput: {},
  },
  {
    id: 'dex-route-optimizer',
    mcpName: 'stellar_dex_route_optimizer',
    title: 'Stellar DEX Orderbook & Path-Payment Route Optimizer',
    description:
      'Queries live Stellar Horizon Testnet orderbooks and strict-send path-payment routes, computing top-of-book spread, depth, slippage, and optimal multi-hop execution path.',
    tier: 'paid',
    restMethod: 'POST',
    restPath: '/api/v1/dex/route',
    priceXlm: '0.05',
    priceStroops: '500000',
    assetCode: 'XLM',
    assetIssuer: null,
    inputSchema: {
      type: 'object',
      properties: {
        sourceAsset: {
          type: 'string',
          description: 'Source asset: "XLM" or "CODE:ISSUER" (default: "XLM")',
        },
        destinationAsset: {
          type: 'string',
          description:
            'Destination asset: "XLM" or "CODE:ISSUER" (default: Testnet USDC)',
        },
        amount: {
          type: 'string',
          description: 'Source amount to route (default: "25")',
        },
      },
    },
    exampleInput: {
      sourceAsset: 'XLM',
      destinationAsset: `${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE}:${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER}`,
      amount: '25',
    },
  },
  {
    id: 'account-soroban-inspector',
    mcpName: 'stellar_account_soroban_inspector',
    title: 'Stellar Account & Soroban Contract Inspector',
    description:
      'Inspects any Stellar G... account (balances, reserve headroom, trustlines, signers, recent transactions) or Soroban C... contract (instance ledger entry, WASM code hash, live events).',
    tier: 'paid',
    restMethod: 'POST',
    restPath: '/api/v1/inspect',
    priceXlm: '0.03',
    priceStroops: '300000',
    assetCode: 'XLM',
    assetIssuer: null,
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        target: {
          type: 'string',
          description:
            'Stellar account public key (G...) or Soroban contract ID (C...)',
        },
        recentTxLimit: {
          type: 'number',
          description: 'Max recent transactions/events to fetch (1-10, default 5)',
        },
      },
    },
    exampleInput: {
      target: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC,
      recentTxLimit: 5,
    },
  },
  {
    id: 'tx-receipt-auditor',
    mcpName: 'stellar_tx_receipt_auditor',
    title: 'Stellar Transaction & x402 Receipt Auditor',
    description:
      'Cryptographically audits a Stellar Testnet transaction hash via Horizon (operations, effects, memo binding, fee charged, settlement finality) and checks Orbit402 gateway settlement records.',
    tier: 'paid',
    restMethod: 'POST',
    restPath: '/api/v1/verify-tx',
    priceXlm: '0.02',
    priceStroops: '200000',
    assetCode: 'XLM',
    assetIssuer: null,
    inputSchema: {
      type: 'object',
      required: ['txHash'],
      properties: {
        txHash: {
          type: 'string',
          description: '64-character hex Stellar Testnet transaction hash',
        },
      },
    },
    exampleInput: {
      txHash: '0000000000000000000000000000000000000000000000000000000000000000',
    },
  },
];

export function findToolById(id: string): ToolCatalogEntry | undefined {
  return TOOL_CATALOG.find((t) => t.id === id);
}

export function findToolByMcpName(name: string): ToolCatalogEntry | undefined {
  return TOOL_CATALOG.find((t) => t.mcpName === name);
}

export function findToolByRestPath(path: string): ToolCatalogEntry | undefined {
  return TOOL_CATALOG.find((t) => t.restPath === path);
}
