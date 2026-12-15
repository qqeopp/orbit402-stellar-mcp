# AGENTS.md — Orbit402 Execution & Evaluation Guide

This file gives AI coding assistants, automated evaluation pipelines, and hackathon judges immediate context to build, test, inspect, and run **Orbit402** (`orbit402-stellar-mcp`).

## Project Overview

- **Name:** Orbit402 — Stellar Testnet x402 AI Agent Payment Gateway & Remote MCP Server
- **Runtime:** TypeScript + Hono on Cloudflare Workers (`nodejs_compat`), Cloudflare KV (`ORBIT402_KV`)
- **Stellar SDK:** Official `@stellar/stellar-sdk` v15 (pure-JS XDR, Horizon Testnet REST + Soroban Testnet JSON-RPC)
- **Network:** Stellar Testnet (`CAIP-2: stellar:testnet`, Passphrase: `Test SDF Network ; September 2015`)
- **Live URL:** `https://orbit402-stellar-mcp.uulltcy.workers.dev`
- **Public Merchant Treasury:** `GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63` (no server private keys stored anywhere)

## Exact Commands

```bash
# 1. Install dependencies
npm install

# 2. Build client bundle + run full unit & integration test suite (18 tests)
npm test

# 3. Strict TypeScript type check
npm run typecheck

# 4. Run real end-to-end Stellar Testnet transactions against the live deployed Worker
npm run demo:testnet

# 5. Start local Cloudflare Workers dev server (optional)
cp .dev.vars.example .dev.vars
npm run dev

# 6. Deploy to Cloudflare Workers (requires authenticated `cf` CLI)
npm run deploy
```

## Quick Verification Commands (Zero Setup)

```bash
# Health check
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/health

# Live Stellar Horizon + Soroban RPC telemetry (free)
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/network/pulse

# Probe HTTP 402 x402 v2 challenge & inspect PAYMENT-REQUIRED header
curl -i -sS -X POST https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/dex/route \
  -H "Content-Type: application/json" \
  -d '{"sourceAsset":"XLM","amount":"25"}'

# List Streamable HTTP MCP tools
curl -sS -X POST https://orbit402-stellar-mcp.uulltcy.workers.dev/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Inspect recent verified on-chain Stellar Testnet receipts persisted in KV
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/api/receipts
```

## Environment Variables & Secrets

- Non-secret runtime config is defined in `cloudflare.config.ts` and `wrangler.jsonc` (`MERCHANT_ADDRESS`, `HORIZON_URL`, `SOROBAN_RPC_URL`, `FRIENDBOT_URL`, `STELLAR_NETWORK_PASSPHRASE`, `CAIP2_NETWORK`, `CHALLENGE_TTL_SECONDS`).
- `CHALLENGE_SECRET` is configured in production via `cf workers secrets update` (never committed to git; local dev uses `.dev.vars` or a safe local fallback).
- Never commit `.dev.vars`, `.env`, or any Stellar `S...` secret key.

## Architecture Notes for Contributors & Agents

- `src/client/browser-entry.ts` is bundled into `src/ui/browser-bundle.generated.ts` by `scripts/build-browser-client.mjs` (`npm run build:client`, automatically invoked by `npm test`, `npm run build`, and `npm run deploy`).
- All x402 verification logic is decoupled behind `HorizonClient`, `SorobanClient`, and `ReplayStore` interfaces so tests run deterministically offline while production uses live Stellar Horizon/Soroban Testnet + Cloudflare KV.
- In Cloudflare Workers (`workerd`), always invoke `globalThis.fetch(input, init)` without binding `this` to a class instance (`Illegal invocation` pitfall avoided in `src/stellar/horizon.ts` and `src/stellar/soroban.ts`).
