import { z } from 'zod';
import { Address, xdr } from '@stellar/stellar-sdk';
import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import {
  isValidSorobanContract,
  isValidStellarAccount,
} from '../stellar/xdr-inspector.js';
import { STELLAR_TESTNET_DEFAULTS } from '../config/catalog.js';

export const AccountSorobanInputSchema = z.object({
  target: z.string().trim().min(10, 'Provide a Stellar G... account or Soroban C... contract ID'),
  recentTxLimit: z.coerce.number().int().min(1).max(10).default(5),
});

export type AccountSorobanInput = z.infer<typeof AccountSorobanInputSchema>;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildContractInstanceKeyBase64(contractId: string): string {
  const contractAddress = Address.fromString(contractId).toScAddress();
  const ledgerKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: contractAddress,
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    })
  );
  return ledgerKey.toXdr('base64');
}

function parseContractInstanceXdr(entryXdrBase64: string): {
  executableType: string;
  wasmHashHex: string | null;
  storageKeyCount: number;
} {
  try {
    const data = xdr.LedgerEntryData.fromXdr(entryXdrBase64, 'base64') as unknown as {
      type: string;
      value?: {
        val?: {
          type: string;
          value?: {
            executable?: { type: string; value?: Uint8Array };
            storage?: unknown[];
          };
        };
      };
    };
    const instance = data.value?.val?.value;
    const exec = instance?.executable;
    const execType = exec?.type ?? 'unknown';
    let wasmHashHex: string | null = null;
    if (execType === 'contractExecutableWasm' && exec?.value instanceof Uint8Array) {
      wasmHashHex = bytesToHex(exec.value);
    }
    const storage = instance?.storage;
    return {
      executableType: execType,
      wasmHashHex,
      storageKeyCount: Array.isArray(storage) ? storage.length : 0,
    };
  } catch {
    return {
      executableType: 'unknown',
      wasmHashHex: null,
      storageKeyCount: 0,
    };
  }
}

export async function runAccountOrSorobanInspector(
  rawInput: unknown,
  horizon: HorizonClient,
  soroban: SorobanClient
) {
  const input = AccountSorobanInputSchema.parse(rawInput ?? {});
  const target = input.target;

  if (isValidStellarAccount(target)) {
    const [account, recentTxs] = await Promise.all([
      horizon.getAccount(target),
      horizon.getAccountTransactions(target, input.recentTxLimit),
    ]);

    if (!account) {
      return {
        kind: 'stellar_account' as const,
        target,
        exists: false,
        explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX}${target}`,
        message: 'Account is not yet funded on Stellar Testnet (use Friendbot to activate).',
        inspectedAt: new Date().toISOString(),
      };
    }

    const nativeBalanceEntry = account.balances.find((b) => b.asset_type === 'native');
    const nativeXlm = Number(nativeBalanceEntry?.balance ?? '0');
    const baseReserveXlm =
      (2 + account.subentry_count + account.num_sponsoring - account.num_sponsored) * 0.5;
    const spendableXlm = Math.max(0, nativeXlm - baseReserveXlm);

    return {
      kind: 'stellar_account' as const,
      target,
      exists: true,
      explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX}${target}`,
      sequence: account.sequence,
      balances: account.balances.map((b) => ({
        asset:
          b.asset_type === 'native'
            ? 'XLM'
            : `${b.asset_code ?? 'UNKNOWN'}:${b.asset_issuer ?? ''}`,
        balance: b.balance,
        limit: b.limit ?? null,
        buyingLiabilities: b.buying_liabilities ?? '0',
        sellingLiabilities: b.selling_liabilities ?? '0',
      })),
      reserveAnalysis: {
        subentryCount: account.subentry_count,
        numSponsoring: account.num_sponsoring,
        numSponsored: account.num_sponsored,
        minimumReserveXlm: Number(baseReserveXlm.toFixed(7)),
        spendableXlm: Number(spendableXlm.toFixed(7)),
      },
      security: {
        signerCount: account.signers.length,
        isMultisig: account.signers.length > 1,
        thresholds: account.thresholds,
        flags: account.flags,
      },
      recentTransactions: recentTxs.map((tx) => ({
        hash: tx.hash,
        ledger: tx.ledger,
        createdAt: tx.created_at,
        successful: tx.successful,
        operationCount: tx.operation_count,
        memoType: tx.memo_type,
        memo: tx.memo ?? null,
        explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX}${tx.hash}`,
      })),
      inspectedAt: new Date().toISOString(),
    };
  }

  if (isValidSorobanContract(target)) {
    const keyBase64 = buildContractInstanceKeyBase64(target);
    const [health, ledgerEntriesResp] = await Promise.all([
      soroban.getHealth(),
      soroban.getLedgerEntries([keyBase64]),
    ]);

    const entry = ledgerEntriesResp.entries[0] ?? null;
    const instanceMeta = entry ? parseContractInstanceXdr(entry.xdr) : null;
    const startLedger = Math.max(
      health.oldestLedger + 1,
      health.latestLedger - 5000
    );

    let recentEvents: Array<{
      id: string;
      ledger: number;
      closedAt: string;
      txHash: string | null;
      type: string;
    }> = [];
    try {
      const evResp = await soroban.getContractEvents(target, startLedger, input.recentTxLimit);
      recentEvents = evResp.events.map((e) => ({
        id: e.id,
        ledger: e.ledger,
        closedAt: e.ledgerClosedAt,
        txHash: e.txHash ?? null,
        type: e.type,
      }));
    } catch {
      recentEvents = [];
    }

    const ttlRemainingLedgers =
      entry?.liveUntilLedgerSeq !== undefined
        ? Math.max(0, entry.liveUntilLedgerSeq - ledgerEntriesResp.latestLedger)
        : null;

    return {
      kind: 'soroban_contract' as const,
      target,
      exists: Boolean(entry),
      explorerUrl: `${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${target}`,
      latestLedger: ledgerEntriesResp.latestLedger,
      instance: entry
        ? {
            executableType: instanceMeta?.executableType ?? 'unknown',
            wasmHashHex: instanceMeta?.wasmHashHex ?? null,
            storageKeyCount: instanceMeta?.storageKeyCount ?? 0,
            lastModifiedLedgerSeq: entry.lastModifiedLedgerSeq ?? null,
            liveUntilLedgerSeq: entry.liveUntilLedgerSeq ?? null,
            ttlRemainingLedgers,
            estimatedTtlHours:
              ttlRemainingLedgers !== null
                ? Number(((ttlRemainingLedgers * 5) / 3600).toFixed(2))
                : null,
          }
        : null,
      recentEvents,
      inspectedAt: new Date().toISOString(),
    };
  }

  throw new Error(
    `Invalid target "${target}". Must be a valid Stellar Ed25519 public key (G...) or Soroban contract ID (C...).`
  );
}
