# DoraHacks Submission Package — Stellar Hacks: Full Orbit

Ready-to-paste fields for **Orbit402** on **Stellar Hacks: Full Orbit** (`https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail`).

---

## BUIDL Title
**Orbit402 — Stellar x402 AI Payment Gateway, Soroban Escrow & Remote MCP**

## One-Line Tagline
HTTP 402 pay-per-call AI agent payment gateway & Streamable HTTP Remote MCP server settling natively on Stellar Testnet with a live Rust Soroban escrow contract (`orbit402_escrow`), multi-asset XLM/USDC pricing, Freighter + Friendbot wallets, and KV + on-chain replay protection.

## Live Demo URL
`https://orbit402-stellar-mcp.uulltcy.workers.dev`

## Public Git Repository URL
`https://github.com/qqeopp/orbit402-stellar-mcp`

## Live Soroban Smart Contract (Stellar Testnet)
- **Contract ID:** `CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
- **Stellar.Expert:** `https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
- **Stellar Lab:** `https://lab.stellar.org/r/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
- **WASM Hash:** `1d692c02ba571d7a3df2e1142391b90eef753696ef63f1468aabce6795363b4d` (`12,467` bytes, `soroban-sdk 30.1.0`, Protocol 30)

---

## Detailed Project Description (Copy-Paste into DoraHacks BUIDL Form)

### Problem
Autonomous AI agents rely on MCP servers and external data APIs, yet monetization still requires human-managed API keys, credit cards, and monthly subscriptions. Conversely, giving an LLM agent unrestricted private-key signing access exposes developers to runaway spend loops and double-spend replay bugs.

### Solution: Orbit402
**Orbit402** is a complete end-to-end **Stellar Testnet (`stellar:testnet`) x402 v2 payment gateway**, **live Rust Soroban escrow smart contract**, and **Streamable HTTP Remote MCP server** deployed on Cloudflare Workers:

1. **Live Soroban Smart Contract (`orbit402_escrow` — `CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`)**:
   - Written in idiomatic Rust (`soroban-sdk 30.1.0`, 13/13 `cargo test` passing, 0 clippy warnings) and bound to the native Testnet XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`).
   - **`pay_for_tool`**: Direct atomic x402 payment with on-chain `challenge_hash: BytesN<32>` replay protection (`Error(Contract, #4) DuplicateChallenge`), immutable persistent `Receipt` storage with TTL extension, cumulative `Stats`, and structured `#[contractevent]` logs.
   - **Pre-Funded AI Agent Micro-Budget Escrow (`deposit_budget`, `spend_budget`, `withdraw_budget`, `get_budget`)**: Hard on-chain spend caps so autonomous agents can only draw from their pre-funded escrow allowance.
   - **Live Soroban RPC APIs & MCP Tool**: `/api/v1/soroban/stats`, `/api/v1/soroban/receipt/:challengeHash`, `/api/v1/soroban/budget/:address`, and MCP tool `stellar_soroban_x402_receipt` read real contract storage & events live from `soroban-testnet.stellar.org`.

2. **Multi-Asset x402 v2 Verifier (XLM + Testnet USDC SAC + Soroban Settlement)**:
   - Unpaid calls return `HTTP 402` with a base64-encoded HMAC-SHA256 signed `PAYMENT-REQUIRED` header quoting both **Native XLM** and **Testnet USDC SAC** (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), plus the deterministic `challengeHash` for `orbit402_escrow`.
   - Accepts and verifies **classic Horizon settlements** (`tx-envelope` facilitator mode & `tx-hash` direct mode) AND **Soroban `orbit402_escrow::pay_for_tool` / `spend_budget` invocations** via Soroban RPC `getTransaction`.
   - Enforces dual-layer replay protection: on-chain Soroban `DuplicateChallenge` + Cloudflare KV (`ORBIT402_KV`) returning **`HTTP 409 Conflict` (`REPLAY_DETECTED`)**.

3. **Real Freighter Wallet + Instant 10-Second Friendbot Playground & Interactive Wire Inspector**:
   - Judges WITH **Freighter** connect and sign live Stellar Testnet XDRs in one click (`@stellar/freighter-api` + `window.freighterApi`); judges WITHOUT Freighter click **Generate & Fund Agent Wallet (Friendbot)** to test end-to-end in 10 seconds.
   - Features a **5-stage live x402 wire inspector** (`01 Probe` → `02 HTTP 402` → `03 Sign XDR` → `04 Horizon/Soroban 200` → `05 Replay Attack 409`) plus an inline **Soroban Contract Receipt & Budget Explorer**.

4. **Standalone Headless Autonomous AI Agent CLI (`npm run demo:agent`)**:
   - Zero-setup Node.js script (`scripts/agent-client.mjs`) that discovers `/.well-known/x402.json` & `/mcp`, reads live Soroban contract state, funds via Friendbot, handles `HTTP 402` automatically under hard spend caps, settles real REST + MCP calls on Stellar Testnet, and verifies `HTTP 409` replay blocking.

5. **Automated Test Rigor (41/41 Passing Tests)**:
   - **28/28** TypeScript/Vitest tests (multi-asset XLM/USDC pricing, Soroban RPC verification & endpoints, Freighter wallet flow, replay protection, MCP JSON-RPC 2.0, spend-capped agent SDK) + **13/13** Rust `cargo test` Soroban contract unit tests.

---

## Verifiable On-Chain Stellar Testnet References

- **Soroban Escrow Contract (`orbit402_escrow`):**
  - Contract ID: `CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
  - Explorer: `https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
  - Live Worker RPC Stats: `https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/stats`
  - Live Worker RPC Receipt: `https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/receipt/fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265`
  - Live Worker RPC Budget: `https://orbit402-stellar-mcp.uulltcy.workers.dev/api/v1/soroban/budget/GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3`
- **Merchant Treasury Account (Public Testnet — Zero Server Private Keys):**
  - `GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`
  - Explorer: `https://stellar.expert/explorer/testnet/account/GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`
- **Verified Live Soroban Contract Transactions (Ledgers `#6432177`–`#6432187`):**
  1. `uploadWasm`: `fb25c5d147edd074ba60466745ea1ecc98eef504ecd87f7933dd22574f252b01`
  2. `deployContract`: `8ff686f0e24964f0863a92a24c26fde755c7e7e129295493594ffe4e5df61895`
  3. `initialize`: `11f3a28ef2b4835e426a561a2758d0f1c9e00a28cd7cd299ae6519dd3299b6b4`
  4. `pay_for_tool` (`0.05 XLM`, `dex_route_optimizer`): `9a468a017153090e78c43e8ec51dacc443faf26a76e856880217610f6dfb171f`
  5. `deposit_budget` (`0.20 XLM`): `0d9ee72ecac5cd08335bc0b8742b039682d07b4400b77626d642b001fbff06b5`
  6. `spend_budget` (`0.03 XLM`, `account_soroban_inspector`): `436c1bb1a2a52c55bb570fb5da21d266ecc3d366bda1032d5d9054253d323321`
  7. `withdraw_budget` (`0.02 XLM`): `929cd5498db3b93c2eaccfcb10835efc55c123e1aec404c562519e7d529eb45f`
- **Verified Live Gateway & Autonomous Agent CLI Transactions (Ledgers `#6432253`–`#6432262`):**
  1. Agent CLI REST `POST /api/v1/dex/route` (`tx-envelope`, `0.05 XLM`, Ledger `#6432260`): `2d636c80361ff8abc348ced08d45ab678f94b5071c5da68dcba3384ca3625f60`
  2. Agent CLI MCP `stellar_account_soroban_inspector` on `CAJCLYT3...` (`tx-hash`, `0.03 XLM`, Ledger `#6432262`): `a4a88321c400ab2f818aaa35125b4fa0a3e442373b28bb27f4104fd3a5ebc306`
  3. E2E REST `POST /api/v1/dex/route` (`tx-envelope`, `0.05 XLM`, Ledger `#6432253`): `c16a27e5b463950c23a4e4d9ab6b417432606d4dff8f3ac261b6cc7f7fd5c08f`
  4. E2E MCP `stellar_account_soroban_inspector` (`tx-hash`, `0.03 XLM`, Ledger `#6432255`): `9f021b4bfa6397579e8b3e29cccc7bb69b17cb7cabc5f82d1d4c1f4aabd7ba6a`
  5. E2E REST `POST /api/v1/verify-tx` (`tx-envelope`, `0.02 XLM`, Ledger `#6432257`): `52c13991d91410e90ea4d891b38325884b45f1d198f595068f37aca11386630a`

---

## Demo Recording Guide
See [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) for a tight, judge-ready 90-second screen-recording script.
