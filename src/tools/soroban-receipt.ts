import { z } from 'zod';
import type { Env } from '../types.js';
import type { SorobanClient } from '../stellar/soroban.js';
import {
  queryEscrowBudget,
  queryEscrowReceipt,
  queryEscrowStats,
} from '../stellar/escrow.js';

export const SorobanReceiptToolSchema = z.object({
  challengeHash: z
    .string()
    .trim()
    .regex(/^(0x)?[0-9a-fA-F]{64}$/, 'challengeHash must be a 64-character hex string (32 bytes)')
    .optional(),
  agentAddress: z.string().trim().min(10).optional(),
  eventLimit: z.coerce.number().int().min(1).max(10).default(5),
});

export type SorobanReceiptToolInput = z.infer<typeof SorobanReceiptToolSchema>;

export async function runSorobanEscrowReceipt(
  rawInput: unknown,
  soroban: SorobanClient,
  env: Env
) {
  const input = SorobanReceiptToolSchema.parse(rawInput ?? {});

  const [statsView, receiptView, budgetView] = await Promise.all([
    queryEscrowStats(soroban, env, input.eventLimit),
    input.challengeHash ? queryEscrowReceipt(soroban, env, input.challengeHash) : Promise.resolve(null),
    input.agentAddress ? queryEscrowBudget(soroban, env, input.agentAddress) : Promise.resolve(null),
  ]);

  return {
    source: 'soroban-testnet.stellar.org',
    configured: statsView.configured,
    contractId: statsView.contractId,
    network: statsView.network,
    tokenSacId: statsView.tokenSacId,
    treasury: statsView.treasury,
    explorerUrl: statsView.explorerUrl,
    latestLedger: statsView.latestLedger,
    stats: statsView.stats,
    recentEvents: statsView.recentEvents,
    ...(receiptView ? { receiptLookup: receiptView } : {}),
    ...(budgetView ? { budgetLookup: budgetView } : {}),
    ...(statsView.error ? { note: statsView.error } : {}),
    queriedAt: new Date().toISOString(),
  };
}
