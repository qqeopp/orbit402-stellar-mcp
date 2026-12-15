import { z } from 'zod';
import type { HorizonClient } from '../stellar/horizon.js';
import { isValidStellarAccount } from '../stellar/xdr-inspector.js';
import { STELLAR_TESTNET_DEFAULTS } from '../config/catalog.js';

export const DexRouteInputSchema = z.object({
  sourceAsset: z.string().trim().min(1).default('XLM'),
  destinationAsset: z
    .string()
    .trim()
    .min(1)
    .default(
      `${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE}:${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER}`
    ),
  amount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,7})?$/, 'Amount must be a positive Stellar decimal string')
    .default('25'),
});

export type DexRouteInput = z.infer<typeof DexRouteInputSchema>;

export interface ParsedAssetParam {
  raw: string;
  type: 'native' | 'credit_alphanum4' | 'credit_alphanum12';
  code?: string;
  issuer?: string;
}

export function parseAssetSpec(spec: string): ParsedAssetParam {
  const trimmed = spec.trim();
  if (trimmed.toUpperCase() === 'XLM' || trimmed.toLowerCase() === 'native') {
    return { raw: 'XLM', type: 'native' };
  }
  const parts = trimmed.split(':');
  if (parts.length !== 2) {
    throw new Error(`Invalid asset format "${spec}". Expected "XLM" or "CODE:ISSUER"`);
  }
  const [code, issuer] = parts as [string, string];
  if (!/^[A-Za-z0-9]{1,12}$/.test(code)) {
    throw new Error(`Invalid asset code "${code}"`);
  }
  if (!isValidStellarAccount(issuer)) {
    throw new Error(`Invalid Stellar issuer address "${issuer}"`);
  }
  return {
    raw: `${code}:${issuer}`,
    type: code.length <= 4 ? 'credit_alphanum4' : 'credit_alphanum12',
    code,
    issuer,
  };
}

function appendAssetParams(
  params: URLSearchParams,
  prefix: string,
  asset: ParsedAssetParam
): void {
  params.set(`${prefix}_asset_type`, asset.type);
  if (asset.type !== 'native' && asset.code && asset.issuer) {
    params.set(`${prefix}_asset_code`, asset.code);
    params.set(`${prefix}_asset_issuer`, asset.issuer);
  }
}

function formatHopAsset(a: {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
}): string {
  if (a.asset_type === 'native') return 'XLM';
  return `${a.asset_code ?? '?'}:${(a.asset_issuer ?? '').slice(0, 6)}...`;
}

export async function runDexRouteOptimizer(
  rawInput: unknown,
  horizon: HorizonClient
) {
  const input = DexRouteInputSchema.parse(rawInput ?? {});
  const src = parseAssetSpec(input.sourceAsset);
  const dst = parseAssetSpec(input.destinationAsset);
  const amountNum = Number(input.amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    throw new Error('Amount must be greater than zero');
  }
  if (src.raw === dst.raw) {
    throw new Error('sourceAsset and destinationAsset must be different');
  }

  // Build orderbook query: selling=src, buying=dst
  const obParams = new URLSearchParams({ limit: '10' });
  appendAssetParams(obParams, 'selling', src);
  appendAssetParams(obParams, 'buying', dst);

  // Build strict-send path-finding query
  const pathParams = new URLSearchParams({
    source_amount: input.amount,
    destination_assets: dst.type === 'native' ? 'native' : `${dst.code}:${dst.issuer}`,
  });
  appendAssetParams(pathParams, 'source', src);

  const [orderbook, strictSendPaths] = await Promise.all([
    horizon.getOrderBook(obParams),
    horizon.findStrictSendPaths(pathParams),
  ]);

  const bestBid = orderbook.bids[0] ? Number(orderbook.bids[0].price) : null;
  const bestAsk = orderbook.asks[0] ? Number(orderbook.asks[0].price) : null;
  const midPrice =
    bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : bestBid ?? bestAsk;
  const spreadBps =
    bestBid !== null && bestAsk !== null && midPrice && midPrice > 0
      ? Number((((bestAsk - bestBid) / midPrice) * 10_000).toFixed(2))
      : null;

  // Simulate direct orderbook fill against bids (selling src -> receiving dst)
  let remainingSrc = amountNum;
  let directDstOut = 0;
  for (const bid of orderbook.bids) {
    if (remainingSrc <= 0) break;
    const bidPrice = Number(bid.price); // dst per 1 src
    const bidDstAvailable = Number(bid.amount);
    if (bidPrice <= 0 || bidDstAvailable <= 0) continue;
    const maxSrcForLevel = bidDstAvailable / bidPrice;
    const fillSrc = Math.min(remainingSrc, maxSrcForLevel);
    directDstOut += fillSrc * bidPrice;
    remainingSrc -= fillSrc;
  }
  const directFullyFilled = remainingSrc <= 1e-7 && directDstOut > 0;
  const directEffectivePrice = directDstOut > 0 ? directDstOut / (amountNum - remainingSrc) : null;
  const directSlippageBps =
    directEffectivePrice !== null && bestBid !== null && bestBid > 0
      ? Number((((bestBid - directEffectivePrice) / bestBid) * 10_000).toFixed(2))
      : null;

  const rankedPaths = strictSendPaths
    .map((p) => {
      const destAmt = Number(p.destination_amount);
      const effectiveRate = destAmt / amountNum;
      return {
        destinationAmount: p.destination_amount,
        effectiveRate: Number(effectiveRate.toFixed(7)),
        hopCount: p.path.length,
        hops: [src.raw, ...p.path.map(formatHopAsset), dst.raw],
        rawPath: p.path,
      };
    })
    .sort((a, b) => Number(b.destinationAmount) - Number(a.destinationAmount));

  const bestPath = rankedPaths[0] ?? null;

  let recommendation: string;
  if (bestPath && (!directFullyFilled || Number(bestPath.destinationAmount) >= directDstOut)) {
    recommendation = `Use Stellar pathPaymentStrictSend via ${bestPath.hops.join(' -> ')} for ~${bestPath.destinationAmount} ${dst.code ?? 'XLM'} (effective rate ${bestPath.effectiveRate}).`;
  } else if (directFullyFilled) {
    recommendation = `Direct SDEX orderbook fill yields ~${directDstOut.toFixed(7)} ${dst.code ?? 'XLM'} (slippage ${directSlippageBps ?? 0} bps).`;
  } else {
    recommendation =
      'Thin Testnet liquidity for this pair; inspect top-of-book depth or seed a Testnet SDEX offer before executing large size.';
  }

  return {
    pair: {
      sourceAsset: src.raw,
      destinationAsset: dst.raw,
      sourceAmount: input.amount,
    },
    orderbookSummary: {
      bestBid: bestBid !== null ? Number(bestBid.toFixed(7)) : null,
      bestAsk: bestAsk !== null ? Number(bestAsk.toFixed(7)) : null,
      midPrice: midPrice !== null ? Number(midPrice.toFixed(7)) : null,
      spreadBps,
      bidLevels: orderbook.bids.length,
      askLevels: orderbook.asks.length,
      topBids: orderbook.bids.slice(0, 5).map((b) => ({ price: b.price, amount: b.amount })),
      topAsks: orderbook.asks.slice(0, 5).map((a) => ({ price: a.price, amount: a.amount })),
      directOrderbookSimulation: {
        fullyFilled: directFullyFilled,
        estimatedOutput: Number(directDstOut.toFixed(7)),
        effectiveRate: directEffectivePrice !== null ? Number(directEffectivePrice.toFixed(7)) : null,
        slippageBps: directSlippageBps,
      },
    },
    strictSendRoutes: rankedPaths.slice(0, 5),
    optimalRoute: bestPath,
    recommendation,
    analyzedAt: new Date().toISOString(),
  };
}
