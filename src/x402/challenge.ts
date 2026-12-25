import type {
  Env,
  ToolCatalogEntry,
  X402ChallengeEnvelope,
  X402PaymentPayload,
  X402PaymentRequirements,
  X402SettlementMode,
} from '../types.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  toolIdToSorobanSymbol,
} from '../config/catalog.js';
import { getEscrowContractId } from '../stellar/escrow.js';

const DEV_FALLBACK_SECRET = 'orbit402-local-dev-ephemeral-hmac-secret-do-not-use-in-prod';

function getChallengeSecret(env: Env): string {
  return env.CHALLENGE_SECRET && env.CHALLENGE_SECRET.length >= 16
    ? env.CHALLENGE_SECRET
    : DEV_FALLBACK_SECRET;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Deterministic 32-byte (64-char hex) Soroban challenge hash derived from
 * the Stellar x402 text memo ("o402:<challengeId>").
 */
export async function deriveChallengeHash(memo: string): Promise<string> {
  return sha256Hex(memo);
}

export function encodeBase64Json(obj: unknown): string {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

export function decodeBase64Json<T = unknown>(encoded: string): T {
  const trimmed = encoded.trim();
  // Also accept raw JSON directly for developer ergonomics
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as T;
  }
  const binary = atob(trimmed);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as T;
}

function canonicalQuoteMessage(fields: {
  challengeId: string;
  resource: string;
  amount: string;
  asset: string;
  payTo: string;
  network: string;
  memo: string;
  expiresAt: string;
}): string {
  return [
    'orbit402:v2',
    fields.challengeId,
    fields.resource,
    fields.amount,
    fields.asset,
    fields.payTo,
    fields.network,
    fields.memo,
    fields.expiresAt,
  ].join('|');
}

export async function signQuote(
  secret: string,
  fields: {
    challengeId: string;
    resource: string;
    amount: string;
    asset: string;
    payTo: string;
    network: string;
    memo: string;
    expiresAt: string;
  }
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const msg = canonicalQuoteMessage(fields);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return bytesToHex(new Uint8Array(sigBuf));
}

export async function verifyQuoteSignature(
  secret: string,
  fields: {
    challengeId: string;
    resource: string;
    amount: string;
    asset: string;
    payTo: string;
    network: string;
    memo: string;
    expiresAt: string;
  },
  providedHex: string
): Promise<boolean> {
  const providedBytes = hexToBytes(providedHex);
  if (!providedBytes) return false;
  const expectedHex = await signQuote(secret, fields);
  const expectedBytes = hexToBytes(expectedHex);
  if (!expectedBytes) return false;
  return constantTimeEqual(expectedBytes, providedBytes);
}

export function generateChallengeId(): string {
  const buf = new Uint8Array(8);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function createPaymentChallenge(
  env: Env,
  tool: ToolCatalogEntry,
  resourcePath: string,
  nowMs: number = Date.now()
): Promise<X402ChallengeEnvelope> {
  const ttlSec = Math.max(30, Number(env.CHALLENGE_TTL_SECONDS ?? '300') || 300);
  const challengeId = generateChallengeId();
  // Stellar Memo.text max length is 28 bytes: "o402:<16 hex>" = 21 bytes
  const memo = `o402:${challengeId}`;
  const challengeHash = await deriveChallengeHash(memo);
  const expiresAt = new Date(nowMs + ttlSec * 1000).toISOString();
  const network = env.CAIP2_NETWORK || STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK;
  const networkPassphrase =
    env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE;
  const payTo = env.MERCHANT_ADDRESS;
  const escrowContractId = getEscrowContractId(env);
  const nativeSacId = env.NATIVE_XLM_SAC_ID || STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC;
  const toolSymbol = toolIdToSorobanSymbol(tool.id);

  const assetOptions =
    tool.acceptedAssets.length > 0
      ? tool.acceptedAssets
      : [
          {
            asset: tool.assetIssuer ? `${tool.assetCode}:${tool.assetIssuer}` : tool.assetCode,
            assetCode: tool.assetCode,
            assetIssuer: tool.assetIssuer,
            sacContractId: nativeSacId,
            amountDecimal: tool.priceXlm,
            amountStroops: tool.priceStroops,
            decimals: 7 as const,
          },
        ];

  const accepts: X402PaymentRequirements[] = [];
  for (const opt of assetOptions) {
    const signature = await signQuote(getChallengeSecret(env), {
      challengeId,
      resource: resourcePath,
      amount: opt.amountStroops,
      asset: opt.asset,
      payTo,
      network,
      memo,
      expiresAt,
    });

    const isNativeXlm = opt.asset === 'XLM';
    const settlementModes: X402SettlementMode[] =
      isNativeXlm && escrowContractId
        ? ['tx-envelope', 'tx-hash', 'soroban-escrow']
        : ['tx-envelope', 'tx-hash'];

    const req: X402PaymentRequirements = {
      x402Version: 2,
      scheme: 'exact-stellar',
      network,
      networkPassphrase,
      asset: opt.asset,
      assetCode: opt.assetCode,
      sacContractId: opt.sacContractId,
      amount: opt.amountStroops,
      amountXlm: opt.amountDecimal,
      amountDecimal: opt.amountDecimal,
      payTo,
      resource: resourcePath,
      description: `${tool.title} (${opt.amountDecimal} ${opt.assetCode} on Stellar Testnet)`,
      challengeId,
      challengeHash,
      memo,
      expiresAt,
      signature,
      settlementModes,
      ...(isNativeXlm && escrowContractId
        ? {
            sorobanEscrow: {
              contractId: escrowContractId,
              methods: ['pay_for_tool', 'spend_budget'],
              tokenSacId: nativeSacId,
              toolSymbol,
              challengeHash,
              explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${escrowContractId}`,
            },
          }
        : {}),
    };
    accepts.push(req);
  }

  const priceSummary = assetOptions
    .map((o) => `${o.amountDecimal} ${o.assetCode}`)
    .join(' or ');

  return {
    x402Version: 2,
    error: `Payment required: ${priceSummary} on ${network}`,
    accepts,
  };
}

export function parsePaymentHeader(rawHeader: string): X402PaymentPayload {
  const decoded = decodeBase64Json<Record<string, unknown>>(rawHeader);
  if (!decoded || typeof decoded !== 'object') {
    throw new Error('Payment payload must be a JSON object');
  }
  const mode = decoded.mode;
  if (mode !== 'tx-envelope' && mode !== 'tx-hash' && mode !== 'soroban-escrow') {
    throw new Error(
      'Payment payload mode must be "tx-envelope", "tx-hash", or "soroban-escrow"'
    );
  }
  const requiredStrings = [
    'challengeId',
    'challengeSignature',
    'expiresAt',
    'resource',
    'amount',
    'payTo',
    'memo',
  ] as const;
  for (const key of requiredStrings) {
    if (typeof decoded[key] !== 'string' || decoded[key].trim() === '') {
      throw new Error(`Payment payload missing required string field "${key}"`);
    }
  }
  if (mode === 'tx-envelope' && (typeof decoded.txXdr !== 'string' || !decoded.txXdr.trim())) {
    throw new Error('tx-envelope mode requires non-empty "txXdr"');
  }
  if (
    (mode === 'tx-hash' || mode === 'soroban-escrow') &&
    (typeof decoded.txHash !== 'string' || !/^[0-9a-f]{64}$/i.test(decoded.txHash.trim()))
  ) {
    throw new Error(`${mode} mode requires a 64-char hex "txHash"`);
  }

  return {
    x402Version: typeof decoded.x402Version === 'number' ? decoded.x402Version : 2,
    scheme: typeof decoded.scheme === 'string' ? decoded.scheme : 'exact-stellar',
    network:
      typeof decoded.network === 'string'
        ? decoded.network
        : STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
    asset: typeof decoded.asset === 'string' && decoded.asset.trim() ? decoded.asset.trim() : undefined,
    challengeId: decoded.challengeId as string,
    challengeHash:
      typeof decoded.challengeHash === 'string' && decoded.challengeHash.trim()
        ? decoded.challengeHash.trim().toLowerCase()
        : undefined,
    challengeSignature: decoded.challengeSignature as string,
    expiresAt: decoded.expiresAt as string,
    resource: decoded.resource as string,
    amount: decoded.amount as string,
    payTo: decoded.payTo as string,
    memo: decoded.memo as string,
    mode,
    txXdr: typeof decoded.txXdr === 'string' ? decoded.txXdr.trim() : undefined,
    txHash: typeof decoded.txHash === 'string' ? decoded.txHash.trim().toLowerCase() : undefined,
  };
}

export function getEffectiveChallengeSecret(env: Env): string {
  return getChallengeSecret(env);
}
