import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Env, McpJsonRpcRequest, ReplayStore } from './types.js';
import {
  STELLAR_TESTNET_DEFAULTS,
  TOOL_CATALOG,
  findToolById,
} from './config/catalog.js';
import { StellarHorizonClient, type HorizonClient } from './stellar/horizon.js';
import { StellarSorobanClient, type SorobanClient } from './stellar/soroban.js';
import {
  getEscrowContractId,
  queryEscrowBudget,
  queryEscrowReceipt,
  queryEscrowStats,
} from './stellar/escrow.js';
import { isValidStellarAccount } from './stellar/xdr-inspector.js';
import { KvReplayStore, MemoryReplayStore } from './x402/store.js';
import { extractPaymentHeader, x402Guard, type AppVariables } from './x402/middleware.js';
import { buildPricingCatalogPayload, executeToolById } from './tools/registry.js';
import { handleMcpJsonRpc, MCP_PROTOCOL_VERSION } from './mcp/server.js';
import { renderPlaygroundHtml } from './ui/playground.js';
import { BROWSER_WALLET_JS } from './ui/browser-bundle.generated.js';

export interface CreateAppOverrides {
  horizon?: HorizonClient;
  soroban?: SorobanClient;
  replayStore?: ReplayStore;
}

const fallbackMemoryStore = new MemoryReplayStore();

export function createApp(overrides: CreateAppOverrides = {}) {
  const app = new Hono<{
    Bindings: Env;
    Variables: AppVariables;
  }>();

  app.onError((err, c) => {
    console.error('[Orbit402 Error]', err);
    return c.json(
      {
        error: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Unexpected server error',
      },
      500
    );
  });

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: [
        'Content-Type',
        'PAYMENT-SIGNATURE',
        'X-PAYMENT',
        'Mcp-Session-Id',
        'MCP-Protocol-Version',
      ],
      exposeHeaders: [
        'PAYMENT-REQUIRED',
        'X-PAYMENT-REQUIRED',
        'PAYMENT-RESPONSE',
        'X-PAYMENT-RESPONSE',
      ],
    })
  );

  // Inject Horizon, Soroban, and KV/Memory ReplayStore into every request
  app.use('*', async (c, next) => {
    const horizon =
      overrides.horizon ??
      new StellarHorizonClient(
        c.env.HORIZON_URL || STELLAR_TESTNET_DEFAULTS.HORIZON_URL,
        c.env.FRIENDBOT_URL || STELLAR_TESTNET_DEFAULTS.FRIENDBOT_URL
      );
    const soroban =
      overrides.soroban ??
      new StellarSorobanClient(
        c.env.SOROBAN_RPC_URL || STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL
      );
    const replayStore =
      overrides.replayStore ??
      (c.env.ORBIT402_KV ? new KvReplayStore(c.env.ORBIT402_KV) : fallbackMemoryStore);

    c.set('horizon', horizon);
    c.set('soroban', soroban);
    c.set('replayStore', replayStore);
    await next();
  });

  // 1. Interactive Web Playground & Live Dashboard
  app.get('/', (c) => {
    const origin = c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin;
    return c.html(renderPlaygroundHtml(c.env, origin));
  });

  // Self-contained browser Stellar Testnet + Freighter signer bundle (zero external CDN dependencies)
  app.get('/assets/stellar-wallet.js', (c) => {
    c.header('Content-Type', 'application/javascript; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=3600');
    return c.body(BROWSER_WALLET_JS);
  });

  // 2. Health & Well-Known Discovery Documents (x402 + MCP)
  app.get('/health', (c) => {
    const escrowContractId = getEscrowContractId(c.env);
    return c.json({
      ok: true,
      service: c.env.SERVICE_NAME ?? 'Orbit402 Stellar x402 Gateway & MCP',
      version: '2.0.0',
      network: c.env.CAIP2_NETWORK || STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
      merchantAddress: c.env.MERCHANT_ADDRESS,
      sorobanEscrowContractId: escrowContractId,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/.well-known/x402.json', async (c) => {
    const catalog = await buildPricingCatalogPayload(c.env, c.get('replayStore'));
    return c.json({
      x402Version: 2,
      scheme: 'exact-stellar',
      network: catalog.protocol.network,
      payTo: catalog.merchant.address,
      settlementModes: catalog.protocol.settlementModes,
      supportedAssets: catalog.protocol.supportedAssets,
      sorobanEscrow: catalog.sorobanEscrow,
      resources: TOOL_CATALOG.filter((t) => t.tier === 'paid').map((t) => ({
        id: t.id,
        path: t.restPath,
        mcpTool: t.mcpName,
        method: t.restMethod,
        priceStroops: t.priceStroops,
        priceXlm: t.priceXlm,
        asset: t.assetCode,
        acceptedAssets: t.acceptedAssets,
        description: t.description,
      })),
    });
  });

  app.get('/.well-known/mcp.json', (c) => {
    const origin = c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin;
    const escrowContractId = getEscrowContractId(c.env);
    return c.json({
      name: 'orbit402-stellar-mcp',
      version: '2.0.0',
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      endpoint: `${origin}/mcp`,
      paymentProtocol: 'x402-v2-stellar-testnet',
      sorobanEscrowContractId: escrowContractId,
      tools: TOOL_CATALOG.map((t) => ({
        name: t.mcpName,
        tier: t.tier,
        priceXlm: t.priceXlm,
        acceptedAssets: t.acceptedAssets,
        description: t.description,
      })),
    });
  });

  // 3. Free Public APIs (Catalog, Recent Receipts, Network Pulse, Live Soroban Escrow RPC, Friendbot)
  app.get('/api/catalog', async (c) => {
    const payload = await buildPricingCatalogPayload(c.env, c.get('replayStore'));
    return c.json(payload);
  });

  app.get('/api/receipts', async (c) => {
    const limit = Math.min(25, Math.max(1, Number(c.req.query('limit') ?? '15') || 15));
    const [receipts, stats] = await Promise.all([
      c.get('replayStore').listRecentReceipts(limit),
      c.get('replayStore').getStats(),
    ]);
    return c.json({ stats, receipts });
  });

  app.get('/api/v1/network/pulse', async (c) => {
    const data = await executeToolById(
      'network-pulse',
      {},
      {
        env: c.env,
        horizon: c.get('horizon'),
        soroban: c.get('soroban'),
        store: c.get('replayStore'),
      }
    );
    return c.json(data);
  });

  // Live Soroban Testnet RPC Read Endpoints for orbit402_escrow
  app.get('/api/v1/soroban/stats', async (c) => {
    const limit = Math.min(10, Math.max(1, Number(c.req.query('events') ?? '5') || 5));
    try {
      const data = await queryEscrowStats(c.get('soroban'), c.env, limit);
      return c.json(data);
    } catch (err) {
      return c.json(
        {
          error: 'SOROBAN_RPC_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
        502
      );
    }
  });

  app.get('/api/v1/soroban/receipt/:challengeHash', async (c) => {
    const challengeHash = c.req.param('challengeHash') ?? '';
    try {
      const data = await queryEscrowReceipt(c.get('soroban'), c.env, challengeHash);
      return c.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isBadInput = msg.includes('64-character hex');
      return c.json(
        {
          error: isBadInput ? 'INVALID_CHALLENGE_HASH' : 'SOROBAN_RPC_ERROR',
          message: msg,
        },
        isBadInput ? 400 : 502
      );
    }
  });

  app.get('/api/v1/soroban/budget/:address', async (c) => {
    const address = c.req.param('address') ?? '';
    try {
      const data = await queryEscrowBudget(c.get('soroban'), c.env, address);
      return c.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isBadInput = msg.includes('valid Stellar');
      return c.json(
        {
          error: isBadInput ? 'INVALID_ADDRESS' : 'SOROBAN_RPC_ERROR',
          message: msg,
        },
        isBadInput ? 400 : 502
      );
    }
  });

  // Safe Testnet-only Friendbot funding proxy (eliminates browser CORS issues for judges)
  app.post('/api/testnet/fund', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { address?: string };
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    if (!isValidStellarAccount(address)) {
      return c.json(
        { error: 'INVALID_ADDRESS', message: 'Provide a valid Stellar G... public key' },
        400
      );
    }
    const result = await c.get('horizon').fundWithFriendbot(address);
    if (result.status >= 400) {
      return c.json(
        {
          error: 'FRIENDBOT_ERROR',
          status: result.status,
          message: result.detail ?? 'Friendbot funding failed (account may already be funded)',
        },
        502
      );
    }
    return c.json({
      funded: true,
      address,
      txHash: result.hash ?? null,
      explorerUrl: result.hash
        ? `${STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX}${result.hash}`
        : null,
    });
  });

  // 4. x402-Gated Paid Stellar Intelligence REST Endpoints
  const dexTool = findToolById('dex-route-optimizer')!;
  const inspectTool = findToolById('account-soroban-inspector')!;
  const verifyTxTool = findToolById('tx-receipt-auditor')!;

  app.post(dexTool.restPath, x402Guard(dexTool), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    try {
      const data = await executeToolById(dexTool.id, body, {
        env: c.env,
        horizon: c.get('horizon'),
        soroban: c.get('soroban'),
        store: c.get('replayStore'),
      });
      return c.json({
        tool: dexTool.mcpName,
        paymentReceipt: c.get('x402Receipt'),
        data,
      });
    } catch (err) {
      return c.json(
        {
          error: 'TOOL_VALIDATION_ERROR',
          message: err instanceof Error ? err.message : String(err),
          paymentReceipt: c.get('x402Receipt'),
        },
        400
      );
    }
  });

  app.post(inspectTool.restPath, x402Guard(inspectTool), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    try {
      const data = await executeToolById(inspectTool.id, body, {
        env: c.env,
        horizon: c.get('horizon'),
        soroban: c.get('soroban'),
        store: c.get('replayStore'),
      });
      return c.json({
        tool: inspectTool.mcpName,
        paymentReceipt: c.get('x402Receipt'),
        data,
      });
    } catch (err) {
      return c.json(
        {
          error: 'TOOL_VALIDATION_ERROR',
          message: err instanceof Error ? err.message : String(err),
          paymentReceipt: c.get('x402Receipt'),
        },
        400
      );
    }
  });

  app.post(verifyTxTool.restPath, x402Guard(verifyTxTool), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    try {
      const data = await executeToolById(verifyTxTool.id, body, {
        env: c.env,
        horizon: c.get('horizon'),
        soroban: c.get('soroban'),
        store: c.get('replayStore'),
      });
      return c.json({
        tool: verifyTxTool.mcpName,
        paymentReceipt: c.get('x402Receipt'),
        data,
      });
    } catch (err) {
      return c.json(
        {
          error: 'TOOL_VALIDATION_ERROR',
          message: err instanceof Error ? err.message : String(err),
          paymentReceipt: c.get('x402Receipt'),
        },
        400
      );
    }
  });

  // 5. Streamable HTTP Remote MCP Endpoint (/mcp)
  app.get('/mcp', (c) => {
    const origin = c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin;
    return c.json({
      name: 'orbit402-stellar-mcp',
      version: '2.0.0',
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      endpoint: `${origin}/mcp`,
      usage:
        'POST JSON-RPC 2.0 messages (initialize, tools/list, tools/call, resources/list, resources/read) to this URL.',
    });
  });

  app.post('/mcp', async (c) => {
    let body: McpJsonRpcRequest;
    try {
      body = (await c.req.json()) as McpJsonRpcRequest;
    } catch {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: invalid JSON body' },
        },
        400
      );
    }

    const out = await handleMcpJsonRpc(body, {
      env: c.env,
      horizon: c.get('horizon'),
      soroban: c.get('soroban'),
      store: c.get('replayStore'),
      paymentHeader: extractPaymentHeader(c),
    });

    for (const [k, v] of Object.entries(out.headers)) {
      c.header(k, v);
    }
    if (out.body === null) {
      return c.body(null, out.status as 202);
    }
    return c.json(out.body, out.status as 200 | 400);
  });

  return app;
}

const app = createApp();
export default app;
