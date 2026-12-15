export interface HorizonTransactionRecord {
  id: string;
  hash: string;
  ledger: number;
  created_at: string;
  source_account: string;
  successful: boolean;
  fee_charged: string;
  max_fee: string;
  operation_count: number;
  memo_type: string;
  memo?: string;
  envelope_xdr?: string;
}

export interface HorizonOperationRecord {
  id: string;
  type: string;
  transaction_successful: boolean;
  source_account: string;
  from?: string;
  to?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
  starting_balance?: string;
  account?: string;
  funder?: string;
  created_at: string;
}

export interface HorizonAccountRecord {
  id: string;
  account_id: string;
  sequence: string;
  subentry_count: number;
  num_sponsoring: number;
  num_sponsored: number;
  thresholds: {
    low_threshold: number;
    med_threshold: number;
    high_threshold: number;
  };
  flags: {
    auth_required: boolean;
    auth_revocable: boolean;
    auth_immutable: boolean;
    auth_clawback_enabled: boolean;
  };
  balances: Array<{
    balance: string;
    limit?: string;
    buying_liabilities?: string;
    selling_liabilities?: string;
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
  }>;
  signers: Array<{
    weight: number;
    key: string;
    type: string;
  }>;
}

export interface HorizonOrderBookRecord {
  bids: Array<{ price: string; amount: string; price_r: { n: number; d: number } }>;
  asks: Array<{ price: string; amount: string; price_r: { n: number; d: number } }>;
  base: { asset_type: string; asset_code?: string; asset_issuer?: string };
  counter: { asset_type: string; asset_code?: string; asset_issuer?: string };
}

export interface HorizonPathRecord {
  source_asset_type: string;
  source_asset_code?: string;
  source_asset_issuer?: string;
  source_amount: string;
  destination_asset_type: string;
  destination_asset_code?: string;
  destination_asset_issuer?: string;
  destination_amount: string;
  path: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string }>;
}

export interface HorizonLedgerRecord {
  sequence: number;
  hash: string;
  closed_at: string;
  successful_transaction_count: number;
  failed_transaction_count: number;
  operation_count: number;
  base_fee_in_stroops: number;
  base_reserve_in_stroops: number;
  protocol_version: number;
}

export interface HorizonSubmitResponse {
  hash: string;
  ledger: number;
  successful: boolean;
  created_at?: string;
  envelope_xdr?: string;
  result_xdr?: string;
}

export interface HorizonClient {
  getLatestLedger(): Promise<HorizonLedgerRecord>;
  getTransaction(hash: string): Promise<HorizonTransactionRecord | null>;
  getTransactionOperations(hash: string): Promise<HorizonOperationRecord[]>;
  getTransactionEffects(hash: string): Promise<Array<Record<string, unknown>>>;
  submitTransaction(txXdr: string): Promise<HorizonSubmitResponse>;
  getAccount(accountId: string): Promise<HorizonAccountRecord | null>;
  getAccountTransactions(
    accountId: string,
    limit?: number
  ): Promise<HorizonTransactionRecord[]>;
  getOrderBook(params: URLSearchParams): Promise<HorizonOrderBookRecord>;
  findStrictSendPaths(params: URLSearchParams): Promise<HorizonPathRecord[]>;
  fundWithFriendbot(accountId: string): Promise<{ hash?: string; status: number; detail?: string }>;
}

export class StellarHorizonClient implements HorizonClient {
  constructor(
    private readonly horizonUrl: string,
    private readonly friendbotUrl: string = 'https://friendbot.stellar.org',
    private readonly fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init)
  ) {}

  private doFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const fn = this.fetchImpl;
    return fn(input, init);
  }

  private base(): string {
    return this.horizonUrl.replace(/\/+$/, '');
  }

  private async getJson<T>(path: string, allow404 = false): Promise<T | null> {
    const res = await this.doFetch(`${this.base()}${path}`, {
      headers: { Accept: 'application/json' },
    });
    if (allow404 && res.status === 404) {
      return null;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Horizon GET ${path} failed (${res.status}): ${body.slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  async getLatestLedger(): Promise<HorizonLedgerRecord> {
    const data = await this.getJson<{ _embedded: { records: HorizonLedgerRecord[] } }>(
      '/ledgers?order=desc&limit=1'
    );
    const ledger = data?._embedded?.records?.[0];
    if (!ledger) {
      throw new Error('Horizon returned no ledgers');
    }
    return ledger;
  }

  async getTransaction(hash: string): Promise<HorizonTransactionRecord | null> {
    return this.getJson<HorizonTransactionRecord>(
      `/transactions/${encodeURIComponent(hash)}`,
      true
    );
  }

  async getTransactionOperations(hash: string): Promise<HorizonOperationRecord[]> {
    const data = await this.getJson<{ _embedded: { records: HorizonOperationRecord[] } }>(
      `/transactions/${encodeURIComponent(hash)}/operations?limit=50`,
      true
    );
    return data?._embedded?.records ?? [];
  }

  async getTransactionEffects(hash: string): Promise<Array<Record<string, unknown>>> {
    const data = await this.getJson<{ _embedded: { records: Array<Record<string, unknown>> } }>(
      `/transactions/${encodeURIComponent(hash)}/effects?limit=30`,
      true
    );
    return data?._embedded?.records ?? [];
  }

  async submitTransaction(txXdr: string): Promise<HorizonSubmitResponse> {
    const body = new URLSearchParams({ tx: txXdr });
    const res = await this.doFetch(`${this.base()}/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // non-JSON error
    }
    if (!res.ok) {
      const extras = parsed.extras as Record<string, unknown> | undefined;
      const resultCodes = extras?.result_codes
        ? JSON.stringify(extras.result_codes)
        : text.slice(0, 250);
      throw new Error(`Horizon tx submission failed (${res.status}): ${resultCodes}`);
    }
    return {
      hash: String(parsed.hash ?? ''),
      ledger: Number(parsed.ledger ?? 0),
      successful: parsed.successful !== false,
      created_at: typeof parsed.created_at === 'string' ? parsed.created_at : undefined,
      envelope_xdr: typeof parsed.envelope_xdr === 'string' ? parsed.envelope_xdr : undefined,
      result_xdr: typeof parsed.result_xdr === 'string' ? parsed.result_xdr : undefined,
    };
  }

  async getAccount(accountId: string): Promise<HorizonAccountRecord | null> {
    return this.getJson<HorizonAccountRecord>(
      `/accounts/${encodeURIComponent(accountId)}`,
      true
    );
  }

  async getAccountTransactions(
    accountId: string,
    limit = 5
  ): Promise<HorizonTransactionRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 10);
    const data = await this.getJson<{ _embedded: { records: HorizonTransactionRecord[] } }>(
      `/accounts/${encodeURIComponent(accountId)}/transactions?order=desc&limit=${safeLimit}`,
      true
    );
    return data?._embedded?.records ?? [];
  }

  async getOrderBook(params: URLSearchParams): Promise<HorizonOrderBookRecord> {
    const data = await this.getJson<HorizonOrderBookRecord>(`/order_book?${params.toString()}`);
    if (!data) {
      throw new Error('Failed to retrieve order book');
    }
    return data;
  }

  async findStrictSendPaths(params: URLSearchParams): Promise<HorizonPathRecord[]> {
    const data = await this.getJson<{ _embedded: { records: HorizonPathRecord[] } }>(
      `/paths/strict-send?${params.toString()}`
    );
    return data?._embedded?.records ?? [];
  }

  async fundWithFriendbot(
    accountId: string
  ): Promise<{ hash?: string; status: number; detail?: string }> {
    const url = `${this.friendbotUrl.replace(/\/+$/, '')}/?addr=${encodeURIComponent(accountId)}`;
    const res = await this.doFetch(url, { headers: { Accept: 'application/json' } });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      status: res.status,
      hash: typeof data.hash === 'string' ? data.hash : undefined,
      detail: typeof data.detail === 'string' ? data.detail : undefined,
    };
  }
}
