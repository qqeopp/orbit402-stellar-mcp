import type {
  Env,
  ReplayStore,
  ToolCatalogEntry,
  VerificationOutcome,
  X402PaymentPayload,
  X402SettlementReceipt,
} from '../types.js';
import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import {
  inspectSorobanContractEnvelope,
  inspectStellarPaymentEnvelope,
  type ParsedSorobanInvocation,
} from '../stellar/xdr-inspector.js';
import {
  getEscrowContractId,
  queryEscrowConfig,
  type EscrowConfigFetcher,
  type EscrowOnChainConfig,
} from '../stellar/escrow.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  resolveToolAssetOption,
  stroopsToXlm,
  toolIdToSorobanSymbol,
  xlmToStroops,
} from '../config/catalog.js';
import {
  deriveChallengeHash,
  getEffectiveChallengeSecret,
  verifyQuoteSignature,
} from './challenge.js';

const MAX_TX_AGE_MS = 15 * 60 * 1000; // 15 minutes

export interface VerifyPaymentInput {
  env: Env;
  tool: ToolCatalogEntry;
  expectedResource: string;
  payload: X402PaymentPayload;
  horizon: HorizonClient;
  soroban?: SorobanClient;
  store: ReplayStore;
  nowMs?: number;
  fetchEscrowConfig?: EscrowConfigFetcher;
}

function horizonAssetToSpec(op: {
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
}): string {
  if (op.asset_type === 'native') {
    return 'XLM';
  }
  if (op.asset_code && op.asset_issuer) {
    return `${op.asset_code}:${op.asset_issuer}`;
  }
  return 'UNKNOWN';
}

function parseSorobanCreatedAtMs(createdAt: string | number | undefined): number | null {
  if (createdAt === undefined || createdAt === null) return null;
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
    return createdAt > 1e12 ? createdAt : createdAt * 1000;
  }
  if (typeof createdAt === 'string') {
    if (/^\d+$/.test(createdAt.trim())) {
      const n = Number(createdAt.trim());
      return n > 1e12 ? n : n * 1000;
    }
    const parsed = Date.parse(createdAt);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toBigIntArg(val: unknown): bigint | null {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return BigInt(Math.trunc(val));
  if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) return BigInt(val.trim());
  return null;
}

function parseSorobanSymbolArg(inv: ParsedSorobanInvocation, index: number): string | null {
  if (inv.args.length <= index) return null;
  if (inv.argTypes && inv.argTypes[index] !== 'scvSymbol') return null;
  const raw = inv.args[index];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function verifySorobanEscrowSettlement(params: {
  env: Env;
  tool: ToolCatalogEntry;
  expectedResource: string;
  payload: X402PaymentPayload;
  soroban?: SorobanClient;
  store: ReplayStore;
  txHash: string;
  requiredStroops: bigint;
  expectedAsset: string;
  expectedAssetCode: string;
  expectedNetwork: string;
  passphrase: string;
  horizonBase: string;
  nowMs: number;
  fetchEscrowConfig?: EscrowConfigFetcher;
}): Promise<VerificationOutcome> {
  const {
    env,
    tool,
    expectedResource,
    payload,
    soroban,
    store,
    txHash,
    requiredStroops,
    expectedAsset,
    expectedAssetCode,
    expectedNetwork,
    passphrase,
    horizonBase,
    nowMs,
    fetchEscrowConfig,
  } = params;

  const escrowContractId = getEscrowContractId(env);
  if (!escrowContractId || !soroban) {
    return {
      ok: false,
      error: {
        code: 'SOROBAN_NOT_CONFIGURED',
        status: 400,
        message: 'Soroban orbit402_escrow verification is not configured on this gateway',
      },
    };
  }

  if (expectedAsset !== 'XLM') {
    return {
      ok: false,
      error: {
        code: 'WRONG_ASSET',
        status: 402,
        message: `orbit402_escrow settles native XLM SAC; requested asset "${expectedAsset}" must use classic Stellar payment settlement`,
      },
    };
  }

  const expectedChallengeHash = await deriveChallengeHash(payload.memo);
  if (payload.challengeHash && payload.challengeHash.toLowerCase() !== expectedChallengeHash) {
    return {
      ok: false,
      error: {
        code: 'CHALLENGE_HASH_MISMATCH',
        status: 402,
        message: `Payload challengeHash "${payload.challengeHash}" does not match SHA-256("${payload.memo}")`,
      },
    };
  }

  const sorobanTx = await soroban.getTransaction(txHash);
  if (!sorobanTx || sorobanTx.status === 'NOT_FOUND') {
    return {
      ok: false,
      error: {
        code: 'TX_NOT_FOUND',
        status: 402,
        message: `Soroban transaction ${txHash} not found on Stellar Testnet RPC`,
      },
    };
  }

  if (sorobanTx.status !== 'SUCCESS') {
    return {
      ok: false,
      error: {
        code: 'TX_FAILED',
        status: 402,
        message: `Soroban transaction ${txHash} status is ${sorobanTx.status}`,
      },
    };
  }

  const createdMs = parseSorobanCreatedAtMs(sorobanTx.createdAt);
  if (createdMs !== null && nowMs - createdMs > MAX_TX_AGE_MS) {
    return {
      ok: false,
      error: {
        code: 'TX_TOO_OLD',
        status: 402,
        message: `Soroban transaction ${txHash} is older than the 15-minute freshness window`,
      },
    };
  }

  if (!sorobanTx.envelopeXdr) {
    return {
      ok: false,
      error: {
        code: 'INVALID_XDR',
        status: 402,
        message: `Soroban RPC returned no envelopeXdr for transaction ${txHash}`,
      },
    };
  }

  let parsed;
  try {
    parsed = inspectSorobanContractEnvelope(sorobanTx.envelopeXdr, passphrase);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'INVALID_XDR',
        status: 402,
        message: `Failed to parse Soroban envelope XDR: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }

  const matchingContractCalls = parsed.sorobanInvocations.filter(
    (inv) =>
      inv.contractId === escrowContractId &&
      (inv.functionName === 'pay_for_tool' || inv.functionName === 'spend_budget')
  );

  if (matchingContractCalls.length === 0) {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_MISMATCH',
        status: 402,
        message: `Transaction ${txHash} does not invoke orbit402_escrow (${escrowContractId}) pay_for_tool or spend_budget`,
      },
    };
  }

  // Verify live on-chain orbit402_escrow::get_config().treasury == env.MERCHANT_ADDRESS (fail closed)
  const configFetcher = fetchEscrowConfig ?? queryEscrowConfig;
  let escrowConfig: EscrowOnChainConfig;
  try {
    escrowConfig = await configFetcher(soroban, env, escrowContractId);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'ESCROW_CONFIG_ERROR',
        status: 502,
        message: `Failed to verify on-chain orbit402_escrow (${escrowContractId}) config: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }

  if (escrowConfig.treasury !== env.MERCHANT_ADDRESS) {
    return {
      ok: false,
      error: {
        code: 'TREASURY_MISMATCH',
        status: 502,
        message: `On-chain orbit402_escrow (${escrowContractId}) treasury "${escrowConfig.treasury}" does not match configured merchant treasury "${env.MERCHANT_ADDRESS}"`,
      },
    };
  }

  // Expected ABI: pay_for_tool(payer: Address, tool_id: Symbol, challenge_hash: BytesN<32>, amount: i128)
  //               spend_budget(agent: Address, tool_id: Symbol, challenge_hash: BytesN<32>, amount: i128)
  const expectedToolSymbol = toolIdToSorobanSymbol(tool.id);

  const toolMatchingCalls = matchingContractCalls.filter(
    (inv) => parseSorobanSymbolArg(inv, 1) === expectedToolSymbol
  );

  if (toolMatchingCalls.length === 0) {
    const observedSymbols = matchingContractCalls
      .map((inv) => parseSorobanSymbolArg(inv, 1))
      .filter((s): s is string => s !== null);
    return {
      ok: false,
      error: {
        code: 'TOOL_ID_MISMATCH',
        status: 402,
        message:
          observedSymbols.length > 0
            ? `Soroban escrow call tool_id "${observedSymbols[0]}" does not match quoted tool symbol "${expectedToolSymbol}"`
            : `Soroban escrow call is missing a valid Symbol tool_id argument (args[1]); expected "${expectedToolSymbol}"`,
      },
    };
  }

  const hashMatchingCalls = toolMatchingCalls.filter(
    (inv) =>
      inv.args.length >= 4 &&
      String(inv.args[2] ?? '').toLowerCase() === expectedChallengeHash
  );

  if (hashMatchingCalls.length === 0) {
    return {
      ok: false,
      error: {
        code: 'CHALLENGE_HASH_MISMATCH',
        status: 402,
        message: `Soroban escrow call challenge_hash does not match expected ${expectedChallengeHash}`,
      },
    };
  }

  const validCall = hashMatchingCalls.find((inv) => {
    const argAmt = toBigIntArg(inv.args[3]);
    return argAmt !== null && argAmt >= requiredStroops;
  });

  if (!validCall) {
    return {
      ok: false,
      error: {
        code: 'UNDERPAYMENT',
        status: 402,
        message: `Soroban escrow call paid less than required ${stroopsToXlm(requiredStroops)} ${expectedAssetCode}`,
      },
    };
  }

  const payer = String(validCall.args[0] || parsed.sourceAccount);
  const paidStroops = toBigIntArg(validCall.args[3]) ?? requiredStroops;
  const formattedAmt = stroopsToXlm(paidStroops);
  const createdIso =
    createdMs !== null ? new Date(createdMs).toISOString() : new Date(nowMs).toISOString();

  const receipt: X402SettlementReceipt = {
    settled: true,
    network: expectedNetwork,
    mode: payload.mode,
    settlementChannel: 'soroban-escrow',
    txHash,
    ledger: sorobanTx.ledger ?? sorobanTx.latestLedger,
    createdAt: createdIso,
    payer,
    payTo: env.MERCHANT_ADDRESS,
    asset: expectedAsset,
    assetCode: expectedAssetCode,
    amountStroops: paidStroops.toString(),
    amountXlm: formattedAmt,
    amountDecimal: formattedAmt,
    memo: payload.memo,
    challengeHash: expectedChallengeHash,
    contractId: escrowContractId,
    contractMethod: validCall.functionName as 'pay_for_tool' | 'spend_budget',
    resource: expectedResource,
    toolId: tool.id,
    challengeId: payload.challengeId,
    horizonUrl: `${horizonBase}/transactions/${txHash}`,
    explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX}${txHash}`,
    verifiedAt: new Date(nowMs).toISOString(),
  };

  const marked = await store.markSpent(txHash, receipt);
  if (!marked) {
    return {
      ok: false,
      error: {
        code: 'REPLAY_DETECTED',
        status: 409,
        message: `Transaction ${txHash} was concurrently redeemed`,
      },
    };
  }

  return { ok: true, receipt };
}

export async function verifyAndSettleX402Payment(
  input: VerifyPaymentInput
): Promise<VerificationOutcome> {
  const { env, tool, expectedResource, payload, horizon, soroban, store, fetchEscrowConfig } =
    input;
  const nowMs = input.nowMs ?? Date.now();

  const assetOption = resolveToolAssetOption(tool, payload.asset);
  if (!assetOption) {
    return {
      ok: false,
      error: {
        code: 'WRONG_ASSET',
        status: 402,
        message: `Asset "${payload.asset ?? ''}" is not accepted for tool "${tool.id}". Accepted: ${tool.acceptedAssets.map((a) => a.asset).join(', ')}`,
      },
    };
  }

  const expectedAsset = assetOption.asset;
  const expectedAssetCode = assetOption.assetCode;
  const expectedNetwork = env.CAIP2_NETWORK || STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK;
  const passphrase =
    env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE;
  const horizonBase = (env.HORIZON_URL || STELLAR_TESTNET_DEFAULTS.HORIZON_URL).replace(
    /\/+$/,
    ''
  );
  const requiredStroops = BigInt(assetOption.amountStroops);

  // 1. Validate resource & quote integrity
  if (payload.resource !== expectedResource) {
    return {
      ok: false,
      error: {
        code: 'RESOURCE_MISMATCH',
        status: 402,
        message: `Quote resource "${payload.resource}" does not match "${expectedResource}"`,
      },
    };
  }

  if (payload.payTo !== env.MERCHANT_ADDRESS) {
    return {
      ok: false,
      error: {
        code: 'WRONG_DESTINATION',
        status: 402,
        message: `Quote destination does not match merchant treasury ${env.MERCHANT_ADDRESS}`,
      },
    };
  }

  let quotedStroops: bigint;
  try {
    quotedStroops = BigInt(payload.amount);
  } catch {
    return {
      ok: false,
      error: {
        code: 'MALFORMED_PAYMENT',
        status: 400,
        message: 'Quoted amount must be an integer stroop string',
      },
    };
  }

  if (quotedStroops < requiredStroops) {
    return {
      ok: false,
      error: {
        code: 'UNDERPAYMENT',
        status: 402,
        message: `Quoted amount ${quotedStroops} stroops is below required ${requiredStroops} stroops for ${expectedAssetCode}`,
      },
    };
  }

  const expiresMs = Date.parse(payload.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return {
      ok: false,
      error: {
        code: 'CHALLENGE_EXPIRED',
        status: 402,
        message: `Payment challenge ${payload.challengeId} expired at ${payload.expiresAt}. Request a fresh 402 quote.`,
      },
    };
  }

  const validSig = await verifyQuoteSignature(
    getEffectiveChallengeSecret(env),
    {
      challengeId: payload.challengeId,
      resource: payload.resource,
      amount: payload.amount,
      asset: expectedAsset,
      payTo: payload.payTo,
      network: expectedNetwork,
      memo: payload.memo,
      expiresAt: payload.expiresAt,
    },
    payload.challengeSignature
  );

  if (!validSig) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CHALLENGE_SIGNATURE',
        status: 402,
        message: 'Challenge HMAC signature is invalid or tampered with',
      },
    };
  }

  // 2. Mode A: Facilitator / Relayer mode — verify signed XDR and submit to Stellar Horizon
  if (payload.mode === 'tx-envelope') {
    let parsedEnvelope;
    try {
      parsedEnvelope = inspectStellarPaymentEnvelope(payload.txXdr ?? '', passphrase);
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'INVALID_XDR',
          status: 400,
          message: `Invalid Stellar XDR envelope: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
    }

    if (parsedEnvelope.memoText !== payload.memo) {
      return {
        ok: false,
        error: {
          code: 'MEMO_MISMATCH',
          status: 402,
          message: `Transaction memo "${parsedEnvelope.memoText ?? ''}" does not match challenge memo "${payload.memo}"`,
        },
      };
    }

    const matchingPayment = parsedEnvelope.payments.find(
      (p) =>
        p.destination === env.MERCHANT_ADDRESS &&
        p.asset === expectedAsset &&
        p.amountStroops >= requiredStroops
    );

    if (!matchingPayment) {
      const destMismatch = parsedEnvelope.payments.every(
        (p) => p.destination !== env.MERCHANT_ADDRESS
      );
      const assetMismatch = parsedEnvelope.payments.some(
        (p) => p.destination === env.MERCHANT_ADDRESS && p.asset !== expectedAsset
      );
      return {
        ok: false,
        error: {
          code: destMismatch
            ? 'WRONG_DESTINATION'
            : assetMismatch
              ? 'WRONG_ASSET'
              : 'UNDERPAYMENT',
          status: 402,
          message: `Envelope lacks a valid payment >= ${assetOption.amountDecimal} ${expectedAsset} to ${env.MERCHANT_ADDRESS}`,
        },
      };
    }

    // Replay check BEFORE submitting to Horizon
    const existing = await store.getSpent(parsedEnvelope.hashHex);
    if (existing) {
      return {
        ok: false,
        error: {
          code: 'REPLAY_DETECTED',
          status: 409,
          message: `Transaction ${parsedEnvelope.hashHex} was already redeemed for ${existing.resource} at ${existing.verifiedAt}`,
          details: { previousReceipt: existing },
        },
      };
    }

    let submitted;
    try {
      submitted = await horizon.submitTransaction(payload.txXdr ?? '');
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'TX_SUBMIT_FAILED',
          status: 502,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }

    if (!submitted.successful || !submitted.hash) {
      return {
        ok: false,
        error: {
          code: 'TX_FAILED',
          status: 402,
          message: 'Horizon rejected or failed the submitted Stellar transaction',
        },
      };
    }

    const txHash = submitted.hash.toLowerCase();
    const formattedAmt = stroopsToXlm(matchingPayment.amountStroops);
    const challengeHash = await deriveChallengeHash(payload.memo);
    const receipt: X402SettlementReceipt = {
      settled: true,
      network: expectedNetwork,
      mode: 'tx-envelope',
      settlementChannel: 'classic-horizon',
      txHash,
      ledger: submitted.ledger,
      createdAt: submitted.created_at ?? new Date(nowMs).toISOString(),
      payer: matchingPayment.source,
      payTo: env.MERCHANT_ADDRESS,
      asset: expectedAsset,
      assetCode: expectedAssetCode,
      amountStroops: matchingPayment.amountStroops.toString(),
      amountXlm: formattedAmt,
      amountDecimal: formattedAmt,
      memo: payload.memo,
      challengeHash,
      resource: expectedResource,
      toolId: tool.id,
      challengeId: payload.challengeId,
      horizonUrl: `${horizonBase}/transactions/${txHash}`,
      explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX}${txHash}`,
      verifiedAt: new Date(nowMs).toISOString(),
    };

    const marked = await store.markSpent(txHash, receipt);
    if (!marked) {
      return {
        ok: false,
        error: {
          code: 'REPLAY_DETECTED',
          status: 409,
          message: `Transaction ${txHash} was concurrently redeemed`,
        },
      };
    }

    return { ok: true, receipt };
  }

  // 3. Mode C: Explicit Soroban Escrow settlement (`orbit402_escrow::pay_for_tool` / `spend_budget`)
  const txHash = (payload.txHash ?? '').toLowerCase();
  const alreadySpent = await store.getSpent(txHash);
  if (alreadySpent) {
    return {
      ok: false,
      error: {
        code: 'REPLAY_DETECTED',
        status: 409,
        message: `Transaction ${txHash} was already redeemed for ${alreadySpent.resource} at ${alreadySpent.verifiedAt}`,
        details: { previousReceipt: alreadySpent },
      },
    };
  }

  if (payload.mode === 'soroban-escrow') {
    return verifySorobanEscrowSettlement({
      env,
      tool,
      expectedResource,
      payload,
      soroban,
      store,
      txHash,
      requiredStroops,
      expectedAsset,
      expectedAssetCode,
      expectedNetwork,
      passphrase,
      horizonBase,
      nowMs,
      fetchEscrowConfig,
    });
  }

  // 4. Mode B: Direct tx-hash verification — classic Horizon payment OR auto-detected Soroban escrow tx
  const tx = await horizon.getTransaction(txHash);
  if (!tx) {
    // If Soroban escrow is configured, check Soroban RPC directly before returning TX_NOT_FOUND
    if (getEscrowContractId(env) && soroban && expectedAsset === 'XLM') {
      const sorobanFallback = await verifySorobanEscrowSettlement({
        env,
        tool,
        expectedResource,
        payload,
        soroban,
        store,
        txHash,
        requiredStroops,
        expectedAsset,
        expectedAssetCode,
        expectedNetwork,
        passphrase,
        horizonBase,
        nowMs,
        fetchEscrowConfig,
      });
      if (sorobanFallback.ok || sorobanFallback.error.code !== 'TX_NOT_FOUND') {
        return sorobanFallback;
      }
    }
    return {
      ok: false,
      error: {
        code: 'TX_NOT_FOUND',
        status: 402,
        message: `Transaction ${txHash} not found on Stellar Testnet Horizon`,
      },
    };
  }

  if (!tx.successful) {
    return {
      ok: false,
      error: {
        code: 'TX_FAILED',
        status: 402,
        message: `Transaction ${txHash} failed on Stellar Testnet`,
      },
    };
  }

  const ops = await horizon.getTransactionOperations(txHash);
  const hasSorobanInvoke = ops.some((op) => op.type === 'invoke_host_function');

  // Auto-detect Soroban orbit402_escrow tx submitted via mode: "tx-hash"
  if (hasSorobanInvoke && getEscrowContractId(env) && soroban && expectedAsset === 'XLM') {
    return verifySorobanEscrowSettlement({
      env,
      tool,
      expectedResource,
      payload,
      soroban,
      store,
      txHash,
      requiredStroops,
      expectedAsset,
      expectedAssetCode,
      expectedNetwork,
      passphrase,
      horizonBase,
      nowMs,
      fetchEscrowConfig,
    });
  }

  const txTimeMs = Date.parse(tx.created_at);
  if (Number.isFinite(txTimeMs) && nowMs - txTimeMs > MAX_TX_AGE_MS) {
    return {
      ok: false,
      error: {
        code: 'TX_TOO_OLD',
        status: 402,
        message: `Transaction ${txHash} is older than the 15-minute settlement freshness window`,
      },
    };
  }

  if (tx.memo_type !== 'text' || tx.memo !== payload.memo) {
    return {
      ok: false,
      error: {
        code: 'MEMO_MISMATCH',
        status: 402,
        message: `On-chain memo "${tx.memo ?? ''}" (${tx.memo_type}) does not match challenge memo "${payload.memo}"`,
      },
    };
  }

  const paymentOps = ops.filter((op) => op.type === 'payment' && op.transaction_successful);

  const matchingOp = paymentOps.find((op) => {
    if (op.to !== env.MERCHANT_ADDRESS) return false;
    if (horizonAssetToSpec(op) !== expectedAsset) return false;
    if (!op.amount) return false;
    try {
      return xlmToStroops(op.amount) >= requiredStroops;
    } catch {
      return false;
    }
  });

  if (!matchingOp || !matchingOp.amount) {
    return {
      ok: false,
      error: {
        code: 'UNDERPAYMENT',
        status: 402,
        message: `No payment operation in ${txHash} pays >= ${assetOption.amountDecimal} ${expectedAsset} to ${env.MERCHANT_ADDRESS}`,
      },
    };
  }

  const paidStroops = xlmToStroops(matchingOp.amount);
  const formattedAmt = stroopsToXlm(paidStroops);
  const challengeHash = await deriveChallengeHash(payload.memo);
  const receipt: X402SettlementReceipt = {
    settled: true,
    network: expectedNetwork,
    mode: 'tx-hash',
    settlementChannel: 'classic-horizon',
    txHash,
    ledger: tx.ledger,
    createdAt: tx.created_at,
    payer: matchingOp.from ?? tx.source_account,
    payTo: env.MERCHANT_ADDRESS,
    asset: expectedAsset,
    assetCode: expectedAssetCode,
    amountStroops: paidStroops.toString(),
    amountXlm: formattedAmt,
    amountDecimal: formattedAmt,
    memo: payload.memo,
    challengeHash,
    resource: expectedResource,
    toolId: tool.id,
    challengeId: payload.challengeId,
    horizonUrl: `${horizonBase}/transactions/${txHash}`,
    explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX}${txHash}`,
    verifiedAt: new Date(nowMs).toISOString(),
  };

  const marked = await store.markSpent(txHash, receipt);
  if (!marked) {
    return {
      ok: false,
      error: {
        code: 'REPLAY_DETECTED',
        status: 409,
        message: `Transaction ${txHash} was concurrently redeemed`,
      },
    };
  }

  return { ok: true, receipt };
}
