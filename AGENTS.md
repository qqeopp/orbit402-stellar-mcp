# AGENTS.md — Orbit402 Execution & Evaluation Guide

This file gives AI coding assistants, automated evaluation pipelines, and hackathon judges immediate context to build, test, inspect, and run **Orbit402** (`orbit402-stellar-mcp`).

## Project Overview

- **Name:** Orbit402 — Stellar Testnet x402 AI Agent Payment Gateway, Soroban Escrow & Remote MCP Server
- **Runtime:** TypeScript + Hono on Cloudflare Workers (`nodejs_compat`), Cloudflare KV (`ORBIT402_KV`)
- **Smart Contract:** Rust `soroban-sdk 30.1.0` (`contracts/orbit402_escrow`), compiled to WASM (`12,467` bytes) and deployed live on Stellar Testnet
- **Live Soroban Escrow Contract ID:** `CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
- **Stellar SDKs:** Official `@stellar/stellar-sdk` v17.5 + `@stellar/freighter-api` v6.0
- **Network:** Stellar Testnet (`CAIP-2: stellar:testnet`, Protocol 30, Passphrase: `Test SDF Network ; September 2015`)
- **Live URL:** `https://orbit402-stellar-mcp.uulltcy.workers.dev`
- **Public Merchant Treasury:** `GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63` (zero server private keys)

## Exact Commands

```bash
# 1. Install dependencies
npm install

# 2. Strict TypeScript type check (0 errors)
npm run typecheck

# 3. Build browser Freighter/Friendbot bundle + run full Vitest suite (28 tests across 5 files)
npm test

# 4. Run Rust Soroban smart contract unit tests (13 tests, requires Rust toolchain)
cd contracts && cargo test && cd ..

# 5. Run standalone headless autonomous AI agent CLI against live Stellar Testnet
npm run demo:agent

# 6. Run full 3-tool E2E Stellar Testnet suite
npm run demo:testnet

# 7. Start local Cloudflare Workers dev server
cp .dev.vars.example .dev.vars
npm run dev

# 8. Deploy to Cloudflare Workers (requires authenticated `cf` CLI)
npm run deploy
```

## Quick Verification Commands (Zero Setup)

```bash
# Health check (includes live Soroban Contract ID)
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/health

# Multi-asset x402 discovery + Soroban escrow metadata
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/.well-known/x402.json

# Live Soroban orbit402_escrow stats & decoded events directly from soroban-testnet.stellar.org
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/stats

# Live Soroban on-chain receipt lookup (real Testnet settled challenge_hash)
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/receipt/fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265

# Live Soroban AI agent escrow budget lookup
curl -sS https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/budget/GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3

# Probe HTTP 402 multi-asset challenge (XLM + USDC SAC)
curl -i -sS -X POST https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/dex/route \
  -H "Content-Type: application/json" \
  -d '{"sourceAsset":"XLM","amount":"25"}'

# List all 6 Streamable HTTP MCP tools
curl -sS -X POST https://orbit402-stellar-mcp.uulltcy.workers.dev/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Call free MCP Soroban escrow receipt reader
curl -sS -X POST https://orbit402-stellar-mcp.uulltcy.workers.dev/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"stellar_soroban_x402_receipt","arguments":{"challengeHash":"fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265"}}}'
```

## Environment Variables & Secrets

- Non-secret runtime config lives in `cloudflare.config.ts` and `wrangler.jsonc` (`MERCHANT_ADDRESS`, `SOROBAN_ESCROW_CONTRACT_ID`, `NATIVE_XLM_SAC_ID`, `HORIZON_URL`, `SOROBAN_RPC_URL`, `FRIENDBOT_URL`, `STELLAR_NETWORK_PASSPHRASE`, `CAIP2_NETWORK`, `CHALLENGE_TTL_SECONDS`).
- `CHALLENGE_SECRET` is stored in Cloudflare Worker secrets (never committed to git; local dev uses `.dev.vars` or a safe local fallback).
- Never commit `.dev.vars`, `.env`, or any Stellar `S...` secret key.

## Architecture Notes

- `src/client/browser-entry.ts` bundles `@stellar/stellar-sdk` + `@stellar/freighter-api` into `src/ui/browser-bundle.generated.ts` via `scripts/build-browser-client.mjs` (`npm run build:client`).
- `src/x402/verifier.ts` verifies both classic Stellar Horizon settlements (`tx-envelope`, `tx-hash`, multi-asset XLM & Testnet USDC) and real Soroban `orbit402_escrow::pay_for_tool` / `spend_budget` settlements (`soroban-escrow` or auto-detected `tx-hash`).
- All external clients are abstracted behind `HorizonClient`, `SorobanClient`, and `ReplayStore` so unit tests run offline deterministically while production hits live Horizon/Soroban Testnet and Cloudflare KV.
