import {
  Account,
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { Env } from '../types.js';
import type { SorobanClient, SorobanEventRecord } from './soroban.js';
import { STELLAR_TESTNET_DEFAULTS, stroopsToXlm } from '../config/catalog.js';
import deployedTestnet from '../../contracts/DEPLOYED_TESTNET.json';
import {
  decodeScValBase64Safe,
  hexToBytes,
  isValidSorobanContract,
  isValidStellarAccount,
  normalizeScValNative,
} from './xdr-inspector.js';

export interface EscrowOnChainConfig {
  admin: string;
  token: string;
  treasury: string;
  latestLedger: number;
}

export type EscrowConfigFetcher = (
  soroban: SorobanClient,
  env: Env,
  contractId: string
) => Promise<EscrowOnChainConfig>;

const ESCROW_CONFIG_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (Config is immutable after initialize)
const ESCROW_CONFIG_CACHE_MAX_ENTRIES = 64;
const DEPLOY_LEDGER_BUFFER = 5;

interface CachedEscrowConfig {
  config: EscrowOnChainConfig;
  expiresAtMs: number;
}

const escrowConfigCache = new Map<string, CachedEscrowConfig>();

export function clearEscrowConfigCache(): void {
  escrowConfigCache.clear();
}

export function resolveEscrowStartLedger(
  env?: Pick<Env, 'ORBIT402_ESCROW_START_LEDGER'>
): number {
  const rawEnv = env?.ORBIT402_ESCROW_START_LEDGER?.trim();
  if (rawEnv && /^\d+$/.test(rawEnv)) {
    const parsed = Number.parseInt(rawEnv, 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  const deployLedger =
    deployedTestnet.transactions?.deployContract?.ledger ??
    deployedTestnet.transactions?.initialize?.ledger;
  if (typeof deployLedger === 'number' && Number.isFinite(deployLedger) && deployLedger > 0) {
    return Math.max(1, Math.trunc(deployLedger) - DEPLOY_LEDGER_BUFFER);
  }
  return 1;
}

export interface EscrowStatsView {
  configured: boolean;
  contractId: string | null;
  network: string;
  tokenSacId: string;
  treasury: string;
  explorerUrl: string | null;
  latestLedger: number | null;
  stats: {
    totalCalls: number;
    totalVolumeStroops: string;
    totalVolumeXlm: string;
  } | null;
  recentEvents: DecodedSorobanEvent[];
  error?: string;
}

export interface EscrowReceiptView {
  configured: boolean;
  contractId: string | null;
  challengeHash: string;
  found: boolean;
  latestLedger: number | null;
  explorerUrl: string | null;
  receipt: {
    payer: string;
    toolId: string;
    amountStroops: string;
    amountXlm: string;
    ledger: number;
    timestamp: number;
    timestampIso: string | null;
  } | null;
  error?: string;
}

export interface EscrowBudgetView {
  configured: boolean;
  contractId: string | null;
  address: string;
  latestLedger: number | null;
  explorerUrl: string | null;
  budgetStroops: string;
  budgetXlm: string;
  error?: string;
}

export interface DecodedSorobanEvent {
  id: string;
  type: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string | null;
  topics: unknown[];
  value: unknown;
}

export function getEscrowContractId(env: Env): string | null {
  const id = env.SOROBAN_ESCROW_CONTRACT_ID?.trim();
  if (!id || !isValidSorobanContract(id)) {
    return null;
  }
  return id;
}

export function buildReadOnlyContractCallTxXdr(params: {
  contractId: string;
  sourceAccount: string;
  method: string;
  args?: xdr.ScVal[];
  networkPassphrase: string;
}): string {
  const contract = new Contract(params.contractId);
  const op = contract.call(params.method, ...(params.args ?? []));
  const tx = new TransactionBuilder(new Account(params.sourceAccount, '0'), {
    fee: '100',
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();
  return tx.toXDR();
}

function toBigIntSafe(v: unknown, fallback = 0n): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return BigInt(v.trim());
  return fallback;
}

function toNumberSafe(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
  return fallback;
}

function decodeJsonSafe(val: unknown): unknown {
  if (typeof val === 'bigint') return val.toString();
  if (Array.isArray(val)) return val.map(decodeJsonSafe);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = decodeJsonSafe(v);
    }
    return out;
  }
  return val;
}

function decodeEvents(events: SorobanEventRecord[]): DecodedSorobanEvent[] {
  return events.map((ev) => ({
    id: ev.id,
    type: ev.type,
    ledger: ev.ledger,
    ledgerClosedAt: ev.ledgerClosedAt,
    txHash: ev.txHash ?? null,
    topics: (ev.topic ?? []).map((t) => decodeJsonSafe(decodeScValBase64Safe(t))),
    value: ev.value ? decodeJsonSafe(decodeScValBase64Safe(ev.value)) : null,
  }));
}

async function simulateReadMethod(
  soroban: SorobanClient,
  env: Env,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = []
): Promise<{ value: unknown; latestLedger: number }> {
  const passphrase =
    env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE;
  const txXdr = buildReadOnlyContractCallTxXdr({
    contractId,
    sourceAccount: env.MERCHANT_ADDRESS,
    method,
    args,
    networkPassphrase: passphrase,
  });
  const sim = await soroban.simulateTransaction(txXdr);
  if (sim.error) {
    throw new Error(`Soroban simulation error (${method}): ${sim.error}`);
  }
  const retXdr = sim.results?.[0]?.xdr;
  if (!retXdr) {
    return { value: null, latestLedger: sim.latestLedger };
  }
  const decoded = normalizeScValNative(scValToNative(xdr.ScVal.fromXdr(retXdr, 'base64')));
  return { value: decoded, latestLedger: sim.latestLedger };
}

export async function queryEscrowConfig(
  soroban: SorobanClient,
  env: Env,
  contractId?: string,
  options?: { bypassCache?: boolean; ttlMs?: number; nowMs?: number }
): Promise<EscrowOnChainConfig> {
  const targetContractId = contractId?.trim() || getEscrowContractId(env);
  if (!targetContractId || !isValidSorobanContract(targetContractId)) {
    throw new Error('SOROBAN_ESCROW_CONTRACT_ID is not configured or invalid');
  }

  const rpcUrl = (env.SOROBAN_RPC_URL || STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL).replace(
    /\/+$/,
    ''
  );
  const cacheKey = `${rpcUrl}::${targetContractId}`;
  const nowMs = options?.nowMs ?? Date.now();

  if (!options?.bypassCache) {
    const cached = escrowConfigCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.config;
    }
  }

  const simResult = await simulateReadMethod(soroban, env, targetContractId, 'get_config');
  const raw = simResult.value as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') {
    throw new Error(
      `orbit402_escrow::get_config returned empty result for contract ${targetContractId}`
    );
  }

  const admin = typeof raw.admin === 'string' ? raw.admin.trim() : '';
  const token = typeof raw.token === 'string' ? raw.token.trim() : '';
  const treasury = typeof raw.treasury === 'string' ? raw.treasury.trim() : '';

  const isValidAddr = (a: string) => isValidStellarAccount(a) || isValidSorobanContract(a);
  if (!isValidAddr(admin) || !isValidAddr(token) || !isValidAddr(treasury)) {
    throw new Error(
      `orbit402_escrow::get_config returned malformed address fields for contract ${targetContractId}`
    );
  }

  const config: EscrowOnChainConfig = {
    admin,
    token,
    treasury,
    latestLedger: simResult.latestLedger,
  };

  if (escrowConfigCache.size >= ESCROW_CONFIG_CACHE_MAX_ENTRIES) {
    const oldestKey = escrowConfigCache.keys().next().value;
    if (oldestKey !== undefined) {
      escrowConfigCache.delete(oldestKey);
    }
  }
  const ttlMs = options?.ttlMs ?? ESCROW_CONFIG_CACHE_TTL_MS;
  escrowConfigCache.set(cacheKey, {
    config,
    expiresAtMs: nowMs + ttlMs,
  });

  return config;
}

export async function queryEscrowEvents(
  soroban: SorobanClient,
  contractId: string,
  limit = 5,
  env?: Pick<Env, 'ORBIT402_ESCROW_START_LEDGER'>
): Promise<{ events: DecodedSorobanEvent[]; latestLedger: number }> {
  const health = await soroban.getHealth();
  const recentStart = Math.max(health.oldestLedger + 1, health.latestLedger - 5000);
  let evResp = await soroban.getContractEvents(contractId, recentStart, limit);
  if (evResp.events.length === 0 && health.oldestLedger + 1 < recentStart) {
    // Fallback to configured or deployed contract start ledger if recent 5000 ledgers had no invocations
    const configuredStart = resolveEscrowStartLedger(env);
    const deployFallback = Math.max(health.oldestLedger + 1, configuredStart);
    if (deployFallback < recentStart) {
      evResp = await soroban.getContractEvents(contractId, deployFallback, limit);
    }
  }
  return {
    events: decodeEvents(evResp.events),
    latestLedger: evResp.latestLedger,
  };
}

export async function queryEscrowStats(
  soroban: SorobanClient,
  env: Env,
  eventLimit = 5
): Promise<EscrowStatsView> {
  const contractId = getEscrowContractId(env);
  const network = env.CAIP2_NETWORK || STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK;
  const tokenSacId = env.NATIVE_XLM_SAC_ID || STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC;

  if (!contractId) {
    return {
      configured: false,
      contractId: null,
      network,
      tokenSacId,
      treasury: env.MERCHANT_ADDRESS,
      explorerUrl: null,
      latestLedger: null,
      stats: null,
      recentEvents: [],
      error: 'SOROBAN_ESCROW_CONTRACT_ID is not configured on this gateway instance',
    };
  }

  const explorerUrl = `${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${contractId}`;

  const [simResult, eventsResult] = await Promise.all([
    simulateReadMethod(soroban, env, contractId, 'get_stats'),
    queryEscrowEvents(soroban, contractId, eventLimit, env).catch(() => ({
      events: [] as DecodedSorobanEvent[],
      latestLedger: 0,
    })),
  ]);

  const raw = (simResult.value ?? {}) as Record<string, unknown>;
  const totalCalls = toNumberSafe(raw.total_calls ?? raw.totalCalls ?? 0);
  const totalVolume = toBigIntSafe(raw.total_volume ?? raw.totalVolume ?? 0n);

  return {
    configured: true,
    contractId,
    network,
    tokenSacId,
    treasury: env.MERCHANT_ADDRESS,
    explorerUrl,
    latestLedger: simResult.latestLedger,
    stats: {
      totalCalls,
      totalVolumeStroops: totalVolume.toString(),
      totalVolumeXlm: stroopsToXlm(totalVolume),
    },
    recentEvents: eventsResult.events,
  };
}

export async function queryEscrowReceipt(
  soroban: SorobanClient,
  env: Env,
  challengeHashHex: string
): Promise<EscrowReceiptView> {
  const cleanHash = challengeHashHex.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHash)) {
    throw new Error('challengeHash must be a 64-character hex string (32 bytes)');
  }

  const contractId = getEscrowContractId(env);
  if (!contractId) {
    return {
      configured: false,
      contractId: null,
      challengeHash: cleanHash,
      found: false,
      latestLedger: null,
      explorerUrl: null,
      receipt: null,
      error: 'SOROBAN_ESCROW_CONTRACT_ID is not configured on this gateway instance',
    };
  }

  const hashBytes = hexToBytes(cleanHash);
  const argScVal = nativeToScVal(hashBytes, { type: 'bytes' });
  const simResult = await simulateReadMethod(soroban, env, contractId, 'get_receipt', [
    argScVal,
  ]);
  const explorerUrl = `${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${contractId}`;

  if (simResult.value === null || simResult.value === undefined) {
    return {
      configured: true,
      contractId,
      challengeHash: cleanHash,
      found: false,
      latestLedger: simResult.latestLedger,
      explorerUrl,
      receipt: null,
    };
  }

  const raw = simResult.value as Record<string, unknown>;
  const amount = toBigIntSafe(raw.amount ?? 0n);
  const ledger = toNumberSafe(raw.ledger ?? 0);
  const timestamp = toNumberSafe(raw.timestamp ?? 0);

  return {
    configured: true,
    contractId,
    challengeHash: cleanHash,
    found: true,
    latestLedger: simResult.latestLedger,
    explorerUrl,
    receipt: {
      payer: String(raw.payer ?? ''),
      toolId: String(raw.tool_id ?? raw.toolId ?? ''),
      amountStroops: amount.toString(),
      amountXlm: stroopsToXlm(amount),
      ledger,
      timestamp,
      timestampIso: timestamp > 0 ? new Date(timestamp * 1000).toISOString() : null,
    },
  };
}

export async function queryEscrowBudget(
  soroban: SorobanClient,
  env: Env,
  address: string
): Promise<EscrowBudgetView> {
  const cleanAddress = address.trim();
  if (!isValidStellarAccount(cleanAddress) && !isValidSorobanContract(cleanAddress)) {
    throw new Error('Provide a valid Stellar G... account or C... contract address');
  }

  const contractId = getEscrowContractId(env);
  if (!contractId) {
    return {
      configured: false,
      contractId: null,
      address: cleanAddress,
      latestLedger: null,
      explorerUrl: null,
      budgetStroops: '0',
      budgetXlm: '0',
      error: 'SOROBAN_ESCROW_CONTRACT_ID is not configured on this gateway instance',
    };
  }

  const addrScVal = Address.fromString(cleanAddress).toScVal();
  const simResult = await simulateReadMethod(soroban, env, contractId, 'get_budget', [
    addrScVal,
  ]);
  const balance = toBigIntSafe(simResult.value ?? 0n);

  return {
    configured: true,
    contractId,
    address: cleanAddress,
    latestLedger: simResult.latestLedger,
    explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${contractId}`,
    budgetStroops: balance.toString(),
    budgetXlm: stroopsToXlm(balance),
  };
}
