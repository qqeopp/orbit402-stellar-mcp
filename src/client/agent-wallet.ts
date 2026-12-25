import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import type {
  X402ChallengeEnvelope,
  X402PaymentPayload,
  X402PaymentRequirements,
  X402SettlementReceipt,
} from '../types.js';
import { STELLAR_TESTNET_DEFAULTS, stroopsToXlm, xlmToStroops } from '../config/catalog.js';
import { decodeBase64Json, encodeBase64Json } from '../x402/challenge.js';

export interface AgentBudgetPolicy {
  maxPerCallXlm: string;
  maxSessionXlm: string;
}

export interface AgentClientOptions {
  baseUrl: string;
  keypair?: Keypair;
  horizonUrl?: string;
  friendbotUrl?: string;
  budget?: AgentBudgetPolicy;
  settlementMode?: 'tx-envelope' | 'tx-hash';
  preferredAsset?: string; // 'XLM' or 'USDC' / 'USDC:ISSUER'
  fetchImpl?: typeof fetch;
}

export interface PaidCallResult<T = unknown> {
  status: number;
  data: T;
  receipt: X402SettlementReceipt | null;
  challenge: X402PaymentRequirements | null;
  paymentHeader: string | null;
}

export class BudgetExceededError extends Error {
  constructor(
    message: string,
    public readonly requestedStroops: bigint,
    public readonly limitStroops: bigint
  ) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

/**
 * Spend-capped autonomous AI agent client for Orbit402 on Stellar Testnet.
 * Automatically intercepts HTTP 402 challenges, selects the preferred accepted
 * asset (XLM or Testnet USDC), validates per-call & session spend limits, builds
 * & signs a real Stellar Testnet transaction bound to the challenge memo, and
 * retries with the x402 v2 PAYMENT-SIGNATURE header.
 */
export class Orbit402AgentClient {
  public readonly keypair: Keypair;
  public readonly baseUrl: string;
  public readonly horizonUrl: string;
  public readonly friendbotUrl: string;
  public readonly settlementMode: 'tx-envelope' | 'tx-hash';
  public readonly preferredAsset: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxPerCallStroops: bigint;
  private readonly maxSessionStroops: bigint;
  private sessionSpentStroops = 0n;
  private readonly history: X402SettlementReceipt[] = [];

  constructor(opts: AgentClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.keypair = opts.keypair ?? Keypair.random();
    this.horizonUrl = (opts.horizonUrl ?? STELLAR_TESTNET_DEFAULTS.HORIZON_URL).replace(
      /\/+$/,
      ''
    );
    this.friendbotUrl = (opts.friendbotUrl ?? STELLAR_TESTNET_DEFAULTS.FRIENDBOT_URL).replace(
      /\/+$/,
      ''
    );
    this.settlementMode = opts.settlementMode ?? 'tx-envelope';
    this.preferredAsset = opts.preferredAsset ?? 'XLM';
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.maxPerCallStroops = xlmToStroops(opts.budget?.maxPerCallXlm ?? '0.25');
    this.maxSessionStroops = xlmToStroops(opts.budget?.maxSessionXlm ?? '2.0');
  }

  get publicKey(): string {
    return this.keypair.publicKey();
  }

  getBudgetSnapshot() {
    const remaining =
      this.maxSessionStroops > this.sessionSpentStroops
        ? this.maxSessionStroops - this.sessionSpentStroops
        : 0n;
    return {
      publicKey: this.publicKey,
      preferredAsset: this.preferredAsset,
      maxPerCallXlm: stroopsToXlm(this.maxPerCallStroops),
      maxSessionXlm: stroopsToXlm(this.maxSessionStroops),
      spentXlm: stroopsToXlm(this.sessionSpentStroops),
      remainingXlm: stroopsToXlm(remaining),
      settledCount: this.history.length,
    };
  }

  getReceipts(): X402SettlementReceipt[] {
    return [...this.history];
  }

  selectQuote(challenge: X402ChallengeEnvelope): X402PaymentRequirements {
    const accepts = challenge.accepts ?? [];
    const pref = this.preferredAsset.toUpperCase();
    const matched = accepts.find(
      (q) =>
        q.asset.toUpperCase() === pref ||
        q.assetCode?.toUpperCase() === pref
    );
    const chosen = matched ?? accepts[0];
    if (!chosen) {
      throw new Error('Server returned 402 without a valid x402 accept requirement');
    }
    return chosen;
  }

  assertBudgetAllows(amountStroops: bigint): void {
    if (amountStroops > this.maxPerCallStroops) {
      throw new BudgetExceededError(
        `Per-call spend cap exceeded: tool requires ${stroopsToXlm(amountStroops)} units, policy max is ${stroopsToXlm(this.maxPerCallStroops)}`,
        amountStroops,
        this.maxPerCallStroops
      );
    }
    if (this.sessionSpentStroops + amountStroops > this.maxSessionStroops) {
      throw new BudgetExceededError(
        `Session spend cap exceeded: ${stroopsToXlm(this.sessionSpentStroops + amountStroops)} units would exceed session limit ${stroopsToXlm(this.maxSessionStroops)}`,
        this.sessionSpentStroops + amountStroops,
        this.maxSessionStroops
      );
    }
  }

  async fundOnTestnet(): Promise<{ status: number; hash?: string }> {
    const res = await this.fetchImpl(
      `${this.friendbotUrl}/?addr=${encodeURIComponent(this.publicKey)}`
    );
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      status: res.status,
      hash: typeof json.hash === 'string' ? json.hash : undefined,
    };
  }

  async fetchSequenceNumber(): Promise<string> {
    const res = await this.fetchImpl(
      `${this.horizonUrl}/accounts/${encodeURIComponent(this.publicKey)}`
    );
    if (!res.ok) {
      throw new Error(`Failed to fetch account sequence from Horizon (${res.status})`);
    }
    const json = (await res.json()) as { sequence: string };
    return json.sequence;
  }

  async buildSignedPaymentPayload(
    req: X402PaymentRequirements,
    mode: 'tx-envelope' | 'tx-hash' = this.settlementMode
  ): Promise<{ headerValue: string; payload: X402PaymentPayload; txHash: string }> {
    const amountStroops = BigInt(req.amount);
    this.assertBudgetAllows(amountStroops);

    const sequence = await this.fetchSequenceNumber();
    const account = new Account(this.publicKey, sequence);

    let asset = Asset.native();
    if (req.asset !== 'XLM') {
      const [code, issuer] = req.asset.split(':');
      if (!code || !issuer) {
        throw new Error(`Unsupported asset spec in quote: ${req.asset}`);
      }
      asset = new Asset(code, issuer);
    }

    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: req.networkPassphrase,
    })
      .addOperation(
        Operation.payment({
          destination: req.payTo,
          asset,
          amount: stroopsToXlm(amountStroops),
        })
      )
      .addMemo(Memo.text(req.memo))
      .setTimeout(180)
      .build();

    tx.sign(this.keypair);
    const txXdr = tx.toXDR();
    const txHash = Array.from(tx.hash(), (b) => b.toString(16).padStart(2, '0')).join('');

    if (mode === 'tx-hash') {
      const submitRes = await this.fetchImpl(`${this.horizonUrl}/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ tx: txXdr }).toString(),
      });
      if (!submitRes.ok) {
        const errText = await submitRes.text();
        throw new Error(`Direct Horizon submit failed (${submitRes.status}): ${errText}`);
      }
    }

    const payload: X402PaymentPayload = {
      x402Version: 2,
      scheme: req.scheme,
      network: req.network,
      asset: req.asset,
      challengeId: req.challengeId,
      challengeHash: req.challengeHash,
      challengeSignature: req.signature,
      expiresAt: req.expiresAt,
      resource: req.resource,
      amount: req.amount,
      payTo: req.payTo,
      memo: req.memo,
      mode,
      ...(mode === 'tx-envelope' ? { txXdr } : { txHash }),
    };

    return {
      headerValue: encodeBase64Json(payload),
      payload,
      txHash,
    };
  }

  async callPaidRest<T = unknown>(
    path: string,
    body: Record<string, unknown>,
    mode: 'tx-envelope' | 'tx-hash' = this.settlementMode
  ): Promise<PaidCallResult<T>> {
    const url = `${this.baseUrl}${path}`;
    const first = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (first.status !== 402) {
      const data = (await first.json()) as T;
      return { status: first.status, data, receipt: null, challenge: null, paymentHeader: null };
    }

    const challengeHeader = first.headers.get('PAYMENT-REQUIRED');
    const challengeEnvelope = challengeHeader
      ? decodeBase64Json<X402ChallengeEnvelope>(challengeHeader)
      : ((await first.json()) as X402ChallengeEnvelope);

    const requirement = this.selectQuote(challengeEnvelope);
    const { headerValue } = await this.buildSignedPaymentPayload(requirement, mode);

    const second = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'PAYMENT-SIGNATURE': headerValue,
      },
      body: JSON.stringify(body),
    });

    const receiptHeader = second.headers.get('PAYMENT-RESPONSE');
    const receipt = receiptHeader
      ? decodeBase64Json<X402SettlementReceipt>(receiptHeader)
      : null;

    if (second.ok && receipt) {
      this.sessionSpentStroops += BigInt(receipt.amountStroops);
      this.history.push(receipt);
    }

    const data = (await second.json()) as T;
    return {
      status: second.status,
      data,
      receipt,
      challenge: requirement,
      paymentHeader: headerValue,
    };
  }

  async callMcpTool<T = unknown>(
    toolName: string,
    args: Record<string, unknown>,
    mode: 'tx-envelope' | 'tx-hash' = this.settlementMode
  ): Promise<PaidCallResult<T>> {
    const rpcBody = (paymentHeader?: string) =>
      this.fetchImpl(`${this.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(paymentHeader ? { 'PAYMENT-SIGNATURE': paymentHeader } : {}),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: args,
          },
        }),
      });

    const first = await rpcBody();
    const challengeHeader = first.headers.get('PAYMENT-REQUIRED');
    const firstJson = (await first.json()) as Record<string, unknown>;

    if (!challengeHeader) {
      return {
        status: first.status,
        data: firstJson as T,
        receipt: null,
        challenge: null,
        paymentHeader: null,
      };
    }

    const challengeEnvelope = decodeBase64Json<X402ChallengeEnvelope>(challengeHeader);
    const requirement = this.selectQuote(challengeEnvelope);

    const { headerValue } = await this.buildSignedPaymentPayload(requirement, mode);
    const second = await rpcBody(headerValue);
    const receiptHeader = second.headers.get('PAYMENT-RESPONSE');
    const receipt = receiptHeader
      ? decodeBase64Json<X402SettlementReceipt>(receiptHeader)
      : null;

    if (second.ok && receipt) {
      this.sessionSpentStroops += BigInt(receipt.amountStroops);
      this.history.push(receipt);
    }

    const secondJson = (await second.json()) as T;
    return {
      status: second.status,
      data: secondJson,
      receipt,
      challenge: requirement,
      paymentHeader: headerValue,
    };
  }
}
