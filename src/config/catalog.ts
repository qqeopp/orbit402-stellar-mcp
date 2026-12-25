import type { ToolAssetPriceOption, ToolCatalogEntry } from '../types.js';

export const STELLAR_TESTNET_DEFAULTS = {
  CAIP2_NETWORK: 'stellar:testnet',
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  HORIZON_URL: 'https://horizon-testnet.stellar.org',
  SOROBAN_RPC_URL: 'https://soroban-testnet.stellar.org',
  FRIENDBOT_URL: 'https://friendbot.stellar.org',
  NATIVE_XLM_SAC: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  SOROBAN_ESCROW_CONTRACT_ID: 'CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE',
  SAMPLE_ESCROW_CHALLENGE_HASH:
    'fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265',
  SAMPLE_ESCROW_AGENT_ADDRESS: 'GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3',
  TESTNET_USDC_CODE: 'USDC',
  TESTNET_USDC_ISSUER: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  TESTNET_USDC_SAC: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  EXPLORER_TX_PREFIX: 'https://stellar.expert/explorer/testnet/tx/',
  EXPLORER_ACCOUNT_PREFIX: 'https://stellar.expert/explorer/testnet/account/',
  EXPLORER_CONTRACT_PREFIX: 'https://stellar.expert/explorer/testnet/contract/',
} as const;

export const TESTNET_USDC_ASSET_SPEC = `${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE}:${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER}`;

export const STROOPS_PER_XLM = 10_000_000n;

export function xlmToStroops(xlm: string): bigint {
  const trimmed = xlm.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(`Invalid Stellar 7-decimal amount: ${xlm}`);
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

export function toolIdToSorobanSymbol(toolId: string): string {
  return toolId
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 32);
}

function buildMultiAssetPricing(
  xlmDecimal: string,
  usdcDecimal: string
): ToolAssetPriceOption[] {
  return [
    {
      asset: 'XLM',
      assetCode: 'XLM',
      assetIssuer: null,
      sacContractId: STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC,
      amountDecimal: xlmDecimal,
      amountStroops: xlmToStroops(xlmDecimal).toString(),
      decimals: 7,
    },
    {
      asset: TESTNET_USDC_ASSET_SPEC,
      assetCode: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE,
      assetIssuer: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER,
      sacContractId: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC,
      amountDecimal: usdcDecimal,
      amountStroops: xlmToStroops(usdcDecimal).toString(),
      decimals: 7,
    },
  ];
}

export const TOOL_CATALOG: ToolCatalogEntry[] = [
  {
    id: 'pricing-catalog',
    mcpName: 'orbit_pricing_catalog',
    title: 'Orbit402 Pricing & Discovery Catalog',
    description:
      'Returns the live multi-asset x402 pricing catalog (XLM & Testnet USDC SAC), Stellar Testnet merchant treasury, live Soroban escrow contract metadata, and settlement modes (free).',
    tier: 'free',
    restMethod: 'GET',
    restPath: '/api/catalog',
    priceXlm: '0',
    priceStroops: '0',
    assetCode: 'XLM',
    assetIssuer: null,
    acceptedAssets: [],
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
    acceptedAssets: [],
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    exampleInput: {},
  },
  {
    id: 'soroban-x402-receipt',
    mcpName: 'stellar_soroban_x402_receipt',
    title: 'Soroban orbit402_escrow On-Chain Receipt & Budget Reader',
    description:
      'Reads live on-chain Soroban persistent storage & contract events directly from soroban-testnet.stellar.org for the Orbit402 escrow contract: global stats (total_calls, total_volume), optional challenge_hash receipt lookup, and optional AI agent escrow budget balance (free).',
    tier: 'free',
    restMethod: 'GET',
    restPath: '/api/v1/soroban/stats',
    priceXlm: '0',
    priceStroops: '0',
    assetCode: 'XLM',
    assetIssuer: null,
    acceptedAssets: [],
    inputSchema: {
      type: 'object',
      properties: {
        challengeHash: {
          type: 'string',
          description:
            'Optional 64-char hex BytesN<32> challenge hash to look up via orbit402_escrow::get_receipt',
        },
        agentAddress: {
          type: 'string',
          description:
            'Optional Stellar G... address to query pre-funded agent escrow balance via orbit402_escrow::get_budget',
        },
        eventLimit: {
          type: 'number',
          description: 'Optional max recent Soroban contract events to fetch (1-10, default 5)',
        },
      },
    },
    exampleInput: {
      challengeHash:
        'fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265',
      agentAddress: 'GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3',
      eventLimit: 5,
    },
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
    acceptedAssets: buildMultiAssetPricing('0.05', '0.01'),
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
      destinationAsset: TESTNET_USDC_ASSET_SPEC,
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
    acceptedAssets: buildMultiAssetPricing('0.03', '0.006'),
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
      target: STELLAR_TESTNET_DEFAULTS.SOROBAN_ESCROW_CONTRACT_ID,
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
    acceptedAssets: buildMultiAssetPricing('0.02', '0.004'),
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
      txHash: '69739db153a05b0e4f7a429a958ddb5a85af078198f744554a7011ff406a75e7',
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

export function resolveToolAssetOption(
  tool: ToolCatalogEntry,
  assetSpec?: string
): ToolAssetPriceOption | undefined {
  const defaultSpec = tool.assetIssuer
    ? `${tool.assetCode}:${tool.assetIssuer}`
    : tool.assetCode;
  const target = (assetSpec ?? defaultSpec).trim();
  const normalized = target.toUpperCase() === 'NATIVE' ? 'XLM' : target;
  return tool.acceptedAssets.find(
    (opt) =>
      opt.asset === normalized ||
      (normalized.toUpperCase() === 'XLM' && opt.asset === 'XLM') ||
      (normalized.toUpperCase() === 'USDC' && opt.assetCode === 'USDC')
  );
}
