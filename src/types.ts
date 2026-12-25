export interface Env {
  ORBIT402_KV?: KVNamespace;
  MERCHANT_ADDRESS: string;
  HORIZON_URL: string;
  SOROBAN_RPC_URL: string;
  FRIENDBOT_URL: string;
  STELLAR_NETWORK_PASSPHRASE: string;
  CAIP2_NETWORK: string;
  CHALLENGE_SECRET: string;
  CHALLENGE_TTL_SECONDS?: string;
  SERVICE_NAME?: string;
  PUBLIC_BASE_URL?: string;
  SOROBAN_ESCROW_CONTRACT_ID?: string;
  NATIVE_XLM_SAC_ID?: string;
  ORBIT402_ESCROW_START_LEDGER?: string;
}

export type ToolPricingTier = 'free' | 'paid';

export type X402SettlementMode = 'tx-envelope' | 'tx-hash' | 'soroban-escrow';

export interface ToolAssetPriceOption {
  asset: string; // 'XLM' or 'CODE:ISSUER'
  assetCode: string;
  assetIssuer: string | null;
  sacContractId: string; // Soroban Asset Contract ID (C...)
  amountDecimal: string; // e.g. '0.05' or '0.01'
  amountStroops: string; // integer 7-decimal units (1 unit = 10_000_000 stroops)
  decimals: 7;
}

export interface ToolCatalogEntry {
  id: string;
  mcpName: string;
  title: string;
  description: string;
  tier: ToolPricingTier;
  restMethod: 'GET' | 'POST';
  restPath: string;
  priceXlm: string;
  priceStroops: string;
  assetCode: string;
  assetIssuer: string | null;
  acceptedAssets: ToolAssetPriceOption[];
  inputSchema: Record<string, unknown>;
  exampleInput: Record<string, unknown>;
}

export interface X402SorobanEscrowHint {
  contractId: string;
  methods: Array<'pay_for_tool' | 'spend_budget'>;
  tokenSacId: string;
  toolSymbol: string;
  challengeHash: string; // 64-char hex BytesN<32> = SHA-256(memo)
  explorerUrl: string;
}

export interface X402PaymentRequirements {
  x402Version: 2;
  scheme: 'exact-stellar';
  network: string; // CAIP-2: stellar:testnet
  networkPassphrase: string;
  asset: string; // 'XLM' or 'CODE:ISSUER'
  assetCode: string; // 'XLM' or 'USDC'
  sacContractId?: string; // Soroban Asset Contract ID (C...)
  amount: string; // 7-decimal stroops/units
  amountXlm: string; // decimal amount string (kept as amountXlm for v2 client compatibility)
  amountDecimal: string; // decimal amount in the quoted asset
  payTo: string;
  resource: string;
  description: string;
  challengeId: string;
  challengeHash: string; // 64-char hex SHA-256(memo) for Soroban BytesN<32>
  memo: string; // bound on-chain Stellar text memo (<= 28 bytes)
  expiresAt: string; // ISO-8601
  signature: string; // HMAC-SHA256 hex signature over canonical quote
  settlementModes: X402SettlementMode[];
  sorobanEscrow?: X402SorobanEscrowHint;
}

export interface X402ChallengeEnvelope {
  x402Version: 2;
  error: string;
  accepts: X402PaymentRequirements[];
}

export interface X402PaymentPayload {
  x402Version?: number;
  scheme?: string;
  network?: string;
  asset?: string; // 'XLM' or 'CODE:ISSUER' (defaults to tool's primary XLM asset)
  challengeId: string;
  challengeHash?: string; // optional 64-char hex SHA-256(memo)
  challengeSignature: string;
  expiresAt: string;
  resource: string;
  amount: string;
  payTo: string;
  memo: string;
  mode: X402SettlementMode;
  txXdr?: string;
  txHash?: string;
}

export interface X402SettlementReceipt {
  settled: true;
  network: string;
  mode: X402SettlementMode;
  settlementChannel?: 'classic-horizon' | 'soroban-escrow';
  txHash: string;
  ledger: number;
  createdAt: string;
  payer: string;
  payTo: string;
  asset: string;
  assetCode?: string;
  amountStroops: string;
  amountXlm: string;
  amountDecimal?: string;
  memo: string;
  challengeHash?: string;
  contractId?: string;
  contractMethod?: 'pay_for_tool' | 'spend_budget';
  resource: string;
  toolId: string;
  challengeId: string;
  horizonUrl: string;
  explorerUrl: string;
  verifiedAt: string;
}

export interface X402VerificationError {
  code:
    | 'MISSING_PAYMENT'
    | 'MALFORMED_PAYMENT'
    | 'INVALID_CHALLENGE_SIGNATURE'
    | 'CHALLENGE_EXPIRED'
    | 'RESOURCE_MISMATCH'
    | 'REPLAY_DETECTED'
    | 'INVALID_XDR'
    | 'UNDERPAYMENT'
    | 'WRONG_DESTINATION'
    | 'WRONG_ASSET'
    | 'MEMO_MISMATCH'
    | 'TX_NOT_FOUND'
    | 'TX_FAILED'
    | 'TX_SUBMIT_FAILED'
    | 'TX_TOO_OLD'
    | 'CONTRACT_MISMATCH'
    | 'TOOL_ID_MISMATCH'
    | 'TREASURY_MISMATCH'
    | 'ESCROW_CONFIG_ERROR'
    | 'CHALLENGE_HASH_MISMATCH'
    | 'SOROBAN_NOT_CONFIGURED';
  status: 400 | 402 | 409 | 502;
  message: string;
  details?: Record<string, unknown>;
}

export type VerificationOutcome =
  | { ok: true; receipt: X402SettlementReceipt }
  | { ok: false; error: X402VerificationError };

export interface ReplayStore {
  getSpent(txHash: string): Promise<X402SettlementReceipt | null>;
  markSpent(txHash: string, receipt: X402SettlementReceipt): Promise<boolean>;
  listRecentReceipts(limit?: number): Promise<X402SettlementReceipt[]>;
  getStats(): Promise<{ totalSettled: number; totalXlmStroops: string }>;
}

export interface McpJsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}
