# Orbit402 — Stellar Testnet x402 AI Agent Payment Gateway & Remote MCP Server

**Orbit402** is a production-grade, edge-deployed **HTTP 402 (`x402` v2) pay-per-call AI Agent Payment Gateway** and **Streamable HTTP Model Context Protocol (MCP) Server** settling directly on **Stellar Testnet (`stellar:testnet`)**, built on Cloudflare Workers + Hono + official `@stellar/stellar-sdk` + Cloudflare KV replay protection.

- **Live Deployment & 10-Second Interactive Playground:** https://orbit402-stellar-mcp.uulltcy.workers.dev
- **Streamable HTTP MCP Endpoint:** `https://orbit402-stellar-mcp.uulltcy.workers.dev/mcp`
- **x402 Discovery Document:** https://orbit402-stellar-mcp.uulltcy.workers.dev/.well-known/x402.json
- **MCP Discovery Document:** https://orbit402-stellar-mcp.uulltcy.workers.dev/.well-known/mcp.json
- **Merchant Treasury (Public Testnet Account — Zero Server Private Keys):** [`GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`](https://stellar.expert/explorer/testnet/account/GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63)

---

## Why Orbit402?

Autonomous AI agents need permissionless, sub-second micropayments for high-value tools without API-key signups, monthly SaaS subscriptions, or custodial credit cards—and developers need hard budget safety rails so a runaway LLM loop cannot drain a wallet.

Orbit402 combines Stellar's ~5-second finality and 0.00001 XLM fees with the modern **x402 v2** protocol and **MCP (2025-03-26 Streamable HTTP)**:

1. **Dual-Mode Stellar Testnet x402 v2 Settlement (`stellar:testnet`)**
   - Uses standard x402 v2 headers (`PAYMENT-REQUIRED` on HTTP `402`, `PAYMENT-SIGNATURE` on retry, `PAYMENT-RESPONSE` on HTTP `200`) plus `X-PAYMENT` / MCP `_meta["x402/payment"]` / `arguments.paymentProof` compatibility.
   - **HMAC-SHA256 Signed Quotes**: Every `402` challenge issues a cryptographically signed 5-minute quote binding `challengeId`, `resource`, `amount`, `asset`, `payTo`, `network`, and on-chain Stellar `Memo.text("o402:<challengeId>")`.
   - **`tx-envelope` Mode (Facilitator/Relayer)**: Client signs a real Stellar Testnet XDR payment envelope locally and submits it in `PAYMENT-SIGNATURE`. Orbit402 cryptographically inspects the XDR via `@stellar/stellar-sdk`, validates signature count, memo binding, destination, asset, and amount, submits directly to `horizon-testnet.stellar.org`, and returns a verifiable receipt.
   - **`tx-hash` Mode (Direct Settlement Verification)**: Client submits the Stellar payment directly to Horizon and sends the resulting `txHash`. Orbit402 verifies finality, freshness, memo binding, and payment operations on Horizon Testnet.
   - **Cloudflare KV Replay Protection**: Every redeemed `txHash` is recorded in `ORBIT402_KV` (30-day TTL). Re-submitting any settled transaction immediately returns **`409 Conflict` (`REPLAY_DETECTED`)**.
   - **Zero Server Private Keys**: The Worker holds only the public `MERCHANT_ADDRESS` (`G...`) and an encrypted `CHALLENGE_SECRET` for HMAC quotes.

2. **100% Permissionless Stellar Intelligence Tools (REST + Remote MCP)**
   - `orbit_pricing_catalog` (**Free**, `GET /api/catalog`) — Live pricing catalog, merchant address, and settlement stats.
   - `orbit_network_pulse` (**Free**, `GET /api/v1/network/pulse`) — Live Horizon Testnet + Soroban Testnet RPC health, latest ledger, Protocol version, base fee, and ledger retention window.
   - `stellar_dex_route_optimizer` (**0.05 XLM**, `POST /api/v1/dex/route`) — Queries live Stellar Horizon Testnet SDEX orderbooks (`/order_book`) and `/paths/strict-send`, calculating top-of-book spread (bps), orderbook depth & slippage fill simulation, and optimal path-payment route.
   - `stellar_account_soroban_inspector` (**0.03 XLM**, `POST /api/v1/inspect`) — Inspects any Stellar `G...` account (balances, exact minimum base reserve math, spendable XLM headroom, multisig thresholds, recent txs) OR any Soroban `C...` contract (live `getLedgerEntries` contract instance XDR decoding, executable type/WASM hash, TTL ledgers remaining, and recent `getEvents`).
   - `stellar_tx_receipt_auditor` (**0.02 XLM**, `POST /api/v1/verify-tx`) — Audits any 64-char Stellar Testnet transaction hash via Horizon (operations, effects, memo binding, fees) and cross-checks Orbit402 KV settlement receipts.

3. **Spend-Capped Agent Wallet SDK (`Orbit402AgentClient`) & 10-Second Web Playground**
   - Built-in per-call (`maxPerCallXlm`) and cumulative session (`maxSessionXlm`) budget guards prevent runaway LLM agent loops from overspending.
   - The live `/` web dashboard bundles `@stellar/stellar-sdk` client-side so judges can generate an ephemeral Testnet keypair in browser memory, fund it via Testnet Friendbot in one click, run real paid REST or MCP calls, inspect the live x402 wire trace, and test the `409 Conflict` replay attack blocker in under 10 seconds.

---

## Verified Live Stellar Testnet Transactions

All transactions below were executed end-to-end against `https://orbit402-stellar-mcp.uulltcy.workers.dev` and settled on real Stellar Testnet (`Test SDF Network ; September 2015`):

| # | Flow / Tool | Settlement Mode | Amount | Ledger | Stellar Testnet Tx Hash & Verifiable Links |
|---|-------------|-----------------|--------|--------|--------------------------------------------|
| 1 | Merchant Treasury Friendbot Activation | Testnet Fund | 10,000 XLM | Testnet | [`3eebb43e0ebad1b7...`](https://horizon-testnet.stellar.org/transactions/3eebb43e0ebad1b7a2a4df07c9b775e2675da992a7d82f41397b63aac5de9ccc) · [Stellar.Expert](https://stellar.expert/explorer/testnet/tx/3eebb43e0ebad1b7a2a4df07c9b775e2675da992a7d82f41397b63aac5de9ccc) |
| 2 | REST `POST /api/v1/dex/route` (`stellar_dex_route_optimizer`) | `tx-envelope` | `0.05 XLM` | `#6261915` | [`69739db153a05b0e...`](https://horizon-testnet.stellar.org/transactions/69739db153a05b0e4f7a429a958ddb5a85af078198f744554a7011ff406a75e7) · [Stellar.Expert](https://stellar.expert/explorer/testnet/tx/69739db153a05b0e4f7a429a958ddb5a85af078198f744554a7011ff406a75e7) |
| 3 | MCP `tools/call` (`stellar_account_soroban_inspector` on USDC SAC) | `tx-hash` | `0.03 XLM` | `#6261917` | [`31bd83d397814ccc...`](https://horizon-testnet.stellar.org/transactions/31bd83d397814ccc0aa16cc1b91fff77e4fbbc8753162709eab43d7c3f23b2fb) · [Stellar.Expert](https://stellar.expert/explorer/testnet/tx/31bd83d397814ccc0aa16cc1b91fff77e4fbbc8753162709eab43d7c3f23b2fb) |
| 4 | REST `POST /api/v1/verify-tx` (`stellar_tx_receipt_auditor`) | `tx-envelope` | `0.02 XLM` | `#6261919` | [`bf7c16656dbabad8...`](https://horizon-testnet.stellar.org/transactions/bf7c16656dbabad80276f09e783f22ae7dac7d89b4bb7888fde974d103158585) · [Stellar.Expert](https://stellar.expert/explorer/testnet/tx/bf7c16656dbabad80276f09e783f22ae7dac7d89b4bb7888fde974d103158585) |

Re-submitting tx #2's `PAYMENT-SIGNATURE` header immediately returned **`HTTP 409 Conflict` (`REPLAY_DETECTED`)**, and all three receipts are publicly queryable at https://orbit402-stellar-mcp.uulltcy.workers.dev/api/receipts.

---

## Architecture

```text
AI Agent / MCP Client / Judge Browser
  │  1. Unpaid POST /api/v1/dex/route  (or POST /mcp tools/call)
  ▼
Cloudflare Worker (Hono + x402Guard + MCP JSON-RPC 2.0)
  │  2. HTTP 402 + PAYMENT-REQUIRED (HMAC-signed quote + memo "o402:<id>")
  ▼
Client Spend-Capped Wallet (Orbit402AgentClient or Browser @stellar/stellar-sdk)
  │  3. Checks maxPerCallXlm & maxSessionXlm -> Signs real Stellar Testnet XDR
  │  4. Retries request with PAYMENT-SIGNATURE (base64 JSON, tx-envelope or tx-hash)
  ▼
Orbit402 Verifier (src/x402/verifier.ts)
  ├─ Verifies HMAC signature, expiry, resource binding, XDR signatures & memo
  ├─ Checks Cloudflare KV (ORBIT402_KV) -> 409 REPLAY_DETECTED if already spent
  ├─ Settles / verifies on Stellar Horizon Testnet (horizon-testnet.stellar.org)
  ├─ Atomically marks txHash spent & logs receipt in KV
  └─ Executes live Stellar Horizon / Soroban Testnet RPC tool -> 200 OK + PAYMENT-RESPONSE
```

---

## Quick Start (Clone, Test, Run Live Demo)

### Prerequisites
- Node.js `>= 20` (tested on Node `v24.13.0`)
- npm `>= 10`

### 1. Install & Run Full Test Suite
```bash
npm install
npm test
npm run typecheck
```

### 2. Run Real End-to-End Stellar Testnet Transactions
Executes Friendbot funding, a `tx-envelope` REST paid call, a `409` replay-attack check, a `tx-hash` MCP paid call, and a tx-receipt audit against the live deployed gateway:
```bash
npm run demo:testnet
```
To run against a local dev server instead:
```bash
ORBIT402_URL=http://127.0.0.1:8787 npm run demo:testnet
```

### 3. Run Locally on Wrangler / Cloudflare Dev
```bash
cp .dev.vars.example .dev.vars
npm run dev
```
Open `http://127.0.0.1:8787` to use the interactive playground locally.

### 4. Connect Any MCP Client (Claude Desktop, Cursor, Custom Agents)
```json
{
  "mcpServers": {
    "orbit402-stellar": {
      "url": "https://orbit402-stellar-mcp.uulltcy.workers.dev/mcp",
      "transport": "streamable-http"
    }
  }
}
```

### 5. Deploy Your Own Instance to Cloudflare Workers
1. Update `MERCHANT_ADDRESS` and `ORBIT402_KV` namespace ID in `cloudflare.config.ts` (and `wrangler.jsonc`).
2. Set your production HMAC signing secret:
   ```bash
   cf workers secrets update CHALLENGE_SECRET --worker orbit402-stellar-mcp --type secret_text --text "<32-byte-random-hex>"
   ```
3. Deploy:
   ```bash
   npm run deploy
   ```

---

## Project Structure

- `src/index.ts` — Cloudflare Worker entrypoint, Hono router, discovery endpoints, REST & `/mcp` routes
- `src/config/catalog.ts` — Tool pricing catalog, XLM/stroop math, Stellar Testnet constants
- `src/stellar/horizon.ts` — Stellar Horizon Testnet client (transactions, operations, orderbooks, strict-send paths, Friendbot)
- `src/stellar/soroban.ts` — Soroban Testnet JSON-RPC client (`getHealth`, `getLedgerEntries`, `getEvents`)
- `src/stellar/xdr-inspector.ts` — Cryptographic Stellar XDR envelope parser & validator (`@stellar/stellar-sdk`)
- `src/x402/challenge.ts` — HMAC-SHA256 quote signing, verification, and base64 header codecs
- `src/x402/store.ts` — Cloudflare KV (`KvReplayStore`) + `MemoryReplayStore` replay protection & receipt ledger
- `src/x402/verifier.ts` — Dual-mode (`tx-envelope` & `tx-hash`) Stellar x402 settlement verifier
- `src/x402/middleware.ts` — Hono `x402Guard` middleware
- `src/tools/` — Permissionless live Stellar tools (`network-pulse`, `dex-route`, `account-soroban`, `tx-auditor`, `registry`)
- `src/mcp/server.ts` — Streamable HTTP MCP JSON-RPC 2.0 server with native x402 payment integration
- `src/client/agent-wallet.ts` — Reusable `Orbit402AgentClient` with per-call & session XLM budget caps
- `src/ui/playground.ts` — Zero-setup interactive web playground & live settlement dashboard
- `tests/` — Vitest unit & integration test suite (18 tests across 4 files)
- `scripts/live-e2e-demo.ts` — Reproducible live Stellar Testnet agent script

---

## License

MIT — see [LICENSE](./LICENSE).
