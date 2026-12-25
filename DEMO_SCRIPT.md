# Orbit402 — 90-Second Judge Demo Recording Script

**Target Duration:** 85–90 seconds · **Resolution:** 1920×1080 (clean browser + terminal split or tab switch)  
**Pre-flight (10 seconds before hitting Record):**
- Browser Tab 1: `https://orbit402-stellar-mcp.uulltcy.workers.dev` (hard-refreshed, zoomed to 100%)
- Browser Tab 2: `https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`
- Terminal ready in `d:\Claude code\earning-ops\stellar-full-orbit` with command pre-typed (not yet pressed): `npm run demo:agent`

---

## Scene-by-Scene Script (90 Seconds)

### [0:00 – 0:15] Hook & Live Telemetry (Browser Tab 1)
- **Visual:** Show the top of `https://orbit402-stellar-mcp.uulltcy.workers.dev`. Point cursor across the 5 live telemetry tiles: **Horizon Latest Ledger**, **Soroban Testnet RPC**, **Soroban Escrow Contract (`CAJCLYT3…MWTE`, `2 calls · 0.08 XLM on-chain`)**, **Gateway Settlements**, and **Merchant Treasury**.
- **Narration:**
  > "This is **Orbit402**—a live **HTTP 402 (`x402` v2) AI Agent Payment Gateway**, **Rust Soroban escrow smart contract**, and **Streamable HTTP Remote MCP server** running on Stellar Testnet. Zero API keys, zero server private keys, and sub-5-second Stellar finality."

### [0:15 – 0:30] Dual Wallet Setup: Real Freighter OR 10-Second Friendbot (Browser Tab 1)
- **Visual:**
  1. Click the **Freighter Browser Wallet** tab briefly to show real Freighter detection & 1-click connect.
  2. Click back to **Instant Friendbot Agent (10s)** and click **Generate & Fund Agent Wallet (Friendbot)**. Wait ~4 seconds for the `10,000.0000 XLM` Testnet balance to appear.
  3. Briefly highlight the **x402 Payment Asset** dropdown (`Native XLM` + `Testnet USDC SAC`) and **Max Units / Call** spend guard.
- **Narration:**
  > "Judges with Freighter can connect and sign real Testnet XDRs directly—or anyone can click Friendbot for an instant in-browser Ed25519 agent wallet with hard per-call and session spend caps and multi-asset XLM and USDC SAC pricing."

### [0:30 – 0:52] Live HTTP 402 → Sign → Stellar Finality → HTTP 409 Replay Shield (Browser Tab 1)
- **Visual:**
  1. Keep `stellar_dex_route_optimizer — 0.05 XLM / 0.01 USDC` selected and click **Run Live x402 Paid Call**.
  2. Watch the **5-Stage Interactive x402 Protocol Wire Inspector** light up in real time:
     - `01 PROBE` → `02 HTTP 402 PAYMENT-REQUIRED` (HMAC-signed quote + memo) → `03 SIGN XDR` → `04 SETTLE` (HTTP 200 + live Stellar ledger # and real SDEX route JSON on the right!).
  3. Immediately click the red **Test Replay Attack (HTTP 409)** button. Stage `05 SHIELD` flashes red with `HTTP 409 · REPLAY_DETECTED`.
- **Narration:**
  > "Watch the live wire protocol: unpaid probe triggers `HTTP 402` with an HMAC-signed `PAYMENT-REQUIRED` quote, the wallet signs a memo-bound Stellar transaction, Horizon finalizes it in seconds, and we get live SDEX routing data. Re-submitting the exact same payment proof is immediately blocked with `HTTP 409 REPLAY_DETECTED`."

### [0:52 – 1:10] Live Soroban `orbit402_escrow` On-Chain Storage & Explorer (Browser Tab 1 → Tab 2)
- **Visual:**
  1. Scroll to **Live Soroban `orbit402_escrow` On-Chain Reader** on the right (pre-filled with settled `challenge_hash` `fd34d87f…` and test agent `GCKJY…`).
  2. Click **Query Receipt** → shows live `Receipt` JSON (`dex_route_optimizer`, `0.05 XLM`, ledger `#6432183`) pulled straight from `soroban-testnet.stellar.org`.
  3. Click **Query Budget** → shows `0.15 XLM` (`1500000` stroops) live agent escrow balance.
  4. Switch briefly to **Tab 2 (Stellar.Expert)** showing contract `CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE` and its verified Testnet invocations.
- **Narration:**
  > "For on-chain autonomous agent budgets, our Rust Soroban contract `orbit402_escrow` stores immutable receipts and agent escrow balances directly on Stellar Testnet—verified live here via Soroban RPC and on Stellar.Expert."

### [1:10 – 1:30] Headless Autonomous AI Agent CLI + Close (Terminal)
- **Visual:** Switch to Terminal and press Enter on `npm run demo:agent`. Let the 6 steps stream cleanly: `/.well-known/x402.json` discovery → `/mcp` tools → Friendbot → paid REST DEX route (`HTTP 200`) → `HTTP 409` replay block → paid MCP Soroban contract inspection (`HTTP 200`) + Explorer links.
- **Narration:**
  > "Finally, any headless AI agent or MCP client can run `npm run demo:agent`—discovering our endpoints, paying real Testnet XLM over both REST and Streamable HTTP MCP, and verifying replay protection automatically. 41 automated tests passing across Rust and TypeScript—live now on Stellar Testnet!"
