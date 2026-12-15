import { z } from 'zod';
import type { HorizonClient } from '../stellar/horizon.js';
import type { ReplayStore } from '../types.js';
import { STELLAR_TESTNET_DEFAULTS, stroopsToXlm } from '../config/catalog.js';

export const TxAuditorInputSchema = z.object({
  txHash: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, 'txHash must be a 64-character hex Stellar transaction hash'),
});

export type TxAuditorInput = z.infer<typeof TxAuditorInputSchema>;

export async function runTxReceiptAuditor(
  rawInput: unknown,
  horizon: HorizonClient,
  store: ReplayStore,
  horizonBaseUrl: string = STELLAR_TESTNET_DEFAULTS.HORIZON_URL
) {
  const input = TxAuditorInputSchema.parse(rawInput ?? {});
  const txHash = input.txHash.toLowerCase();

  const [tx, ops, effects, gatewayReceipt] = await Promise.all([
    horizon.getTransaction(txHash),
    horizon.getTransactionOperations(txHash),
    horizon.getTransactionEffects(txHash),
    store.getSpent(txHash),
  ]);

  if (!tx) {
    return {
      verifiedOnChain: false,
      txHash,
      message: 'Transaction hash was not found on Stellar Testnet Horizon.',
      orbit402Settlement: gatewayReceipt,
      auditedAt: new Date().toISOString(),
    };
  }

  const payments = ops
    .filter((o) => o.type === 'payment' || o.type === 'create_account')
    .map((o) => ({
      operationId: o.id,
      type: o.type,
      from: o.from ?? o.funder ?? o.source_account,
      to: o.to ?? o.account ?? null,
      asset:
        o.type === 'create_account' || o.asset_type === 'native'
          ? 'XLM'
          : `${o.asset_code ?? '?'}:${o.asset_issuer ?? ''}`,
      amount: o.amount ?? o.starting_balance ?? '0',
      successful: o.transaction_successful,
    }));

  const normalizedHorizon = horizonBaseUrl.replace(/\/+$/, '');
  const isX402Memo = tx.memo_type === 'text' && typeof tx.memo === 'string' && tx.memo.startsWith('o402:');

  return {
    verifiedOnChain: tx.successful,
    txHash: tx.hash,
    ledger: tx.ledger,
    createdAt: tx.created_at,
    sourceAccount: tx.source_account,
    successful: tx.successful,
    operationCount: tx.operation_count,
    feeChargedStroops: tx.fee_charged,
    feeChargedXlm: stroopsToXlm(tx.fee_charged),
    memo: {
      type: tx.memo_type,
      value: tx.memo ?? null,
      isOrbit402Bound: isX402Memo,
    },
    payments,
    effectsCount: effects.length,
    orbit402Settlement: gatewayReceipt
      ? {
          redeemed: true,
          resource: gatewayReceipt.resource,
          toolId: gatewayReceipt.toolId,
          challengeId: gatewayReceipt.challengeId,
          mode: gatewayReceipt.mode,
          verifiedAt: gatewayReceipt.verifiedAt,
        }
      : {
          redeemed: false,
          note: 'Transaction has not been redeemed as an Orbit402 x402 payment receipt yet.',
        },
    links: {
      horizon: `${normalizedHorizon}/transactions/${tx.hash}`,
      explorer: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX}${tx.hash}`,
    },
    auditedAt: new Date().toISOString(),
  };
}
