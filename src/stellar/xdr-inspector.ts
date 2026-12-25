import {
  TransactionBuilder,
  Transaction,
  FeeBumpTransaction,
  StrKey,
  Asset,
  Address,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { xlmToStroops } from '../config/catalog.js';

export interface ParsedPaymentOperation {
  source: string;
  destination: string;
  asset: string; // 'XLM' or 'CODE:ISSUER'
  amountStroops: bigint;
  amountDecimal: string;
}

export interface ParsedSorobanInvocation {
  contractId: string;
  functionName: string;
  args: unknown[];
  argTypes?: string[];
}

export interface ParsedStellarTxEnvelope {
  hashHex: string;
  sourceAccount: string;
  memoText: string | null;
  memoType: string;
  signatureCount: number;
  feeStroops: string;
  payments: ParsedPaymentOperation[];
  sorobanInvocations: ParsedSorobanInvocation[];
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) {
    throw new Error(`Invalid hex string: ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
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

function decodeXdrString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val instanceof Uint8Array) return new TextDecoder().decode(val);
  if (val && typeof val === 'object' && 'bytes' in val) {
    const bytes = (val as { bytes?: unknown }).bytes;
    if (bytes instanceof Uint8Array) {
      return new TextDecoder().decode(bytes);
    }
  }
  return String(val ?? '');
}

export function normalizeScValNative(val: unknown): unknown {
  if (val instanceof Uint8Array) {
    return bytesToHex(val);
  }
  if (Array.isArray(val)) {
    return val.map(normalizeScValNative);
  }
  if (val && typeof val === 'object' && !(val instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = normalizeScValNative(v);
    }
    return out;
  }
  return val;
}

export function decodeScValBase64Safe(scValXdrBase64: string): unknown {
  try {
    const scVal = xdr.ScVal.fromXdr(scValXdrBase64, 'base64');
    return normalizeScValNative(scValToNative(scVal));
  } catch {
    return scValXdrBase64;
  }
}

function extractSorobanInvocationsFromTx(innerTx: Transaction): ParsedSorobanInvocation[] {
  const invocations: ParsedSorobanInvocation[] = [];
  for (const op of innerTx.operations) {
    if (op.type !== 'invokeHostFunction') continue;
    const rawOp = op as unknown as {
      func?: {
        type?: string;
        value?: {
          contractAddress?: xdr.ScAddress;
          functionName?: unknown;
          args?: xdr.ScVal[];
        };
      };
    };
    const func = rawOp.func;
    if (!func || func.type !== 'hostFunctionTypeInvokeContract' || !func.value) {
      continue;
    }
    const { contractAddress, functionName, args } = func.value;
    if (!contractAddress) continue;
    try {
      const contractId = Address.fromScAddress(contractAddress).toString();
      const rawArgs = args ?? [];
      const decodedArgs = rawArgs.map((a) => normalizeScValNative(scValToNative(a)));
      const argTypes = rawArgs.map((a) => a.type);
      invocations.push({
        contractId,
        functionName: decodeXdrString(functionName),
        args: decodedArgs,
        argTypes,
      });
    } catch {
      // ignore malformed host function args
    }
  }
  return invocations;
}

/**
 * Cryptographically parses a Stellar XDR TransactionEnvelope against the expected
 * network passphrase, verifies at least one signature is present, computes the
 * canonical SHA-256 transaction hash, and extracts memo, payment operations,
 * and Soroban contract invocations.
 */
export function inspectStellarPaymentEnvelope(
  txXdr: string,
  networkPassphrase: string,
  options: { requireSignatures?: boolean } = {}
): ParsedStellarTxEnvelope {
  const requireSignatures = options.requireSignatures ?? true;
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

  if (requireSignatures && signatureCount < 1) {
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

  const sorobanInvocations = extractSorobanInvocationsFromTx(innerTx);

  return {
    hashHex,
    sourceAccount: innerTx.source,
    memoText,
    memoType,
    signatureCount,
    feeStroops: innerTx.fee,
    payments,
    sorobanInvocations,
  };
}

/**
 * Inspects a Stellar/Soroban TransactionEnvelope (e.g. from Soroban RPC `getTransaction`)
 * to extract all `invokeHostFunction` contract invocations without mutating state.
 */
export function inspectSorobanContractEnvelope(
  txXdr: string,
  networkPassphrase: string
): ParsedStellarTxEnvelope {
  return inspectStellarPaymentEnvelope(txXdr, networkPassphrase, {
    requireSignatures: false,
  });
}
