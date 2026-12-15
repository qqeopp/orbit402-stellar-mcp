import type {
  Env,
  ReplayStore,
  ToolCatalogEntry,
  VerificationOutcome,
  X402PaymentPayload,
  X402SettlementReceipt,
} from '../types.js';
import type { HorizonClient } from '../stellar/horizon.js';
import { inspectStellarPaymentEnvelope } from '../stellar/xdr-inspector.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  stroopsToXlm,
  xlmToStroops,
} from '../config/catalog.js';
import { getEffectiveChallengeSecret, verifyQuoteSignature } from './challenge.js';

const MAX_TX_AGE_MS = 15 * 60 * 1000; // 15 minutes

export interface VerifyPaymentInput {
  env: Env;
  tool: ToolCatalogEntry;
  expectedResource: string;
  payload: X402PaymentPayload;
  horizon: HorizonClient;
  store: ReplayStore;
  nowMs?: number;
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

export async function verifyAndSettleX402Payment(
  input: VerifyPaymentInput
): Promise<VerificationOutcome> {
  const { env, tool, expectedResource, payload, horizon, store } = input;
  const nowMs = input.nowMs ?? Date.now();

  const expectedAsset = tool.assetIssuer
    ? `${tool.assetCode}:${tool.assetIssuer}`
    : tool.assetCode;
  const expectedNetwork = env.CAIP2_NETWORK || STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK;
  const passphrase =
    env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE;
  const horizonBase = (env.HORIZON_URL || STELLAR_TESTNET_DEFAULTS.HORIZON_URL).replace(
    /\/+$/,
    ''
  );
  const requiredStroops = BigInt(tool.priceStroops);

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
        message: `Quoted amount ${quotedStroops} stroops is below required ${requiredStroops} stroops`,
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
          message: `Envelope lacks a valid payment >= ${tool.priceXlm} ${expectedAsset} to ${env.MERCHANT_ADDRESS}`,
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
    const receipt: X402SettlementReceipt = {
      settled: true,
      network: expectedNetwork,
      mode: 'tx-envelope',
      txHash,
      ledger: submitted.ledger,
      createdAt: submitted.created_at ?? new Date(nowMs).toISOString(),
      payer: matchingPayment.source,
      payTo: env.MERCHANT_ADDRESS,
      asset: expectedAsset,
      amountStroops: matchingPayment.amountStroops.toString(),
      amountXlm: stroopsToXlm(matchingPayment.amountStroops),
      memo: payload.memo,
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

  // 3. Mode B: Direct settlement verification — verify already-submitted tx hash on Horizon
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

  const tx = await horizon.getTransaction(txHash);
  if (!tx) {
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

  const ops = await horizon.getTransactionOperations(txHash);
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
        message: `No payment operation in ${txHash} pays >= ${tool.priceXlm} ${expectedAsset} to ${env.MERCHANT_ADDRESS}`,
      },
    };
  }

  const paidStroops = xlmToStroops(matchingOp.amount);
  const receipt: X402SettlementReceipt = {
    settled: true,
    network: expectedNetwork,
    mode: 'tx-hash',
    txHash,
    ledger: tx.ledger,
    createdAt: tx.created_at,
    payer: matchingOp.from ?? tx.source_account,
    payTo: env.MERCHANT_ADDRESS,
    asset: expectedAsset,
    amountStroops: paidStroops.toString(),
    amountXlm: stroopsToXlm(paidStroops),
    memo: payload.memo,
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
