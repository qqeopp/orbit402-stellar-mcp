export interface SorobanHealthResult {
  status: string;
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow: number;
  latestLedgerCloseTime?: string;
}

export interface SorobanLedgerEntryResult {
  key: string;
  xdr: string;
  lastModifiedLedgerSeq?: number;
  liveUntilLedgerSeq?: number;
}

export interface SorobanEventRecord {
  id: string;
  type: string;
  ledger: number;
  ledgerClosedAt: string;
  contractId: string;
  topic?: string[];
  value?: string;
  txHash?: string;
}

export interface SorobanSimulateResult {
  latestLedger: number;
  error?: string;
  results?: Array<{
    xdr?: string;
    auth?: string[];
  }>;
  minResourceFee?: string;
}

export interface SorobanTransactionResult {
  status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
  latestLedger: number;
  ledger?: number;
  createdAt?: string | number;
  txHash?: string;
  envelopeXdr?: string;
  resultXdr?: string;
  resultMetaXdr?: string;
}

export interface SorobanClient {
  getHealth(): Promise<SorobanHealthResult>;
  getLedgerEntries(keysBase64: string[]): Promise<{
    entries: SorobanLedgerEntryResult[];
    latestLedger: number;
  }>;
  getContractEvents(
    contractId: string,
    startLedger: number,
    limit?: number
  ): Promise<{ events: SorobanEventRecord[]; latestLedger: number }>;
  simulateTransaction(transactionXdr: string): Promise<SorobanSimulateResult>;
  getTransaction(txHash: string): Promise<SorobanTransactionResult>;
}

export class StellarSorobanClient implements SorobanClient {
  constructor(
    private readonly rpcUrl: string,
    private readonly fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init)
  ) {}

  private async rpc<T>(method: string, params?: unknown): Promise<T> {
    const fn = this.fetchImpl;
    const res = await fn(this.rpcUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        ...(params !== undefined ? { params } : {}),
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Soroban RPC ${method} HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    const payload = (await res.json()) as {
      result?: T;
      error?: { code: number; message: string };
    };
    if (payload.error) {
      throw new Error(`Soroban RPC ${method} error ${payload.error.code}: ${payload.error.message}`);
    }
    if (payload.result === undefined) {
      throw new Error(`Soroban RPC ${method} returned empty result`);
    }
    return payload.result;
  }

  async getHealth(): Promise<SorobanHealthResult> {
    return this.rpc<SorobanHealthResult>('getHealth');
  }

  async getLedgerEntries(keysBase64: string[]): Promise<{
    entries: SorobanLedgerEntryResult[];
    latestLedger: number;
  }> {
    const result = await this.rpc<{
      entries?: SorobanLedgerEntryResult[];
      latestLedger: number;
    }>('getLedgerEntries', { keys: keysBase64 });
    return {
      entries: result.entries ?? [],
      latestLedger: result.latestLedger,
    };
  }

  async getContractEvents(
    contractId: string,
    startLedger: number,
    limit = 5
  ): Promise<{ events: SorobanEventRecord[]; latestLedger: number }> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 10);
    const result = await this.rpc<{
      events?: SorobanEventRecord[];
      latestLedger: number;
    }>('getEvents', {
      startLedger,
      filters: [
        {
          type: 'contract',
          contractIds: [contractId],
        },
      ],
      pagination: { limit: safeLimit },
    });
    return {
      events: result.events ?? [],
      latestLedger: result.latestLedger,
    };
  }

  async simulateTransaction(transactionXdr: string): Promise<SorobanSimulateResult> {
    return this.rpc<SorobanSimulateResult>('simulateTransaction', {
      transaction: transactionXdr,
    });
  }

  async getTransaction(txHash: string): Promise<SorobanTransactionResult> {
    return this.rpc<SorobanTransactionResult>('getTransaction', {
      hash: txHash,
    });
  }
}
