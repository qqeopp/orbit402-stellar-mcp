import type {
  Env,
  McpJsonRpcRequest,
  McpJsonRpcResponse,
  ReplayStore,
  X402PaymentPayload,
  X402SettlementReceipt,
} from '../types.js';
import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import { TOOL_CATALOG, findToolByMcpName } from '../config/catalog.js';
import { getEscrowContractId, queryEscrowStats } from '../stellar/escrow.js';
import {
  createPaymentChallenge,
  encodeBase64Json,
  parsePaymentHeader,
} from '../x402/challenge.js';
import { verifyAndSettleX402Payment } from '../x402/verifier.js';
import { buildPricingCatalogPayload, executeToolById } from '../tools/registry.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface McpHandleContext {
  env: Env;
  horizon: HorizonClient;
  soroban: SorobanClient;
  store: ReplayStore;
  paymentHeader: string | null;
}

export interface McpHandleOutput {
  status: number;
  body: McpJsonRpcResponse | null;
  headers: Record<string, string>;
}

function rpcOk(id: string | number | null, result: unknown): McpJsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function rpcErr(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
): McpJsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

function extractMcpPayment(
  params: Record<string, unknown>,
  paymentHeader: string | null
): { rawHeader?: string; rawObj?: X402PaymentPayload } | null {
  if (paymentHeader) {
    return { rawHeader: paymentHeader };
  }
  const meta = params._meta as Record<string, unknown> | undefined;
  const metaPayment = meta?.['x402/payment'] ?? meta?.x402Payment;
  if (typeof metaPayment === 'string') {
    return { rawHeader: metaPayment };
  }
  if (metaPayment && typeof metaPayment === 'object') {
    return { rawHeader: JSON.stringify(metaPayment) };
  }
  const args = params.arguments as Record<string, unknown> | undefined;
  const argProof = args?.paymentProof;
  if (typeof argProof === 'string') {
    return { rawHeader: argProof };
  }
  if (argProof && typeof argProof === 'object') {
    return { rawHeader: JSON.stringify(argProof) };
  }
  return null;
}

export async function handleMcpJsonRpc(
  req: McpJsonRpcRequest,
  ctx: McpHandleContext
): Promise<McpHandleOutput> {
  const id = req.id ?? null;
  const headers: Record<string, string> = {};

  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      status: 400,
      body: rpcErr(id, -32600, 'Invalid JSON-RPC 2.0 request'),
      headers,
    };
  }

  // Notifications have no id and expect 202 Accepted with empty body
  if (req.method === 'notifications/initialized' || req.method.startsWith('notifications/')) {
    return { status: 202, body: null, headers };
  }

  switch (req.method) {
    case 'initialize': {
      const escrowId = getEscrowContractId(ctx.env);
      return {
        status: 200,
        body: rpcOk(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'orbit402-stellar-mcp',
            version: '2.0.1',
          },
          instructions:
            `Orbit402 is an x402-monetized Stellar Testnet MCP server supporting multi-asset settlement (XLM & Testnet USDC SAC)` +
            (escrowId ? ` and Soroban orbit402_escrow (${escrowId})` : '') +
            `. Free tools: orbit_pricing_catalog, orbit_network_pulse, stellar_soroban_x402_receipt. Paid tools require a Stellar Testnet x402 payment via PAYMENT-SIGNATURE header, _meta["x402/payment"], or arguments.paymentProof.`,
        }),
        headers,
      };
    }

    case 'ping': {
      return { status: 200, body: rpcOk(id, {}), headers };
    }

    case 'tools/list': {
      const escrowId = getEscrowContractId(ctx.env);
      const tools = TOOL_CATALOG.map((t) => {
        const schemaProps = {
          ...((t.inputSchema.properties as Record<string, unknown> | undefined) ?? {}),
        };
        if (t.tier === 'paid') {
          schemaProps.paymentProof = {
            type: 'string',
            description:
              'Optional base64-encoded JSON x402 payment payload (can also be sent in PAYMENT-SIGNATURE HTTP header or _meta["x402/payment"]). Supports XLM, Testnet USDC, and Soroban orbit402_escrow settlement. Omit on first call to receive an x402 quote.',
          };
        }
        const multiPriceLabel =
          t.acceptedAssets.length > 0
            ? t.acceptedAssets.map((a) => `${a.amountDecimal} ${a.assetCode}`).join(' / ')
            : `${t.priceXlm} ${t.assetCode}`;
        return {
          name: t.mcpName,
          description:
            t.tier === 'paid'
              ? `[x402 Paid: ${multiPriceLabel} on Stellar Testnet] ${t.description}`
              : `[Free] ${t.description}`,
          inputSchema: {
            type: 'object',
            ...t.inputSchema,
            properties: schemaProps,
          },
          annotations: {
            readOnlyHint: true,
            openWorldHint: true,
            x402Pricing: {
              tier: t.tier,
              priceXlm: t.priceXlm,
              priceStroops: t.priceStroops,
              asset: t.assetCode,
              acceptedAssets: t.acceptedAssets,
              network: ctx.env.CAIP2_NETWORK,
              ...(escrowId ? { sorobanEscrowContractId: escrowId } : {}),
            },
          },
        };
      });
      return { status: 200, body: rpcOk(id, { tools }), headers };
    }

    case 'resources/list': {
      return {
        status: 200,
        body: rpcOk(id, {
          resources: [
            {
              uri: 'orbit402://catalog',
              name: 'Orbit402 Multi-Asset Pricing & Discovery Catalog',
              mimeType: 'application/json',
              description:
                'Live x402 multi-asset tool catalog (XLM + Testnet USDC SAC), Soroban escrow contract ID, and stats.',
            },
            {
              uri: 'orbit402://receipts/recent',
              name: 'Recent Verified Stellar Testnet x402 Receipts',
              mimeType: 'application/json',
              description: 'Latest on-chain Stellar Testnet settlements verified by Orbit402.',
            },
            {
              uri: 'orbit402://soroban/escrow',
              name: 'Live Soroban orbit402_escrow On-Chain Stats & Events',
              mimeType: 'application/json',
              description:
                'Real-time Soroban Testnet RPC state from orbit402_escrow (total_calls, total_volume, contract events).',
            },
          ],
        }),
        headers,
      };
    }

    case 'resources/read': {
      const uri = typeof req.params?.uri === 'string' ? req.params.uri : '';
      if (uri === 'orbit402://catalog') {
        const data = await buildPricingCatalogPayload(ctx.env, ctx.store);
        return {
          status: 200,
          body: rpcOk(id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(data, null, 2),
              },
            ],
          }),
          headers,
        };
      }
      if (uri === 'orbit402://receipts/recent') {
        const receipts = await ctx.store.listRecentReceipts(15);
        return {
          status: 200,
          body: rpcOk(id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify({ receipts }, null, 2),
              },
            ],
          }),
          headers,
        };
      }
      if (uri === 'orbit402://soroban/escrow') {
        const escrowStats = await queryEscrowStats(ctx.soroban, ctx.env, 5);
        return {
          status: 200,
          body: rpcOk(id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(escrowStats, null, 2),
              },
            ],
          }),
          headers,
        };
      }
      return {
        status: 200,
        body: rpcErr(id, -32602, `Unknown resource URI: ${uri}`),
        headers,
      };
    }

    case 'tools/call': {
      const params = req.params ?? {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      const tool = findToolByMcpName(toolName);
      if (!tool) {
        return {
          status: 200,
          body: rpcErr(id, -32602, `Unknown MCP tool: ${toolName}`),
          headers,
        };
      }

      const rawArgs = (params.arguments as Record<string, unknown> | undefined) ?? {};
      const toolArgs: Record<string, unknown> = { ...rawArgs };
      delete toolArgs.paymentProof;

      const mcpResource = `mcp://tool/${tool.mcpName}`;
      let receipt: X402SettlementReceipt | undefined;

      if (tool.tier === 'paid') {
        const extracted = extractMcpPayment(params, ctx.paymentHeader);
        if (!extracted?.rawHeader) {
          const challenge = await createPaymentChallenge(ctx.env, tool, mcpResource);
          const encoded = encodeBase64Json(challenge);
          headers['PAYMENT-REQUIRED'] = encoded;
          return {
            status: 200,
            body: rpcOk(id, {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      status: 402,
                      code: 'PAYMENT_REQUIRED',
                      message: `Tool "${tool.mcpName}" requires ${tool.acceptedAssets.map((a) => `${a.amountDecimal} ${a.assetCode}`).join(' or ')} on ${ctx.env.CAIP2_NETWORK}. Pay with memo "${challenge.accepts[0]?.memo}" (or via Soroban orbit402_escrow) and retry with arguments.paymentProof, _meta["x402/payment"], or PAYMENT-SIGNATURE header.`,
                      x402: challenge,
                    },
                    null,
                    2
                  ),
                },
              ],
              _meta: {
                'x402/paymentRequired': challenge,
              },
            }),
            headers,
          };
        }

        let payload: X402PaymentPayload;
        try {
          payload = parsePaymentHeader(extracted.rawHeader);
        } catch (err) {
          return {
            status: 200,
            body: rpcOk(id, {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      status: 400,
                      code: 'MALFORMED_PAYMENT',
                      message: err instanceof Error ? err.message : 'Invalid payment payload',
                    },
                    null,
                    2
                  ),
                },
              ],
            }),
            headers,
          };
        }

        const outcome = await verifyAndSettleX402Payment({
          env: ctx.env,
          tool,
          expectedResource: mcpResource,
          payload,
          horizon: ctx.horizon,
          soroban: ctx.soroban,
          store: ctx.store,
        });

        if (!outcome.ok) {
          const freshChallenge =
            outcome.error.status === 402
              ? await createPaymentChallenge(ctx.env, tool, mcpResource)
              : undefined;
          if (freshChallenge) {
            headers['PAYMENT-REQUIRED'] = encodeBase64Json(freshChallenge);
          }
          return {
            status: 200,
            body: rpcOk(id, {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      status: outcome.error.status,
                      code: outcome.error.code,
                      message: outcome.error.message,
                      ...(freshChallenge ? { x402: freshChallenge } : {}),
                    },
                    null,
                    2
                  ),
                },
              ],
            }),
            headers,
          };
        }

        receipt = outcome.receipt;
        const encodedReceipt = encodeBase64Json(receipt);
        headers['PAYMENT-RESPONSE'] = encodedReceipt;
      }

      try {
        const resultData = await executeToolById(tool.id, toolArgs, {
          env: ctx.env,
          horizon: ctx.horizon,
          soroban: ctx.soroban,
          store: ctx.store,
        });

        return {
          status: 200,
          body: rpcOk(id, {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    tool: tool.mcpName,
                    ...(receipt ? { paymentReceipt: receipt } : {}),
                    data: resultData,
                  },
                  null,
                  2
                ),
              },
            ],
            ...(receipt ? { _meta: { 'x402/paymentResponse': receipt } } : {}),
          }),
          headers,
        };
      } catch (err) {
        return {
          status: 200,
          body: rpcOk(id, {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    error: 'TOOL_EXECUTION_ERROR',
                    message: err instanceof Error ? err.message : String(err),
                    ...(receipt ? { paymentReceipt: receipt } : {}),
                  },
                  null,
                  2
                ),
              },
            ],
          }),
          headers,
        };
      }
    }

    default:
      return {
        status: 200,
        body: rpcErr(id, -32601, `Method not found: ${req.method}`),
        headers,
      };
  }
}
