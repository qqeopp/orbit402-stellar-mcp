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
}

export type ToolPricingTier = 'free' | 'paid';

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
  inputSchema: Record<string, unknown>;
  exampleInput: Record<string, unknown>;
}

export interface X402PaymentRequirements {
  x402Version: 2;
  scheme: 'exact-stellar';
  network: string; // CAIP-2: stellar:testnet
  networkPassphrase: string;
  asset: string; // 'XLM' or 'CODE:ISSUER'
  amount: string; // stroops (1 XLM = 10_000_000 stroops)
  amountXlm: string;
  payTo: string;
  resource: string;
  description: string;
  challengeId: string;
  memo: string; // bound on-chain Stellar text memo (<= 28 bytes)
  expiresAt: string; // ISO-8601
  signature: string; // HMAC-SHA256 hex signature over canonical quote
  settlementModes: Array<'tx-envelope' | 'tx-hash'>;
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
  challengeId: string;
  challengeSignature: string;
  expiresAt: string;
  resource: string;
  amount: string;
  payTo: string;
  memo: string;
  mode: 'tx-envelope' | 'tx-hash';
  txXdr?: string;
  txHash?: string;
}

export interface X402SettlementReceipt {
  settled: true;
  network: string;
  mode: 'tx-envelope' | 'tx-hash';
  txHash: string;
  ledger: number;
  createdAt: string;
  payer: string;
  payTo: string;
  asset: string;
  amountStroops: string;
  amountXlm: string;
  memo: string;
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
    | 'TX_TOO_OLD';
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
