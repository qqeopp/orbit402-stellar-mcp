import type { Context, MiddlewareHandler } from 'hono';
import type {
  Env,
  ReplayStore,
  ToolCatalogEntry,
  X402SettlementReceipt,
} from '../types.js';
import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import {
  createPaymentChallenge,
  encodeBase64Json,
  parsePaymentHeader,
} from './challenge.js';
import { verifyAndSettleX402Payment } from './verifier.js';

export interface AppVariables {
  x402Receipt?: X402SettlementReceipt;
  horizon: HorizonClient;
  soroban: SorobanClient;
  replayStore: ReplayStore;
}

export function extractPaymentHeader(c: Context): string | null {
  return (
    c.req.header('PAYMENT-SIGNATURE') ??
    c.req.header('payment-signature') ??
    c.req.header('X-PAYMENT') ??
    c.req.header('x-payment') ??
    null
  );
}

/**
 * Hono x402 v2 middleware enforcing Stellar Testnet micropayments on a route.
 * - No PAYMENT-SIGNATURE header -> 402 Payment Required + PAYMENT-REQUIRED header (multi-asset XLM + USDC)
 * - Valid PAYMENT-SIGNATURE -> verifies/settles on Stellar Testnet (classic Horizon OR Soroban orbit402_escrow),
 *   attaches receipt to context + PAYMENT-RESPONSE & X-PAYMENT-RESPONSE headers, invokes handler
 * - Replayed tx -> 409 Conflict (REPLAY_DETECTED)
 */
export function x402Guard(tool: ToolCatalogEntry): MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> {
  return async (c, next) => {
    if (tool.tier === 'free') {
      await next();
      return;
    }

    const rawPayment = extractPaymentHeader(c);
    if (!rawPayment) {
      const challenge = await createPaymentChallenge(c.env, tool, tool.restPath);
      const encoded = encodeBase64Json(challenge);
      c.header('PAYMENT-REQUIRED', encoded);
      c.header('X-PAYMENT-REQUIRED', encoded);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          ...challenge,
          hint: 'Pay on Stellar Testnet in XLM, Testnet USDC, or via Soroban orbit402_escrow, then retry with the PAYMENT-SIGNATURE header (base64 JSON).',
        },
        402
      );
    }

    let payload;
    try {
      payload = parsePaymentHeader(rawPayment);
    } catch (err) {
      return c.json(
        {
          error: 'MALFORMED_PAYMENT',
          message: err instanceof Error ? err.message : 'Invalid PAYMENT-SIGNATURE header',
        },
        400
      );
    }

    const outcome = await verifyAndSettleX402Payment({
      env: c.env,
      tool,
      expectedResource: tool.restPath,
      payload,
      horizon: c.get('horizon'),
      soroban: c.get('soroban'),
      store: c.get('replayStore'),
    });

    if (!outcome.ok) {
      // On 402 errors (expired, underpaid, memo mismatch), also return a fresh challenge
      if (outcome.error.status === 402) {
        const freshChallenge = await createPaymentChallenge(c.env, tool, tool.restPath);
        const encoded = encodeBase64Json(freshChallenge);
        c.header('PAYMENT-REQUIRED', encoded);
        return c.json(
          {
            error: outcome.error.code,
            message: outcome.error.message,
            freshChallenge,
          },
          402
        );
      }
      return c.json(
        {
          error: outcome.error.code,
          message: outcome.error.message,
          ...(outcome.error.details ? { details: outcome.error.details } : {}),
        },
        outcome.error.status
      );
    }

    c.set('x402Receipt', outcome.receipt);
    const encodedReceipt = encodeBase64Json(outcome.receipt);
    c.header('PAYMENT-RESPONSE', encodedReceipt);
    c.header('X-PAYMENT-RESPONSE', encodedReceipt);
    await next();
  };
}
