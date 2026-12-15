# DoraHacks Submission Package — Stellar Hacks: Full Orbit

Ready-to-paste fields for submitting **Orbit402** to **Stellar Hacks: Full Orbit** (`https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail`).

---

## BUIDL Title
**Orbit402 — Stellar x402 AI Agent Payment Gateway & Remote MCP Server**

## One-Line Tagline
HTTP 402 pay-per-call AI agent payment gateway and Streamable HTTP Remote MCP server settling natively on Stellar Testnet with spend-capped agent wallets and Cloudflare KV replay protection.

## Live Demo URL
`https://orbit402-stellar-mcp.uulltcy.workers.dev`

## Public Git Repository URL
*(Push `d:\Claude code\earning-ops\stellar-full-orbit` to a public GitHub repo under your account, e.g. `https://github.com/<your-username>/orbit402-stellar-mcp`, and paste the public URL here.)*

## Category / Theme Alignment (Stellar 2026 Full Orbit)
- **AI Agent Payments (`x402` v2 on `stellar:testnet`)** — Genuine HTTP `402 Payment Required` flow (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`) supporting both Facilitator (`tx-envelope`) and Direct (`tx-hash`) Stellar Testnet settlement.
- **Spend-Capped Agent Wallets** — Built-in `Orbit402AgentClient` SDK + browser sandbox enforcing strict per-call (`maxPerCallXlm`) and session (`maxSessionXlm`) XLM spend limits before signing any transaction.
- **Streamable HTTP Remote MCP + Permissionless Stellar Intelligence** — Ready to connect to any MCP-compatible AI agent (`/mcp`), offering paid tools backed 100% by live Stellar Horizon Testnet & Soroban Testnet RPC data (SDEX orderbook & path-payment route optimizer, Account & Soroban contract instance inspector, and cryptographic tx receipt auditor).

---

## Detailed Project Description (Copy-Paste into DoraHacks BUIDL Form)

### Problem
AI agents increasingly consume external tools and on-chain data via the Model Context Protocol (MCP) and HTTP APIs, yet monetization still relies on human-managed API keys, credit cards, and monthly subscriptions. At the same time, giving an autonomous LLM agent unconstrained wallet signing access risks runaway spend loops.

### Solution: Orbit402
**Orbit402** turns any Stellar-powered API or MCP tool into a zero-signup, pay-per-call service settled in real XLM on **Stellar Testnet (`stellar:testnet`)**, deployed globally on Cloudflare Workers:

1. **Cryptographically Bound x402 v2 Protocol**:
   - Unpaid requests return `HTTP 402` with a base64-encoded `PAYMENT-REQUIRED` header containing an HMAC-SHA256 signed quote (`challengeId`, `resource`, `amount`, `payTo`, `expiresAt`, and a 21-byte Stellar `Memo.text("o402:<challengeId>")`).
   - Clients retry with `PAYMENT-SIGNATURE` using either **`tx-envelope`** (Orbit402 inspects the signed XDR with `@stellar/stellar-sdk` and submits to Horizon Testnet) or **`tx-hash`** (client submits directly to Horizon and Orbit402 verifies finality, freshness, memo binding, and payment operations on-chain).
   - **Cloudflare KV Replay Protection (`ORBIT402_KV`)**: Re-using any previously settled transaction hash is immediately rejected with `HTTP 409 Conflict` (`REPLAY_DETECTED`).
   - **Zero Server Private Keys**: The gateway only stores the public merchant address (`GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`).

2. **Built-in Streamable HTTP Remote MCP Server (`/mcp`)**:
   - Exposes free discovery/telemetry tools (`orbit_pricing_catalog`, `orbit_network_pulse`) and three x402-monetized Stellar intelligence tools (`stellar_dex_route_optimizer`, `stellar_account_soroban_inspector`, `stellar_tx_receipt_auditor`) over both REST (`/api/v1/*`) and MCP JSON-RPC 2.0 (`/mcp`), plus standard `/.well-known/x402.json` and `/.well-known/mcp.json` discovery documents.

3. **Spend-Capped Agent Wallet SDK & 10-Second Judge Playground**:
   - Open `https://orbit402-stellar-mcp.uulltcy.workers.dev` to generate an ephemeral Testnet wallet locally in your browser, fund it via Testnet Friendbot in one click, set per-call and session XLM budget caps, execute real Stellar Testnet paid calls (REST or MCP), test the `409 Conflict` replay blocker, and inspect live KV-persisted on-chain receipts.

---

## Verifiable On-Chain Stellar Testnet References

- **Merchant Treasury Account (Testnet):**
  - `GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`
  - Explorer: `https://stellar.expert/explorer/testnet/account/GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`
- **Verified Live x402 Settlement Transactions (Stellar Testnet):**
  1. **DEX Route Optimizer (`tx-envelope`, `0.05 XLM`, Ledger `#6261915`):**
     - Hash: `69739db153a05b0e4f7a429a958ddb5a85af078198f744554a7011ff406a75e7`
     - Horizon: `https://horizon-testnet.stellar.org/transactions/69739db153a05b0e4f7a429a958ddb5a85af078198f744554a7011ff406a75e7`
     - Explorer: `https://stellar.expert/explorer/testnet/tx/69739db153a05b0e4f7a429a958ddb5a85af078198f744554a7011ff406a75e7`
  2. **MCP Soroban Contract Inspector (`tx-hash`, `0.03 XLM`, Ledger `#6261917`):**
     - Hash: `31bd83d397814ccc0aa16cc1b91fff77e4fbbc8753162709eab43d7c3f23b2fb`
     - Horizon: `https://horizon-testnet.stellar.org/transactions/31bd83d397814ccc0aa16cc1b91fff77e4fbbc8753162709eab43d7c3f23b2fb`
     - Explorer: `https://stellar.expert/explorer/testnet/tx/31bd83d397814ccc0aa16cc1b91fff77e4fbbc8753162709eab43d7c3f23b2fb`
  3. **Tx Receipt Auditor (`tx-envelope`, `0.02 XLM`, Ledger `#6261919`):**
     - Hash: `bf7c16656dbabad80276f09e783f22ae7dac7d89b4bb7888fde974d103158585`
     - Horizon: `https://horizon-testnet.stellar.org/transactions/bf7c16656dbabad80276f09e783f22ae7dac7d89b4bb7888fde974d103158585`
     - Explorer: `https://stellar.expert/explorer/testnet/tx/bf7c16656dbabad80276f09e783f22ae7dac7d89b4bb7888fde974d103158585`
- **Inspected Soroban Contract (Testnet USDC SAC):**
  - `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

---

## Pre-Submission Checklist (for Human Submitter)

- [ ] Push `d:\Claude code\earning-ops\stellar-full-orbit` to a **public GitHub repository** (`git remote add origin ... && git push -u origin main`).
- [ ] Confirm zero secrets in git history (`git status`, no `.dev.vars` or `S...` Stellar secret keys).
- [ ] Submit BUIDL on `https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail` before **2026-12-29 20:00 UTC** (demo video is optional; live URL + public repo + Testnet tx hashes are included).
- [ ] Provide your eligible Stellar Mainnet `G...` payout address in DoraHacks when prompted for XLM prize distribution.
