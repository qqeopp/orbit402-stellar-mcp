# Orbit402 — Stellar Testnet x402 AI Agent Payment Gateway, Soroban Escrow & Remote MCP Server

**Orbit402** is a full-stack, edge-deployed **HTTP 402 (`x402` v2) pay-per-call AI Agent Payment Gateway**, **live Soroban Smart Contract Escrow (`orbit402_escrow`)**, and **Streamable HTTP Model Context Protocol (MCP) Server** settling natively on **Stellar Testnet (`stellar:testnet`, Protocol 30)** via Cloudflare Workers + Hono + `@stellar/stellar-sdk` + `@stellar/freighter-api` + Cloudflare KV.

- **Live Deployment & 10-Second Interactive Playground:** https://orbit402-stellar-mcp.uulltcy.workers.dev
- **Live Soroban Escrow Contract (`orbit402_escrow`):** [`CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`](https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE) ([Stellar Lab](https://lab.stellar.org/r/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE))
- **Streamable HTTP MCP Endpoint:** `https://orbit402-stellar-mcp.uulltcy.workers.dev/mcp`
- **x402 Discovery Document:** https://orbit402-stellar-mcp.uulltcy.workers.dev/.well-known/x402.json
- **MCP Discovery Document:** https://orbit402-stellar-mcp.uulltcy.workers.dev/.well-known/mcp.json
- **Live On-Chain Soroban RPC Stats API:** https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/stats
- **Merchant Treasury (Public Testnet Account — Zero Server Private Keys):** [`GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`](https://stellar.expert/explorer/testnet/account/GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63)

---

## Why Orbit402?

Autonomous AI agents need permissionless, sub-5-second micropayments for high-value tools without API-key signups, monthly SaaS subscriptions, or custodial credit cards—and developers need hard budget safety rails (both client-side and on-chain in Soroban) so a runaway LLM loop cannot drain a wallet.

Orbit402 brings together **Soroban smart-contract escrow**, **multi-asset Stellar x402 v2**, **real Freighter + Friendbot browser wallets**, and **Streamable HTTP Remote MCP**:

1. **Live Soroban Smart Contract (`contracts/orbit402_escrow`, `soroban-sdk 30.1.0`)**
   - Deployed live on Stellar Testnet at [`CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`](https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE) (WASM hash `1d692c02ba571d7a3df2e1142391b90eef753696ef63f1468aabce6795363b4d`, 12,467 bytes optimized, 13/13 `cargo test` passing).
   - **`pay_for_tool(payer, tool_id, challenge_hash, amount)`**: Enforces `payer.require_auth()`, rejects duplicate `challenge_hash` on-chain (`Error(Contract, #4) DuplicateChallenge`), atomically transfers XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) to treasury, stores immutable `Receipt` in persistent storage with TTL extension, updates global `Stats`, and emits structured `#[contractevent]` logs.
   - **Pre-Funded AI Agent Micro-Budget Escrow (`deposit_budget`, `spend_budget`, `withdraw_budget`, `get_budget`)**: Autonomous agents lock a hard XLM allowance in Soroban escrow so a compromised prompt can never overspend past the deposited budget.
   - **Live Soroban RPC Read Endpoints & MCP Tool**: `GET /api/v1/soroban/stats`, `GET /api/v1/soroban/receipt/:challengeHash`, `GET /api/v1/soroban/budget/:address`, and MCP tool `stellar_soroban_x402_receipt` read live persistent storage and contract events directly from `soroban-testnet.stellar.org`.

2. **Triple-Channel Multi-Asset Stellar x402 v2 Settlement (`stellar:testnet`)**
   - **Multi-Asset Pricing**: Every paid endpoint quotes both **Native Testnet XLM** (SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) and **Testnet USDC** (SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`) inside the HMAC-SHA256 signed `PAYMENT-REQUIRED` `accepts[]` envelope.
   - **`tx-envelope` (Facilitator/Relayer)**: Client signs a real Stellar XDR payment envelope (via Freighter or local Ed25519 keypair). Orbit402 cryptographically inspects signatures, memo binding (`o402:<challengeId>`), asset, destination, and amount, submits to Horizon Testnet, and returns `PAYMENT-RESPONSE`.
   - **`tx-hash` (Direct Horizon Settlement)**: Client submits directly to Horizon Testnet; Orbit402 verifies finality, freshness, memo binding, and payment operations on-chain.
   - **`soroban-escrow` (On-Chain Soroban Settlement)**: Verifies real Soroban `orbit402_escrow::pay_for_tool` / `spend_budget` invocations directly via Soroban RPC `getTransaction` (verifying contract ID, `challenge_hash = SHA-256(memo)`, amount, and `SUCCESS` ledger status)—and also auto-detects Soroban escrow txs passed via `tx-hash`.
   - **Dual-Layer Replay Protection**: On-chain `DuplicateChallenge` rejection inside `orbit402_escrow` + Cloudflare KV (`ORBIT402_KV`, 30-day TTL) returning **`HTTP 409 Conflict` (`REPLAY_DETECTED`)**.

3. **Real Freighter Wallet + Instant 10-Second Friendbot Playground & 5-Stage Wire Inspector**
   - Open https://orbit402-stellar-mcp.uulltcy.workers.dev to connect a real **Freighter** browser wallet (`@stellar/freighter-api` + `window.freighterApi` fallback) **OR** click **Generate & Fund Agent Wallet (Friendbot)** for a zero-setup 10-second Testnet test.
   - Watch the live **5-Stage Interactive x402 Protocol Wire Inspector** (`01 Probe` → `02 HTTP 402 PAYMENT-REQUIRED` → `03 Sign XDR` → `04 Horizon/Soroban 200` → `05 Replay Attack HTTP 409`), query live Soroban receipts & budgets directly from the UI, and verify every transaction on Stellar.Expert.

4. **Standalone Headless Autonomous Agent CLI (`scripts/agent-client.mjs`)**
   - Run `npm run demo:agent` to watch a zero-setup Node.js autonomous agent discover `/.well-known/x402.json` & `/mcp`, verify the live Soroban escrow contract & receipt, fund via Friendbot, enforce spend caps, settle real paid REST & MCP calls on Stellar Testnet, and prove `HTTP 409` replay rejection.

5. **6 Permissionless Live Stellar Intelligence Tools (REST + Remote MCP `/mcp`)**
   - `orbit_pricing_catalog` (**Free**, `GET /api/catalog`) — Multi-asset catalog, Soroban escrow ABI, and gateway stats.
   - `orbit_network_pulse` (**Free**, `GET /api/v1/network/pulse`) — Live Horizon Testnet + Soroban Testnet RPC health, protocol version, base fee, and retention window.
   - `stellar_soroban_x402_receipt` (**Free**, `GET /api/v1/soroban/stats`, `/receipt/:hash`, `/budget/:addr`) — Live Soroban RPC reader for `orbit402_escrow` stats, persistent receipts, agent budgets, and contract events.
   - `stellar_dex_route_optimizer` (**0.05 XLM / 0.01 USDC**, `POST /api/v1/dex/route`) — Live Horizon SDEX `/order_book` + `/paths/strict-send` spread, slippage, and optimal multi-hop path computation.
   - `stellar_account_soroban_inspector` (**0.03 XLM / 0.006 USDC**, `POST /api/v1/inspect`) — Inspects any Stellar `G...` account (reserves, spendable headroom, signers) or Soroban `C...` contract (WASM hash, instance TTL, live events).
   - `stellar_tx_receipt_auditor` (**0.02 XLM / 0.004 USDC**, `POST /api/v1/verify-tx`) — Audits any 64-char Stellar Testnet tx hash (operations, effects, memo binding, KV receipt status).

---

## Verified Live Stellar Testnet Contract & Transactions

### Live Soroban Escrow Contract (`orbit402_escrow`)
| Field | Value |
|---|---|
| **Contract ID** | [`CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`](https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE) |
| **WASM Hash** | `1d692c02ba571d7a3df2e1142391b90eef753696ef63f1468aabce6795363b4d` (12,467 bytes) |
| **Token SAC (XLM)** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **Treasury** | `GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63` |
| **Sample On-Chain Receipt Hash** | `fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265` ([Live API Query](https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/receipt/fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265)) |
| **Sample Escrow Agent** | `GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3` ([Live Budget Query](https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/budget/GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3)) |

### Live Verified Testnet Transactions
| # | Layer / Action | Mode / Method | Amount | Ledger | Stellar Testnet Tx Hash & Explorer |
|---|---|---|---|---|---|
| 1 | Soroban `uploadWasm` | `orbit402_escrow` | — | `#6432177` | [`fb25c5d147edd074...`](https://stellar.expert/explorer/testnet/tx/fb25c5d147edd074ba60466745ea1ecc98eef504ecd87f7933dd22574f252b01) |
| 2 | Soroban `deployContract` | `CAJCLYT3...MWTE` | — | `#6432179` | [`8ff686f0e24964f0...`](https://stellar.expert/explorer/testnet/tx/8ff686f0e24964f0863a92a24c26fde755c7e7e129295493594ffe4e5df61895) |
| 3 | Soroban `initialize` | `XLM SAC → Treasury` | — | `#6432181` | [`11f3a28ef2b4835e...`](https://stellar.expert/explorer/testnet/tx/11f3a28ef2b4835e426a561a2758d0f1c9e00a28cd7cd299ae6519dd3299b6b4) |
| 4 | Soroban `pay_for_tool` (`dex_route_optimizer`) | `soroban-escrow` | `0.05 XLM` | `#6432183` | [`9a468a017153090e...`](https://stellar.expert/explorer/testnet/tx/9a468a017153090e78c43e8ec51dacc443faf26a76e856880217610f6dfb171f) |
| 5 | Soroban `deposit_budget` | Agent Escrow | `0.20 XLM` | `#6432185` | [`0d9ee72ecac5cd08...`](https://stellar.expert/explorer/testnet/tx/0d9ee72ecac5cd08335bc0b8742b039682d07b4400b77626d642b001fbff06b5) |
| 6 | Soroban `spend_budget` (`account_soroban_inspector`) | `soroban-escrow` | `0.03 XLM` | `#6432186` | [`436c1bb1a2a52c55...`](https://stellar.expert/explorer/testnet/tx/436c1bb1a2a52c55bb570fb5da21d266ecc3d366bda1032d5d9054253d323321) |
| 7 | Soroban `withdraw_budget` | Agent Escrow | `0.02 XLM` | `#6432187` | [`929cd5498db3b93c...`](https://stellar.expert/explorer/testnet/tx/929cd5498db3b93c2eaccfcb10835efc55c123e1aec404c562519e7d529eb45f) |
| 8 | Live Agent CLI REST `POST /api/v1/dex/route` | `tx-envelope` | `0.05 XLM` | `#6432260` | [`2d636c80361ff8ab...`](https://stellar.expert/explorer/testnet/tx/2d636c80361ff8abc348ced08d45ab678f94b5071c5da68dcba3384ca3625f60) |
| 9 | Live Agent CLI MCP `stellar_account_soroban_inspector` | `tx-hash` | `0.03 XLM` | `#6432262` | [`a4a88321c400ab2f...`](https://stellar.expert/explorer/testnet/tx/a4a88321c400ab2f818aaa35125b4fa0a3e442373b28bb27f4104fd3a5ebc306) |
| 10 | Live E2E `POST /api/v1/dex/route` | `tx-envelope` | `0.05 XLM` | `#6432253` | [`c16a27e5b463950c...`](https://stellar.expert/explorer/testnet/tx/c16a27e5b463950c23a4e4d9ab6b417432606d4dff8f3ac261b6cc7f7fd5c08f) |
| 11 | Live E2E `POST /api/v1/verify-tx` | `tx-envelope` | `0.02 XLM` | `#6432257` | [`52c13991d91410e9...`](https://stellar.expert/explorer/testnet/tx/52c13991d91410e90ea4d891b38325884b45f1d198f595068f37aca11386630a) |

Full deployment metadata lives in [`contracts/DEPLOYED_TESTNET.json`](./contracts/DEPLOYED_TESTNET.json), and live KV receipts are queryable at https://orbit402-stellar-mcp.uulltcy.workers.dev/api/receipts.

---

## Architecture

```text
AI Agent CLI / MCP Client / Judge Browser (Freighter OR Instant Friendbot)
  │  1. Unpaid POST /api/v1/dex/route  (or POST /mcp tools/call)
  ▼
Cloudflare Worker (Hono + x402Guard + Streamable HTTP MCP v2.0.0)
  │  2. HTTP 402 + PAYMENT-REQUIRED (HMAC-signed multi-asset XLM/USDC quote
  │     + memo "o402:<id>" + challengeHash SHA-256 + Soroban escrow hint)
  ▼
Wallet & Spend Guard (Freighter Extension / Browser SDK / Orbit402AgentClient)
  │  3. Enforces per-call & session caps -> Signs Stellar XDR or invokes
  │     Soroban orbit402_escrow::pay_for_tool / spend_budget
  │  4. Retries with PAYMENT-SIGNATURE (tx-envelope | tx-hash | soroban-escrow)
  ▼
Orbit402 Verifier (src/x402/verifier.ts)
  ├─ Validates HMAC signature, expiry, resource & multi-asset pricing
  ├─ Checks Cloudflare KV (ORBIT402_KV) -> HTTP 409 REPLAY_DETECTED if spent
  ├─ Settles/verifies via Horizon Testnet OR Soroban Testnet RPC (CAJCLYT3...)
  ├─ Records receipt in KV & returns HTTP 200 + PAYMENT-RESPONSE
  └─ Executes live Stellar Horizon / Soroban RPC intelligence tool
```

---

## Quick Start (Clone, Test, Run Live Autonomous Agent)

```bash
# 1. Install dependencies & run full TypeScript + Vitest suite (28/28 passing)
npm install
npm run typecheck
npm test

# 2. Run Rust Soroban smart contract unit tests (13/13 passing, requires Rust toolchain)
cd contracts && cargo test && cd ..

# 3. Run standalone headless Autonomous AI Agent CLI against live Stellar Testnet
npm run demo:agent

# 4. Run full 3-tool E2E Stellar Testnet suite
npm run demo:testnet

# 5. Start local Cloudflare Workers dev server
cp .dev.vars.example .dev.vars
npm run dev
```

### Connect Any MCP Client (Claude Desktop, Cursor, Custom Agents)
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

---

## Project Structure

- `contracts/orbit402_escrow/` — Live Rust Soroban smart contract (`soroban-sdk 30.1.0`, 13 unit tests), `contracts/DEPLOYED_TESTNET.json`, and `contracts/README.md`
- `src/index.ts` — Cloudflare Worker entrypoint, Hono router, discovery docs, REST & Soroban RPC APIs, `/mcp`
- `src/config/catalog.ts` — Multi-asset (`XLM` + `USDC` SAC) tool pricing catalog & live Testnet defaults
- `src/stellar/escrow.ts` — Live Soroban RPC `simulateTransaction` & `getEvents` reader for `orbit402_escrow`
- `src/stellar/horizon.ts` & `src/stellar/soroban.ts` — Horizon Testnet & Soroban Testnet JSON-RPC clients
- `src/stellar/xdr-inspector.ts` — Cryptographic Stellar XDR & Soroban `invokeHostFunction` envelope inspector
- `src/x402/` — HMAC quote signing (`challenge.ts`), multi-asset + Soroban verifier (`verifier.ts`), KV replay store (`store.ts`), Hono middleware (`middleware.ts`)
- `src/tools/` — 6 live permissionless Stellar tools (`network-pulse`, `dex-route`, `account-soroban`, `tx-auditor`, `soroban-receipt`, `registry`)
- `src/mcp/server.ts` — Streamable HTTP MCP JSON-RPC 2.0 server (`orbit402-stellar-mcp v2.0.0`)
- `src/client/` — `Orbit402AgentClient` SDK (`agent-wallet.ts`) + browser Freighter & Friendbot signer bundle (`browser-entry.ts`)
- `src/ui/playground.ts` — Interactive 5-stage x402 wire inspector, Freighter/Friendbot dual wallet, and live Soroban contract reader
- `scripts/agent-client.mjs` — Standalone headless autonomous agent CLI (`npm run demo:agent`)
- `tests/` — Vitest unit & integration test suite (**28 passing tests across 5 files**)
- `DEMO_SCRIPT.md` — Crisp 90-second screen-recording walkthrough script for judges

---

## License

MIT — see [LICENSE](./LICENSE).
