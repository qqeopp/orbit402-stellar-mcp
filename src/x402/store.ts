import type { ReplayStore, X402SettlementReceipt } from '../types.js';

const RECENT_KEY = 'orbit402:receipts:recent';
const STATS_KEY = 'orbit402:stats';
const SPENT_PREFIX = 'orbit402:spent:';
const MAX_RECENT_RECEIPTS = 25;

interface StoredStats {
  totalSettled: number;
  totalXlmStroops: string;
}

export class KvReplayStore implements ReplayStore {
  constructor(private readonly kv: KVNamespace) {}

  async getSpent(txHash: string): Promise<X402SettlementReceipt | null> {
    const raw = await this.kv.get(`${SPENT_PREFIX}${txHash.toLowerCase()}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as X402SettlementReceipt;
    } catch {
      return null;
    }
  }

  async markSpent(txHash: string, receipt: X402SettlementReceipt): Promise<boolean> {
    const key = `${SPENT_PREFIX}${txHash.toLowerCase()}`;
    const existing = await this.kv.get(key);
    if (existing) {
      return false;
    }
    // Keep spent tx hashes for 30 days to enforce long-term replay protection
    await this.kv.put(key, JSON.stringify(receipt), {
      expirationTtl: 60 * 60 * 24 * 30,
    });

    // Update recent receipt index
    const recent = await this.listRecentReceipts(MAX_RECENT_RECEIPTS);
    const updated = [receipt, ...recent.filter((r) => r.txHash !== receipt.txHash)].slice(
      0,
      MAX_RECENT_RECEIPTS
    );
    await this.kv.put(RECENT_KEY, JSON.stringify(updated));

    // Update aggregate stats
    const stats = await this.getStats();
    const nextStats: StoredStats = {
      totalSettled: stats.totalSettled + 1,
      totalXlmStroops: (BigInt(stats.totalXlmStroops) + BigInt(receipt.amountStroops)).toString(),
    };
    await this.kv.put(STATS_KEY, JSON.stringify(nextStats));
    return true;
  }

  async listRecentReceipts(limit = 15): Promise<X402SettlementReceipt[]> {
    const raw = await this.kv.get(RECENT_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as X402SettlementReceipt[];
      return Array.isArray(parsed) ? parsed.slice(0, limit) : [];
    } catch {
      return [];
    }
  }

  async getStats(): Promise<StoredStats> {
    const raw = await this.kv.get(STATS_KEY);
    if (!raw) {
      return { totalSettled: 0, totalXlmStroops: '0' };
    }
    try {
      const parsed = JSON.parse(raw) as StoredStats;
      return {
        totalSettled: Number(parsed.totalSettled ?? 0),
        totalXlmStroops: String(parsed.totalXlmStroops ?? '0'),
      };
    } catch {
      return { totalSettled: 0, totalXlmStroops: '0' };
    }
  }
}

export class MemoryReplayStore implements ReplayStore {
  private readonly spent = new Map<string, X402SettlementReceipt>();
  private readonly recent: X402SettlementReceipt[] = [];
  private totalStroops = 0n;

  async getSpent(txHash: string): Promise<X402SettlementReceipt | null> {
    return this.spent.get(txHash.toLowerCase()) ?? null;
  }

  async markSpent(txHash: string, receipt: X402SettlementReceipt): Promise<boolean> {
    const key = txHash.toLowerCase();
    if (this.spent.has(key)) {
      return false;
    }
    this.spent.set(key, receipt);
    this.recent.unshift(receipt);
    if (this.recent.length > MAX_RECENT_RECEIPTS) {
      this.recent.length = MAX_RECENT_RECEIPTS;
    }
    this.totalStroops += BigInt(receipt.amountStroops);
    return true;
  }

  async listRecentReceipts(limit = 15): Promise<X402SettlementReceipt[]> {
    return this.recent.slice(0, limit);
  }

  async getStats(): Promise<{ totalSettled: number; totalXlmStroops: string }> {
    return {
      totalSettled: this.spent.size,
      totalXlmStroops: this.totalStroops.toString(),
    };
  }
}
