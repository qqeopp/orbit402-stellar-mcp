import {
  TransactionBuilder,
  Transaction,
  FeeBumpTransaction,
  StrKey,
  Asset,
} from '@stellar/stellar-sdk';
import { xlmToStroops } from '../config/catalog.js';

export interface ParsedPaymentOperation {
  source: string;
  destination: string;
  asset: string; // 'XLM' or 'CODE:ISSUER'
  amountStroops: bigint;
  amountDecimal: string;
}

export interface ParsedStellarTxEnvelope {
  hashHex: string;
  sourceAccount: string;
  memoText: string | null;
  memoType: string;
  signatureCount: number;
  feeStroops: string;
  payments: ParsedPaymentOperation[];
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatAssetSpec(asset: Asset): string {
  if (asset.isNative()) {
    return 'XLM';
  }
  return `${asset.getCode()}:${asset.getIssuer()}`;
}

export function isValidStellarAccount(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address);
}

export function isValidSorobanContract(contractId: string): boolean {
  return StrKey.isValidContract(contractId);
}

/**
 * Cryptographically parses a Stellar XDR TransactionEnvelope against the expected
 * network passphrase, verifies at least one signature is present, computes the
 * canonical SHA-256 transaction hash, and extracts memo & payment operations.
 */
export function inspectStellarPaymentEnvelope(
  txXdr: string,
  networkPassphrase: string
): ParsedStellarTxEnvelope {
  const parsed = TransactionBuilder.fromXDR(txXdr, networkPassphrase);

  const innerTx: Transaction =
    parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;

  if (!(innerTx instanceof Transaction)) {
    throw new Error('Unsupported transaction envelope type');
  }

  const signatureCount =
    parsed instanceof FeeBumpTransaction
      ? parsed.signatures.length + innerTx.signatures.length
      : innerTx.signatures.length;

  if (signatureCount < 1) {
    throw new Error('Transaction envelope has zero cryptographic signatures');
  }

  const hashHex = bytesToHex(parsed.hash());
  const memo = innerTx.memo;
  const memoType = memo.type;
  let memoText: string | null = null;
  if (memoType === 'text' && memo.value !== null && memo.value !== undefined) {
    memoText =
      typeof memo.value === 'string'
        ? memo.value
        : new TextDecoder().decode(memo.value as Uint8Array);
  }

  const payments: ParsedPaymentOperation[] = [];
  for (const op of innerTx.operations) {
    if (op.type === 'payment') {
      const assetStr = formatAssetSpec(op.asset);
      payments.push({
        source: op.source ?? innerTx.source,
        destination: op.destination,
        asset: assetStr,
        amountStroops: xlmToStroops(op.amount),
        amountDecimal: op.amount,
      });
    }
  }

  return {
    hashHex,
    sourceAccount: innerTx.source,
    memoText,
    memoType,
    signatureCount,
    feeStroops: innerTx.fee,
    payments,
  };
}
