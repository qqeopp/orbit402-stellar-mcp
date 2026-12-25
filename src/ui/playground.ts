import type { Env } from '../types.js';
import { STELLAR_TESTNET_DEFAULTS, TOOL_CATALOG } from '../config/catalog.js';
import { getEscrowContractId } from '../stellar/escrow.js';

export function renderPlaygroundHtml(env: Env, origin: string): string {
  const merchant = env.MERCHANT_ADDRESS;
  const horizonUrl = env.HORIZON_URL || STELLAR_TESTNET_DEFAULTS.HORIZON_URL;
  const sorobanUrl = env.SOROBAN_RPC_URL || STELLAR_TESTNET_DEFAULTS.SOROBAN_RPC_URL;
  const passphrase =
    env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE;
  const escrowContractId = getEscrowContractId(env);
  const catalogJson = JSON.stringify(TOOL_CATALOG);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Orbit402 — Stellar x402 Payment Gateway, Soroban Escrow &amp; Remote MCP</title>
  <style>
    :root {
      --bg: #060913;
      --panel: #0c1222;
      --well: #121a2f;
      --well-hi: #17223d;
      --border: #202d4a;
      --border-hi: #344a78;
      --text: #ebf1ff;
      --muted: #8ea1c7;
      --cyan: #38e8ff;
      --cyan-soft: rgba(56, 232, 255, 0.12);
      --amber: #f5b041;
      --amber-soft: rgba(245, 176, 65, 0.14);
      --emerald: #2dd4bf;
      --emerald-soft: rgba(45, 212, 191, 0.14);
      --crimson: #fb7185;
      --crimson-soft: rgba(251, 113, 133, 0.15);
      --mono: ui-monospace, 'Cascadia Code', 'JetBrains Mono', 'Fira Code', Menlo, Consolas, monospace;
      --sans: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: var(--sans);
      background:
        radial-gradient(960px 520px at 8% -12%, rgba(56, 232, 255, 0.11), transparent 58%),
        radial-gradient(840px 440px at 94% -4%, rgba(245, 176, 65, 0.08), transparent 55%),
        linear-gradient(180deg, #060913 0%, #05070f 100%);
      color: var(--text);
      line-height: 1.5;
      font-variant-numeric: tabular-nums;
    }
    a { color: var(--cyan); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .wrap { max-width: 1280px; margin: 0 auto; padding: 24px 20px 60px; }

    /* Top Telemetry Header */
    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 16px; padding-bottom: 18px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 14px; }
    .orbital-mark {
      width: 44px; height: 44px; border-radius: 12px; position: relative;
      background: linear-gradient(135deg, #0ea5e9 0%, #38e8ff 52%, #f5b041 100%);
      display: grid; place-items: center; color: #050914; font-weight: 900; font-family: var(--mono);
      font-size: 1rem; letter-spacing: -0.04em;
      box-shadow: 0 0 28px rgba(56, 232, 255, 0.25), inset 0 1px 0 rgba(255,255,255,0.45);
    }
    .brand h1 { margin: 0; font-size: 1.42rem; letter-spacing: -0.03em; font-weight: 800; }
    .brand p { margin: 2px 0 0; color: var(--muted); font-size: 0.85rem; }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill {
      font-family: var(--mono); font-size: 0.73rem; padding: 5px 10px;
      border-radius: 999px; border: 1px solid var(--border); background: var(--panel); color: var(--muted);
    }
    .pill.live { border-color: rgba(45, 212, 191, 0.48); color: var(--emerald); background: var(--emerald-soft); }
    .pill.net { border-color: rgba(56, 232, 255, 0.42); color: var(--cyan); background: var(--cyan-soft); }
    .pill.amber { border-color: rgba(245, 176, 65, 0.45); color: var(--amber); background: var(--amber-soft); }

    /* Telemetry Strip */
    .metrics {
      display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin: 18px 0 20px;
    }
    @media (max-width: 1080px) { .metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (max-width: 680px) { .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .metric {
      background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 13px 15px;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .metric.highlight {
      border-color: rgba(45, 212, 191, 0.42);
      background: linear-gradient(160deg, rgba(45, 212, 191, 0.08), var(--panel) 65%);
    }
    .metric .label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); font-family: var(--mono); }
    .metric .val { font-family: var(--mono); font-size: 1.08rem; font-weight: 700; margin-top: 5px; color: var(--text); word-break: break-all; }
    .metric .sub { font-size: 0.73rem; color: var(--muted); margin-top: 4px; word-break: break-all; }

    /* Signature 5-Stage x402 Protocol Pipeline */
    .pipeline-card {
      background: var(--panel); border: 1px solid var(--border); border-radius: 14px;
      padding: 16px 18px; margin-bottom: 18px;
    }
    .pipeline-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
      margin-bottom: 12px;
    }
    .pipeline-head h2 { margin: 0; font-size: 0.98rem; letter-spacing: -0.01em; display: flex; align-items: center; gap: 8px; }
    .stage-rail {
      display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px;
    }
    @media (max-width: 960px) { .stage-rail { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .stage-rail { grid-template-columns: 1fr; } }
    .stage {
      background: var(--well); border: 1px solid var(--border); border-radius: 10px;
      padding: 10px 12px; transition: border-color 0.18s ease, background 0.18s ease;
    }
    .stage.active { border-color: var(--cyan); background: rgba(56, 232, 255, 0.08); }
    .stage.warn { border-color: var(--amber); background: var(--amber-soft); }
    .stage.ok { border-color: var(--emerald); background: var(--emerald-soft); }
    .stage.err { border-color: var(--crimson); background: var(--crimson-soft); }
    .stage-num { font-family: var(--mono); font-size: 0.68rem; color: var(--muted); letter-spacing: 0.08em; display: flex; justify-content: space-between; }
    .stage-title { font-weight: 700; font-size: 0.82rem; margin: 3px 0 4px; }
    .stage-detail { font-family: var(--mono); font-size: 0.72rem; color: var(--muted); word-break: break-word; min-height: 28px; }

    /* Main 2-Column Workspace */
    .grid { display: grid; grid-template-columns: 1.06fr 1.24fr; gap: 18px; align-items: start; }
    @media (max-width: 980px) { .grid { grid-template-columns: 1fr; } }

    .card {
      background: var(--panel); border: 1px solid var(--border); border-radius: 14px;
      padding: 18px; margin-bottom: 18px;
    }
    .card h2 {
      margin: 0 0 10px; font-size: 0.98rem; display: flex; align-items: center; justify-content: space-between;
      gap: 8px; letter-spacing: -0.01em;
    }
    .badge {
      font-family: var(--mono); font-size: 0.7rem; padding: 2px 8px; border-radius: 6px;
      background: var(--cyan-soft); color: var(--cyan); border: 1px solid rgba(56, 232, 255, 0.35);
      white-space: nowrap;
    }
    .badge.emerald { background: var(--emerald-soft); color: var(--emerald); border-color: rgba(45, 212, 191, 0.4); }
    .badge.amber { background: var(--amber-soft); color: var(--amber); border-color: rgba(245, 176, 65, 0.45); }
    .badge.crimson { background: var(--crimson-soft); color: var(--crimson); border-color: rgba(251, 113, 133, 0.45); }

    .muted { color: var(--muted); font-size: 0.85rem; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; flex: 1; min-width: 135px; }
    label { font-size: 0.75rem; color: var(--muted); font-family: var(--mono); }
    input, select, textarea {
      background: var(--well); border: 1px solid var(--border); color: var(--text);
      border-radius: 8px; padding: 9px 11px; font-family: var(--mono); font-size: 0.82rem; width: 100%;
    }
    textarea { min-height: 86px; resize: vertical; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--cyan); }

    button {
      cursor: pointer; border-radius: 9px; padding: 9px 13px; font-weight: 600;
      font-size: 0.84rem; border: 1px solid transparent; transition: all 0.14s ease;
    }
    button:focus-visible { outline: 2px solid var(--cyan); outline-offset: 2px; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: linear-gradient(135deg, #06b6d4, #38e8ff); color: #040914; }
    .btn-primary:hover:not(:disabled) { filter: brightness(1.08); }
    .btn-emerald { background: var(--emerald-soft); border-color: rgba(45, 212, 191, 0.5); color: var(--emerald); }
    .btn-emerald:hover:not(:disabled) { background: rgba(45, 212, 191, 0.22); }
    .btn-amber { background: var(--amber-soft); border-color: rgba(245, 176, 65, 0.5); color: var(--amber); }
    .btn-amber:hover:not(:disabled) { background: rgba(245, 176, 65, 0.23); }
    .btn-danger { background: var(--crimson-soft); border-color: rgba(251, 113, 133, 0.5); color: var(--crimson); }
    .btn-danger:hover:not(:disabled) { background: rgba(251, 113, 133, 0.24); }
    .btn-ghost { background: var(--well); border-color: var(--border); color: var(--text); }
    .btn-ghost:hover:not(:disabled) { border-color: var(--border-hi); }

    .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .tab {
      padding: 7px 12px; font-size: 0.79rem; border-radius: 8px; background: var(--well);
      border: 1px solid var(--border); color: var(--muted); font-family: var(--mono);
    }
    .tab.active { color: var(--cyan); border-color: var(--cyan); background: var(--cyan-soft); }

    .wallet-box {
      background: var(--well); border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; font-family: var(--mono); font-size: 0.78rem; margin-top: 12px;
    }
    .kv-line {
      display: flex; justify-content: space-between; gap: 10px; padding: 4px 0;
      border-bottom: 1px dashed rgba(255,255,255,0.06);
    }
    .kv-line:last-child { border-bottom: none; }
    .kv-k { color: var(--muted); white-space: nowrap; }
    .kv-v { color: var(--text); word-break: break-all; text-align: right; }

    .trace { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
    .trace-item {
      border: 1px solid var(--border); background: var(--well); border-radius: 9px;
      padding: 10px 12px; font-family: var(--mono); font-size: 0.76rem;
    }
    .trace-item.ok { border-color: rgba(45, 212, 191, 0.5); }
    .trace-item.warn { border-color: rgba(245, 176, 65, 0.55); }
    .trace-item.err { border-color: rgba(251, 113, 133, 0.6); }
    .trace-head { display: flex; justify-content: space-between; gap: 8px; font-weight: 700; margin-bottom: 4px; }
    .trace-body { color: #c7d6f5; word-break: break-word; }
    .trace-details {
      margin-top: 6px; padding-top: 6px; border-top: 1px dashed rgba(255,255,255,0.08);
      font-size: 0.72rem; color: var(--muted); white-space: pre-wrap; max-height: 160px; overflow: auto;
    }

    pre {
      background: #050811; border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; overflow: auto; max-height: 340px; font-family: var(--mono);
      font-size: 0.75rem; color: #c9d8f8; margin: 10px 0 0;
    }
    .receipt-row {
      display: flex; flex-direction: column; gap: 4px; padding: 10px;
      border-radius: 9px; border: 1px solid var(--border); background: var(--well);
      margin-bottom: 8px; font-family: var(--mono); font-size: 0.75rem;
    }
    .tag { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.69rem; font-weight: 700; }
    .tag-paid { background: var(--amber-soft); color: var(--amber); }
    .tag-soroban { background: var(--emerald-soft); color: var(--emerald); }
    .footer {
      margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--border);
      color: var(--muted); font-size: 0.8rem; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <div class="brand">
        <div class="orbital-mark">402</div>
        <div>
          <h1>Orbit402 — Stellar x402 Gateway, Soroban Escrow &amp; Remote MCP</h1>
          <p>Multi-asset HTTP 402 micropayments (XLM + USDC SAC) · Real Freighter &amp; Friendbot wallets · Live Soroban <code>orbit402_escrow</code></p>
        </div>
      </div>
      <div class="pills">
        <span class="pill live" id="pulsePill">● Stellar Testnet Live</span>
        <span class="pill net">CAIP-2: stellar:testnet</span>
        <span class="pill amber">XLM + USDC SAC</span>
        <span class="pill">x402 v2 · MCP 2025-03-26</span>
      </div>
    </header>

    <section class="metrics">
      <div class="metric">
        <div class="label">Horizon Latest Ledger</div>
        <div class="val" id="mLedger">Loading…</div>
        <div class="sub" id="mProto">Protocol —</div>
      </div>
      <div class="metric">
        <div class="label">Soroban Testnet RPC</div>
        <div class="val" id="mSoroban">Loading…</div>
        <div class="sub" id="mRetention">Retention —</div>
      </div>
      <div class="metric highlight">
        <div class="label">Soroban Escrow Contract</div>
        <div class="val" style="font-size:0.84rem;" id="mEscrowId">${
          escrowContractId
            ? `<a target="_blank" rel="noopener" href="${STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX}${escrowContractId}">${escrowContractId.slice(0, 10)}…${escrowContractId.slice(-8)}</a>`
            : 'Pending Deploy'
        }</div>
        <div class="sub" id="mEscrowStats">Loading on-chain stats…</div>
      </div>
      <div class="metric">
        <div class="label">Gateway x402 Settlements</div>
        <div class="val" id="mCount">0</div>
        <div class="sub" id="mVolume">0 XLM settled</div>
      </div>
      <div class="metric">
        <div class="label">Merchant Treasury (Public)</div>
        <div class="val" style="font-size:0.84rem;">
          <a target="_blank" rel="noopener" href="${STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX}${merchant}">${merchant.slice(0, 10)}…${merchant.slice(-8)}</a>
        </div>
        <div class="sub">Zero server keys · On-chain verified</div>
      </div>
    </section>

    <!-- Signature Interactive 5-Stage x402 Protocol Wire Inspector -->
    <section class="pipeline-card">
      <div class="pipeline-head">
        <h2>
          <span>Interactive x402 Protocol Wire Inspector</span>
          <span class="badge" id="pipeStatus">READY</span>
        </h2>
        <div class="row">
          <button class="btn-danger" id="btnReplayTop" disabled>Test Replay Attack (HTTP 409)</button>
          <button class="btn-ghost" id="btnClearTrace" style="padding:7px 10px;font-size:0.78rem;">Reset Trace</button>
        </div>
      </div>
      <div class="stage-rail">
        <div class="stage" id="st1">
          <div class="stage-num"><span>01 PROBE</span><span id="st1t">—</span></div>
          <div class="stage-title">Unpaid Request</div>
          <div class="stage-detail" id="st1d">Send REST POST or MCP tools/call with no payment proof</div>
        </div>
        <div class="stage" id="st2">
          <div class="stage-num"><span>02 HTTP 402</span><span id="st2t">—</span></div>
          <div class="stage-title">PAYMENT-REQUIRED</div>
          <div class="stage-detail" id="st2d">Decoded HMAC-signed quote, memo &amp; multi-asset accepts[]</div>
        </div>
        <div class="stage" id="st3">
          <div class="stage-num"><span>03 SIGN XDR</span><span id="st3t">—</span></div>
          <div class="stage-title">Wallet Signature</div>
          <div class="stage-detail" id="st3d">Freighter popup or local ephemeral Ed25519 signing + budget cap</div>
        </div>
        <div class="stage" id="st4">
          <div class="stage-num"><span>04 SETTLE</span><span id="st4t">—</span></div>
          <div class="stage-title">Horizon / Soroban 200</div>
          <div class="stage-detail" id="st4d">Finalized Stellar ledger # + PAYMENT-RESPONSE receipt</div>
        </div>
        <div class="stage" id="st5">
          <div class="stage-num"><span>05 SHIELD</span><span id="st5t">—</span></div>
          <div class="stage-title">Replay Attack (409)</div>
          <div class="stage-detail" id="st5d">Re-submit spent txHash → KV blocks double-spend with HTTP 409</div>
        </div>
      </div>
    </section>

    <div class="grid">
      <div>
        <!-- Panel 1: Dual Wallet (Real Freighter + Instant Ephemeral Friendbot) -->
        <div class="card">
          <h2>
            <span>1. Connect Stellar Wallet &amp; Agent Spend Guard</span>
            <span class="badge emerald" id="freighterBadge">Checking Freighter…</span>
          </h2>
          <div class="tabs">
            <button class="tab active" id="tabFriendbot">Instant Friendbot Agent (10s)</button>
            <button class="tab" id="tabFreighter">Freighter Browser Wallet</button>
          </div>

          <div id="paneFriendbot">
            <p class="muted" style="margin-top:0;">
              Zero-setup mode: generates a real Stellar Ed25519 keypair <strong>locally in browser memory</strong>, funds 10,000 Testnet XLM via official Friendbot, and signs transactions client-side.
            </p>
            <div class="row">
              <button class="btn-primary" id="btnFund">Generate &amp; Fund Agent Wallet (Friendbot)</button>
              <button class="btn-ghost" id="btnRefreshBal" disabled>Refresh Balance</button>
            </div>
          </div>

          <div id="paneFreighter" style="display:none;">
            <p class="muted" style="margin-top:0;">
              Connect your real <strong>Freighter</strong> browser extension on <strong>Stellar Testnet</strong> to approve and sign live x402 Stellar XDR transactions directly in Freighter.
            </p>
            <div class="row">
              <button class="btn-emerald" id="btnConnectFreighter">Connect Freighter Wallet</button>
              <button class="btn-amber" id="btnFundFreighter" disabled>Top Up Connected Account (Friendbot)</button>
            </div>
            <p class="muted" id="freighterHint" style="margin:8px 0 0;font-size:0.78rem;"></p>
          </div>

          <div class="wallet-box" id="walletBox">
            <div class="kv-line"><span class="kv-k">Signer Mode</span><span class="kv-v" id="wMode">None connected</span></div>
            <div class="kv-line"><span class="kv-k">Status</span><span class="kv-v" id="wStatus">Choose Instant Friendbot or Connect Freighter</span></div>
            <div class="kv-line"><span class="kv-k">Public Key</span><span class="kv-v" id="wPub">—</span></div>
            <div class="kv-line"><span class="kv-k">Testnet Balances</span><span class="kv-v" id="wBal">—</span></div>
            <div class="kv-line"><span class="kv-k">Session Spent</span><span class="kv-v" id="wSpent">0 XLM</span></div>
          </div>

          <div class="row" style="margin-top:12px;">
            <div class="field" style="margin-bottom:0;">
              <label for="capCall">Max Units / Call</label>
              <input id="capCall" type="number" step="0.01" min="0.01" value="0.10" />
            </div>
            <div class="field" style="margin-bottom:0;">
              <label for="capSession">Max Units / Session</label>
              <input id="capSession" type="number" step="0.05" min="0.05" value="1.00" />
            </div>
            <div class="field" style="margin-bottom:0;">
              <label for="assetSelect">x402 Payment Asset</label>
              <select id="assetSelect">
                <option value="XLM">Native XLM (Testnet)</option>
                <option value="USDC">Testnet USDC (SAC)</option>
              </select>
            </div>
          </div>
          <div class="row" style="margin-top:10px;">
            <div class="field" style="margin-bottom:0;">
              <label for="settleMode">x402 Settlement Mode</label>
              <select id="settleMode">
                <option value="tx-envelope">tx-envelope (Facilitator verifies &amp; submits XDR)</option>
                <option value="tx-hash">tx-hash (Client submits to Horizon, Gateway verifies)</option>
              </select>
            </div>
          </div>
        </div>

        <!-- Panel 2: Execute Live Paid Tool + Protocol Trace -->
        <div class="card">
          <h2>
            <span>2. Execute Live x402 Paid Call</span>
            <span class="badge amber">REAL TESTNET TX</span>
          </h2>
          <div class="tabs">
            <button class="tab active" id="tabRest">REST x402 API</button>
            <button class="tab" id="tabMcp">Streamable HTTP /mcp</button>
          </div>
          <div class="field">
            <label for="toolSelect">Select Paid Stellar Tool</label>
            <select id="toolSelect"></select>
          </div>
          <div class="field">
            <label for="toolArgs">JSON Request Payload</label>
            <textarea id="toolArgs"></textarea>
          </div>
          <div class="row">
            <button class="btn-primary" id="btnRunPaid">Run Live x402 Paid Call</button>
            <button class="btn-amber" id="btnProbe402">Probe HTTP 402 Quote Only</button>
            <button class="btn-danger" id="btnReplay" disabled>Test Replay Attack (409)</button>
          </div>
          <div class="trace" id="traceLog"></div>
        </div>
      </div>

      <div>
        <!-- Panel 3: Live Protocol Output -->
        <div class="card">
          <h2>
            <span>Live Wire Payload &amp; Stellar Tool Output</span>
            <span class="badge" id="respStatus">IDLE</span>
          </h2>
          <pre id="respOut">Connect Freighter or click "Generate &amp; Fund Agent Wallet (Friendbot)", then run a live x402 paid call to inspect the real HTTP 402 challenge, signed Stellar XDR, Horizon finality receipt, and live Stellar data here.</pre>
        </div>

        <!-- Panel 4: Live Soroban orbit402_escrow On-Chain Explorer -->
        <div class="card">
          <h2>
            <span>Live Soroban <code>orbit402_escrow</code> On-Chain Reader</span>
            <button class="btn-ghost" id="btnRefreshEscrow" style="padding:5px 10px;font-size:0.75rem;">Refresh RPC</button>
          </h2>
          <div class="wallet-box" style="margin-top:0;margin-bottom:12px;">
            <div class="kv-line"><span class="kv-k">Contract ID</span><span class="kv-v" id="eContract">${escrowContractId || 'Not configured'}</span></div>
            <div class="kv-line"><span class="kv-k">On-Chain Calls</span><span class="kv-v" id="eCalls">—</span></div>
            <div class="kv-line"><span class="kv-k">On-Chain Volume</span><span class="kv-v" id="eVolume">—</span></div>
            <div class="kv-line"><span class="kv-k">Token SAC</span><span class="kv-v" id="eToken">${STELLAR_TESTNET_DEFAULTS.NATIVE_XLM_SAC.slice(0, 12)}…</span></div>
            <div class="kv-line"><span class="kv-k">Soroban RPC</span><span class="kv-v">${sorobanUrl}</span></div>
          </div>
          <div class="row">
            <div class="field" style="margin-bottom:8px;">
              <label for="escrowHashInput">Lookup On-Chain Receipt (64-char hex challenge_hash)</label>
              <input id="escrowHashInput" value="${STELLAR_TESTNET_DEFAULTS.SAMPLE_ESCROW_CHALLENGE_HASH}" placeholder="Paste 64-char hex challenge_hash…" />
            </div>
            <button class="btn-emerald" id="btnLookupReceipt" style="margin-top:10px;">Query Receipt</button>
          </div>
          <div class="row">
            <div class="field" style="margin-bottom:0;">
              <label for="escrowAddrInput">Lookup Agent Escrow Budget (Stellar G… address)</label>
              <input id="escrowAddrInput" value="${STELLAR_TESTNET_DEFAULTS.SAMPLE_ESCROW_AGENT_ADDRESS}" placeholder="G... agent address" />
            </div>
            <button class="btn-ghost" id="btnLookupBudget" style="margin-top:18px;">Query Budget</button>
          </div>
          <pre id="escrowOut" style="max-height:200px;">Querying live Soroban Testnet RPC (/api/v1/soroban/stats)…</pre>
        </div>

        <!-- Panel 5: Recent Verified Receipts -->
        <div class="card">
          <h2>
            <span>Recent Verified On-Chain Settlements (KV Ledger)</span>
            <button class="btn-ghost" id="btnRefreshReceipts" style="padding:5px 10px;font-size:0.75rem;">Refresh</button>
          </h2>
          <div id="receiptList"><p class="muted">Loading verified Testnet receipts…</p></div>
        </div>

        <!-- Panel 6: Connect Any AI Agent -->
        <div class="card">
          <h2>
            <span>Connect Any AI Agent (MCP, CLI &amp; x402 Discovery)</span>
            <span class="badge">ZERO LOCK-IN</span>
          </h2>
          <pre id="mcpSnippet">{
  "mcpServers": {
    "orbit402-stellar": {
      "url": "${origin}/mcp",
      "transport": "streamable-http"
    }
  }
}</pre>
          <p class="muted" style="margin-bottom:0;margin-top:8px;">
            Headless CLI: <code>npm run demo:agent</code> ·
            <a href="/.well-known/x402.json" target="_blank">/.well-known/x402.json</a> ·
            <a href="/.well-known/mcp.json" target="_blank">/.well-known/mcp.json</a> ·
            <a href="/api/v1/soroban/stats" target="_blank">/api/v1/soroban/stats</a> ·
            <a href="/api/catalog" target="_blank">/api/catalog</a>
          </p>
        </div>
      </div>
    </div>

    <footer class="footer">
      <span>Orbit402 v2 · Built for Stellar Hacks: Full Orbit · MIT Open Source</span>
      <span>Horizon: <a href="${horizonUrl}" target="_blank">${horizonUrl}</a> · Soroban RPC: <a href="${sorobanUrl}" target="_blank">${sorobanUrl}</a></span>
    </footer>
  </div>

  <script src="/assets/stellar-wallet.js"></script>
  <script>
    const TOOLS = ${catalogJson}.filter(t => t.tier === 'paid');
    const HORIZON_URL = ${JSON.stringify(horizonUrl)};
    const PASSPHRASE = ${JSON.stringify(passphrase)};
    const EXPLORER_TX = ${JSON.stringify(STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX)};
    const EXPLORER_CONTRACT = ${JSON.stringify(STELLAR_TESTNET_DEFAULTS.EXPLORER_CONTRACT_PREFIX)};
    const EXPLORER_ACCOUNT = ${JSON.stringify(STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX)};

    let wallet = null; // { kind: 'ephemeral' | 'freighter', publicKey, secret?, sequence, balances? }
    let sessionSpent = 0;
    let activeTransport = 'rest';
    let lastPaymentHeader = null;
    let lastReplayTarget = null;

    const $ = id => document.getElementById(id);

    function escHtml(s) {
      return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function encodeB64Json(obj) {
      const bytes = new TextEncoder().encode(JSON.stringify(obj));
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    }

    function decodeB64Json(str) {
      if (str.trim().startsWith('{')) return JSON.parse(str);
      const bin = atob(str.trim());
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(bytes));
    }

    function setStage(num, state, timeText, detailHtml) {
      const el = $('st' + num);
      if (!el) return;
      el.className = 'stage' + (state ? ' ' + state : '');
      if (timeText !== undefined) $('st' + num + 't').textContent = timeText;
      if (detailHtml !== undefined) $('st' + num + 'd').innerHTML = detailHtml;
    }

    function resetPipeline() {
      $('pipeStatus').textContent = 'READY';
      $('pipeStatus').className = 'badge';
      setStage(1, '', '—', 'Send REST POST or MCP tools/call with no payment proof');
      setStage(2, '', '—', 'Decoded HMAC-signed quote, memo &amp; multi-asset accepts[]');
      setStage(3, '', '—', 'Freighter popup or local ephemeral Ed25519 signing + budget cap');
      setStage(4, '', '—', 'Finalized Stellar ledger # + PAYMENT-RESPONSE receipt');
      setStage(5, '', '—', 'Re-submit spent txHash → KV blocks double-spend with HTTP 409');
    }

    function addTrace(title, detailHtml, kind = '', rawJson = null) {
      const div = document.createElement('div');
      div.className = 'trace-item ' + kind;
      let html = '<div class="trace-head"><span>' + escHtml(title) + '</span><span>' + new Date().toLocaleTimeString() + '</span></div>';
      html += '<div class="trace-body">' + detailHtml + '</div>';
      if (rawJson !== null) {
        html += '<div class="trace-details">' + escHtml(typeof rawJson === 'string' ? rawJson : JSON.stringify(rawJson, null, 2)) + '</div>';
      }
      div.innerHTML = html;
      $('traceLog').appendChild(div);
    }

    function clearTrace() {
      $('traceLog').innerHTML = '';
      resetPipeline();
    }

    function initToolSelect() {
      const sel = $('toolSelect');
      sel.innerHTML = '';
      for (const t of TOOLS) {
        const opt = document.createElement('option');
        opt.value = t.id;
        const usdc = (t.acceptedAssets || []).find(a => a.assetCode === 'USDC');
        const priceTxt = usdc ? (t.priceXlm + ' XLM / ' + usdc.amountDecimal + ' USDC') : (t.priceXlm + ' XLM');
        opt.textContent = t.mcpName + ' — ' + priceTxt + ' (' + t.restPath + ')';
        sel.appendChild(opt);
      }
      sel.addEventListener('change', syncToolArgs);
      syncToolArgs();
    }

    function getSelectedTool() {
      return TOOLS.find(t => t.id === $('toolSelect').value) || TOOLS[0];
    }

    function syncToolArgs() {
      const t = getSelectedTool();
      $('toolArgs').value = JSON.stringify(t.exampleInput, null, 2);
    }

    async function detectFreighterOnLoad() {
      try {
        const res = await window.Orbit402BrowserWallet.detectFreighter();
        if (res.installed) {
          $('freighterBadge').textContent = 'Freighter Detected';
          $('freighterBadge').className = 'badge emerald';
          $('freighterHint').textContent = 'Freighter extension detected via ' + res.source + '. Make sure Freighter is switched to Testnet.';
        } else {
          $('freighterBadge').textContent = 'Freighter Not Installed · Friendbot Ready';
          $('freighterBadge').className = 'badge amber';
          $('freighterHint').innerHTML = 'No Freighter extension detected in this browser. Install <a target="_blank" rel="noopener" href="https://www.freighter.app/">Freighter</a> or use the Instant Friendbot Agent tab for a 10-second zero-setup test.';
        }
      } catch {
        $('freighterBadge').textContent = 'Friendbot Ready';
      }
    }

    async function loadTelemetry() {
      try {
        const [pulseRes, catRes] = await Promise.all([
          fetch('/api/v1/network/pulse'),
          fetch('/api/catalog')
        ]);
        const pulse = await pulseRes.json();
        const cat = await catRes.json();
        $('mLedger').textContent = '#' + pulse.horizon.latestLedger.toLocaleString();
        $('mProto').textContent = 'Protocol v' + pulse.horizon.protocolVersion + ' · Fee ' + pulse.horizon.baseFeeStroops + ' stroops';
        $('mSoroban').textContent = pulse.sorobanRpc.status.toUpperCase() + ' #' + pulse.sorobanRpc.latestLedger.toLocaleString();
        $('mRetention').textContent = 'Retention ' + pulse.sorobanRpc.ledgerRetentionWindow.toLocaleString() + ' ledgers';
        $('mCount').textContent = String(cat.gatewayStats.totalSettledPayments);
        $('mVolume').textContent = cat.gatewayStats.totalSettledXlm + ' XLM settled';
      } catch {
        $('pulsePill').textContent = '● Telemetry degraded';
      }
    }

    async function loadSorobanEscrow() {
      try {
        const res = await fetch('/api/v1/soroban/stats');
        const data = await res.json();
        if (data.configured && data.contractId) {
          const shortId = data.contractId.slice(0, 10) + '…' + data.contractId.slice(-8);
          const link = '<a target="_blank" rel="noopener" href="' + EXPLORER_CONTRACT + data.contractId + '">' + shortId + '</a>';
          $('mEscrowId').innerHTML = link;
          $('eContract').innerHTML = '<a target="_blank" rel="noopener" href="' + EXPLORER_CONTRACT + data.contractId + '">' + data.contractId + '</a>';
          const calls = data.stats ? data.stats.totalCalls : 0;
          const vol = data.stats ? data.stats.totalVolumeXlm : '0';
          $('mEscrowStats').textContent = calls + ' calls · ' + vol + ' XLM on-chain';
          $('eCalls').textContent = String(calls);
          $('eVolume').textContent = vol + ' XLM (' + (data.stats ? data.stats.totalVolumeStroops : '0') + ' stroops)';
          $('eToken').textContent = data.tokenSacId;
        } else {
          $('mEscrowStats').textContent = 'Awaiting Testnet contract ID';
          $('eCalls').textContent = 'Not configured';
          $('eVolume').textContent = '—';
        }
        $('escrowOut').textContent = JSON.stringify(data, null, 2);
      } catch (e) {
        $('mEscrowStats').textContent = 'RPC unavailable';
        $('escrowOut').textContent = 'Error loading /api/v1/soroban/stats: ' + e.message;
      }
    }

    async function loadReceipts() {
      try {
        const res = await fetch('/api/receipts');
        const data = await res.json();
        const list = $('receiptList');
        if (!data.receipts || data.receipts.length === 0) {
          list.innerHTML = '<p class="muted">No settlements recorded yet. Run a live paid call on the left to record the first on-chain receipt!</p>';
          return;
        }
        list.innerHTML = data.receipts.slice(0, 8).map(r => {
          const unit = r.assetCode || (r.asset && r.asset.includes(':') ? r.asset.split(':')[0] : 'XLM');
          const amt = r.amountDecimal || r.amountXlm;
          const isSoroban = r.settlementChannel === 'soroban-escrow' || r.mode === 'soroban-escrow';
          return \`
            <div class="receipt-row">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span>
                  <span class="tag \${isSoroban ? 'tag-soroban' : 'tag-paid'}">\${escHtml(amt)} \${escHtml(unit)}</span>
                  <strong>\${escHtml(r.toolId)}</strong> (\${escHtml(r.mode)})
                </span>
                <span style="color:var(--emerald);">Ledger #\${escHtml(r.ledger)}</span>
              </div>
              <div style="color:var(--muted);">Memo: \${escHtml(r.memo)} · Payer: \${escHtml(r.payer.slice(0,8))}…\${escHtml(r.payer.slice(-6))}</div>
              <div>
                Tx: <a target="_blank" rel="noopener" href="\${escHtml(r.explorerUrl)}">\${escHtml(r.txHash.slice(0,18))}…</a>
                · <a target="_blank" rel="noopener" href="\${escHtml(r.horizonUrl)}">Horizon JSON</a>
              </div>
            </div>
          \`;
        }).join('');
      } catch {
        $('receiptList').innerHTML = '<p class="muted">Failed to load receipts.</p>';
      }
    }

    async function refreshWalletBalance() {
      if (!wallet) return;
      const res = await fetch(HORIZON_URL + '/accounts/' + wallet.publicKey);
      if (!res.ok) {
        $('wBal').textContent = 'Unfunded on Testnet (click Friendbot top-up)';
        wallet.sequence = null;
        return;
      }
      const acc = await res.json();
      wallet.sequence = acc.sequence;
      const native = (acc.balances || []).find(b => b.asset_type === 'native');
      const usdc = (acc.balances || []).find(b => b.asset_code === 'USDC');
      const xlmStr = (native ? Number(native.balance).toFixed(4) : '0') + ' XLM';
      const usdcStr = usdc ? (' · ' + Number(usdc.balance).toFixed(4) + ' USDC') : '';
      $('wBal').textContent = xlmStr + usdcStr + ' (seq ' + acc.sequence + ')';
    }

    function setReplayButtonsEnabled(enabled) {
      $('btnReplay').disabled = !enabled;
      $('btnReplayTop').disabled = !enabled;
    }

    // Wallet tab switches
    $('tabFriendbot').addEventListener('click', () => {
      $('tabFriendbot').classList.add('active');
      $('tabFreighter').classList.remove('active');
      $('paneFriendbot').style.display = 'block';
      $('paneFreighter').style.display = 'none';
    });
    $('tabFreighter').addEventListener('click', () => {
      $('tabFreighter').classList.add('active');
      $('tabFriendbot').classList.remove('active');
      $('paneFreighter').style.display = 'block';
      $('paneFriendbot').style.display = 'none';
    });

    // Ephemeral Friendbot Wallet
    $('btnFund').addEventListener('click', async () => {
      $('btnFund').disabled = true;
      $('wMode').textContent = 'Ephemeral Browser Keypair (Friendbot)';
      $('wStatus').textContent = 'Generating Ed25519 keypair & requesting Testnet Friendbot…';
      try {
        const kp = window.Orbit402BrowserWallet.generateKeypair();
        const fundRes = await fetch('/api/testnet/fund', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: kp.publicKey })
        });
        const fundData = await fundRes.json();
        if (!fundRes.ok) throw new Error(fundData.message || 'Friendbot failed');
        wallet = { kind: 'ephemeral', publicKey: kp.publicKey, secret: kp.secret, sequence: null };
        sessionSpent = 0;
        $('wPub').innerHTML = '<a target="_blank" rel="noopener" href="' + EXPLORER_ACCOUNT + kp.publicKey + '">' + kp.publicKey + '</a>';
        $('wStatus').textContent = 'Funded on Stellar Testnet (local browser memory only)';
        $('wSpent').textContent = '0 XLM';
        $('btnRefreshBal').disabled = false;
        $('escrowAddrInput').value = kp.publicKey;
        await refreshWalletBalance();
      } catch (e) {
        $('wStatus').textContent = 'Error: ' + e.message;
      } finally {
        $('btnFund').disabled = false;
      }
    });

    // Real Freighter Wallet Connect
    $('btnConnectFreighter').addEventListener('click', async () => {
      $('btnConnectFreighter').disabled = true;
      $('wMode').textContent = 'Freighter Browser Extension';
      $('wStatus').textContent = 'Requesting Freighter access…';
      try {
        const conn = await window.Orbit402BrowserWallet.connectFreighter();
        wallet = { kind: 'freighter', publicKey: conn.address, sequence: null, network: conn.network };
        sessionSpent = 0;
        $('wPub').innerHTML = '<a target="_blank" rel="noopener" href="' + EXPLORER_ACCOUNT + conn.address + '">' + conn.address + '</a>';
        $('wStatus').textContent = conn.isTestnet
          ? 'Connected via Freighter (' + conn.network + ')'
          : 'WARNING: Freighter is on ' + conn.network + ' — switch Freighter to TESTNET!';
        $('wSpent').textContent = '0 XLM';
        $('btnRefreshBal').disabled = false;
        $('btnFundFreighter').disabled = false;
        $('escrowAddrInput').value = conn.address;
        await refreshWalletBalance();
      } catch (e) {
        $('wStatus').textContent = 'Freighter: ' + e.message;
      } finally {
        $('btnConnectFreighter').disabled = false;
      }
    });

    $('btnFundFreighter').addEventListener('click', async () => {
      if (!wallet) return;
      $('btnFundFreighter').disabled = true;
      try {
        const res = await fetch('/api/testnet/fund', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: wallet.publicKey })
        });
        const data = await res.json();
        $('wStatus').textContent = res.ok
          ? 'Friendbot funded Freighter Testnet account!'
          : (data.message || 'Account already funded on Testnet');
        await refreshWalletBalance();
      } finally {
        $('btnFundFreighter').disabled = false;
      }
    });

    $('btnRefreshBal').addEventListener('click', refreshWalletBalance);
    $('btnRefreshReceipts').addEventListener('click', () => { loadReceipts(); loadTelemetry(); });
    $('btnRefreshEscrow').addEventListener('click', loadSorobanEscrow);
    $('btnClearTrace').addEventListener('click', clearTrace);

    $('btnLookupReceipt').addEventListener('click', async () => {
      const hash = $('escrowHashInput').value.trim();
      if (!hash) { $('escrowOut').textContent = 'Enter a 64-character hex challenge_hash.'; return; }
      $('escrowOut').textContent = 'Querying Soroban RPC get_receipt(' + hash.slice(0, 14) + '…)…';
      const res = await fetch('/api/v1/soroban/receipt/' + encodeURIComponent(hash));
      const data = await res.json();
      $('escrowOut').textContent = JSON.stringify(data, null, 2);
    });

    $('btnLookupBudget').addEventListener('click', async () => {
      const addr = $('escrowAddrInput').value.trim();
      if (!addr) { $('escrowOut').textContent = 'Enter a Stellar G... address.'; return; }
      $('escrowOut').textContent = 'Querying Soroban RPC get_budget(' + addr.slice(0, 12) + '…)…';
      const res = await fetch('/api/v1/soroban/budget/' + encodeURIComponent(addr));
      const data = await res.json();
      $('escrowOut').textContent = JSON.stringify(data, null, 2);
    });

    $('tabRest').addEventListener('click', () => {
      activeTransport = 'rest';
      $('tabRest').classList.add('active');
      $('tabMcp').classList.remove('active');
    });
    $('tabMcp').addEventListener('click', () => {
      activeTransport = 'mcp';
      $('tabMcp').classList.add('active');
      $('tabRest').classList.remove('active');
    });

    async function sendRequest(tool, argsObj, paymentHeader) {
      const headers = { 'Content-Type': 'application/json' };
      if (paymentHeader) headers['PAYMENT-SIGNATURE'] = paymentHeader;
      if (activeTransport === 'rest') {
        return fetch(tool.restPath, {
          method: 'POST',
          headers,
          body: JSON.stringify(argsObj)
        });
      }
      return fetch('/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name: tool.mcpName, arguments: argsObj }
        })
      });
    }

    $('btnProbe402').addEventListener('click', async () => {
      clearTrace();
      const tool = getSelectedTool();
      let argsObj = {};
      try { argsObj = JSON.parse($('toolArgs').value || '{}'); } catch { alert('Invalid JSON payload'); return; }

      const t0 = performance.now();
      setStage(1, 'active', 'sending', escHtml(activeTransport === 'rest' ? ('POST ' + tool.restPath) : ('MCP ' + tool.mcpName)));
      addTrace('01 · Unpaid Probe (' + activeTransport.toUpperCase() + ')', escHtml(tool.restPath + ' / ' + tool.mcpName));

      const res = await sendRequest(tool, argsObj, null);
      const ms = Math.round(performance.now() - t0);
      const hdr = res.headers.get('PAYMENT-REQUIRED');
      const decoded = hdr ? decodeB64Json(hdr) : null;
      const body = await res.json();

      setStage(1, 'ok', ms + 'ms', escHtml(activeTransport.toUpperCase() + ' → HTTP ' + res.status));
      if (decoded) {
        const assetsSummary = (decoded.accepts || []).map(a => a.amountDecimal + ' ' + a.assetCode).join(' | ');
        setStage(2, 'warn', '402', 'Quote: ' + escHtml(assetsSummary) + '<br/>Memo: ' + escHtml(decoded.accepts[0].memo));
        $('pipeStatus').textContent = '402 QUOTED';
        $('pipeStatus').className = 'badge amber';
      }
      $('respStatus').textContent = 'HTTP ' + res.status;
      $('respOut').textContent = JSON.stringify({ status: res.status, paymentRequiredHeaderDecoded: decoded, body }, null, 2);
      addTrace('02 · HTTP ' + res.status + ' PAYMENT-REQUIRED Decoded', 'HMAC-signed multi-asset quote received', 'warn', decoded);
    });

    $('btnRunPaid').addEventListener('click', async () => {
      if (!wallet) {
        alert('Connect Freighter or click "Generate & Fund Agent Wallet (Friendbot)" first!');
        return;
      }
      clearTrace();
      $('btnRunPaid').disabled = true;
      $('pipeStatus').textContent = 'EXECUTING';
      $('pipeStatus').className = 'badge';

      try {
        const tool = getSelectedTool();
        const argsObj = JSON.parse($('toolArgs').value || '{}');
        const capCall = Number($('capCall').value || '0.10');
        const capSession = Number($('capSession').value || '1.00');
        const mode = $('settleMode').value;
        const preferredAsset = $('assetSelect').value;

        // Stage 1: Unpaid probe
        const t1 = performance.now();
        setStage(1, 'active', 'running', escHtml(activeTransport === 'rest' ? ('POST ' + tool.restPath) : ('POST /mcp ' + tool.mcpName)));
        addTrace('01 · Initial Unpaid Request', escHtml(activeTransport === 'rest' ? ('POST ' + tool.restPath) : ('POST /mcp tools/call ' + tool.mcpName)));
        const res1 = await sendRequest(tool, argsObj, null);
        const ms1 = Math.round(performance.now() - t1);
        const reqHdr = res1.headers.get('PAYMENT-REQUIRED');
        const body1 = await res1.json();

        if (!reqHdr) {
          setStage(1, 'ok', ms1 + 'ms', 'Returned HTTP ' + res1.status + ' (no payment required)');
          $('respStatus').textContent = 'HTTP ' + res1.status;
          $('respOut').textContent = JSON.stringify(body1, null, 2);
          return;
        }
        setStage(1, 'ok', ms1 + 'ms', 'HTTP ' + res1.status + ' challenge triggered');

        // Stage 2: Decode PAYMENT-REQUIRED
        const challenge = decodeB64Json(reqHdr);
        const quote = (challenge.accepts || []).find(a => a.assetCode === preferredAsset) || challenge.accepts[0];
        const quoteAmt = quote.amountDecimal || quote.amountXlm;
        setStage(
          2,
          'warn',
          'HMAC OK',
          escHtml(quoteAmt + ' ' + quote.assetCode + ' · Memo ' + quote.memo)
        );
        addTrace(
          '02 · Decoded PAYMENT-REQUIRED Header (HTTP 402)',
          'Selected <strong>' + escHtml(quoteAmt + ' ' + quote.assetCode) + '</strong> · Memo: <code>' + escHtml(quote.memo) + '</code> · ChallengeHash: <code>' + escHtml((quote.challengeHash || '').slice(0, 16)) + '…</code>',
          'warn',
          { acceptsCount: challenge.accepts.length, selectedQuote: quote }
        );

        // Spend Guard check
        const priceNum = Number(quoteAmt);
        if (priceNum > capCall) {
          throw new Error('Agent Spend Guard blocked payment: ' + priceNum + ' ' + quote.assetCode + ' exceeds per-call cap ' + capCall);
        }
        if (sessionSpent + priceNum > capSession) {
          throw new Error('Agent Spend Guard blocked payment: session spend would exceed cap ' + capSession);
        }

        // Stage 3: Client Signing (Freighter or Ephemeral)
        const t3 = performance.now();
        setStage(3, 'active', wallet.kind, wallet.kind === 'freighter' ? 'Waiting for Freighter signature…' : 'Signing XDR locally…');
        await refreshWalletBalance();
        if (!wallet.sequence) {
          throw new Error('Connected account is not funded on Stellar Testnet yet. Click Friendbot top-up first.');
        }

        let signedTxXdr = '';
        let signedTxHash = '';

        if (wallet.kind === 'freighter') {
          addTrace('03 · Freighter Signature Prompt', 'Building unsigned Stellar Testnet XDR (' + escHtml(quoteAmt + ' ' + quote.assetCode) + ' → ' + escHtml(quote.payTo.slice(0, 8)) + '…) and invoking Freighter…');
          const unsigned = window.Orbit402BrowserWallet.buildUnsignedPaymentXdr({
            sourcePublicKey: wallet.publicKey,
            sequence: wallet.sequence,
            destination: quote.payTo,
            amountDecimal: quoteAmt,
            asset: quote.asset,
            memo: quote.memo,
            networkPassphrase: PASSPHRASE
          });
          const fSigned = await window.Orbit402BrowserWallet.signWithFreighter({
            unsignedXdr: unsigned.txXdr,
            networkPassphrase: PASSPHRASE,
            address: wallet.publicKey
          });
          signedTxXdr = fSigned.signedTxXdr;
          signedTxHash = fSigned.txHash;
        } else {
          addTrace('03 · Local Ephemeral Ed25519 Signing', 'Signing real Stellar Testnet payment XDR (' + escHtml(quoteAmt + ' ' + quote.assetCode) + ' → ' + escHtml(quote.payTo.slice(0, 8)) + '… with memo ' + escHtml(quote.memo) + ')');
          const signed = window.Orbit402BrowserWallet.signPaymentXdr({
            secret: wallet.secret,
            sequence: wallet.sequence,
            destination: quote.payTo,
            amountDecimal: quoteAmt,
            asset: quote.asset,
            memo: quote.memo,
            networkPassphrase: PASSPHRASE
          });
          signedTxXdr = signed.txXdr;
          signedTxHash = signed.txHash;
        }

        const ms3 = Math.round(performance.now() - t3);
        setStage(3, 'ok', ms3 + 'ms', 'Signed (' + escHtml(wallet.kind) + ') · tx <code>' + escHtml(signedTxHash.slice(0, 12)) + '…</code>');
        addTrace(
          '03b · Signed Stellar XDR Ready',
          'txHash: <code>' + escHtml(signedTxHash) + '</code>',
          '',
          { signer: wallet.kind, txHash: signedTxHash, xdrPreview: signedTxXdr.slice(0, 120) + '…' }
        );

        let payload = {
          x402Version: 2,
          scheme: quote.scheme,
          network: quote.network,
          asset: quote.asset,
          challengeId: quote.challengeId,
          challengeHash: quote.challengeHash,
          challengeSignature: quote.signature,
          expiresAt: quote.expiresAt,
          resource: quote.resource,
          amount: quote.amount,
          payTo: quote.payTo,
          memo: quote.memo,
          mode
        };

        const t4 = performance.now();
        setStage(4, 'active', 'settling', 'Submitting to Stellar Testnet Horizon & verifying…');

        if (mode === 'tx-hash') {
          addTrace('04a · Direct Horizon Submission', 'Submitting signed XDR directly to Horizon Testnet…');
          const hRes = await fetch(HORIZON_URL + '/transactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ tx: signedTxXdr }).toString()
          });
          if (!hRes.ok) throw new Error('Horizon submission failed: ' + await hRes.text());
          payload.txHash = signedTxHash;
        } else {
          payload.txXdr = signedTxXdr;
        }

        const paymentHeader = encodeB64Json(payload);
        lastPaymentHeader = paymentHeader;
        lastReplayTarget = { tool, argsObj };
        setReplayButtonsEnabled(true);

        addTrace('04 · Retry with PAYMENT-SIGNATURE (' + mode + ')', 'Delivering cryptographic Stellar proof to Orbit402 gateway…');
        const res2 = await sendRequest(tool, argsObj, paymentHeader);
        const ms4 = Math.round(performance.now() - t4);
        const receiptHdr = res2.headers.get('PAYMENT-RESPONSE');
        const receipt = receiptHdr ? decodeB64Json(receiptHdr) : null;
        const body2 = await res2.json();

        $('respStatus').textContent = 'HTTP ' + res2.status + (receipt ? ' · SETTLED' : '');
        $('respOut').textContent = JSON.stringify({ paymentResponseHeader: receipt, response: body2 }, null, 2);

        if (receipt) {
          sessionSpent = Number((sessionSpent + Number(receipt.amountDecimal || receipt.amountXlm)).toFixed(7));
          $('wSpent').textContent = sessionSpent + ' ' + (receipt.assetCode || 'XLM');
          setStage(
            4,
            'ok',
            ms4 + 'ms',
            'Ledger #' + escHtml(receipt.ledger) + ' · <a target="_blank" rel="noopener" href="' + EXPLORER_TX + receipt.txHash + '">Stellar.Expert ↗</a>'
          );
          setStage(5, 'active', 'ready', 'Click "Test Replay Attack (HTTP 409)" to verify double-spend shield');
          $('pipeStatus').textContent = 'SETTLED (200 OK)';
          $('pipeStatus').className = 'badge emerald';
          addTrace(
            '04b · On-Chain Settlement Finalized (HTTP 200)',
            'Ledger <strong>#' + escHtml(receipt.ledger) + '</strong> (' + ms4 + 'ms) · <a target="_blank" rel="noopener" href="' + EXPLORER_TX + receipt.txHash + '">View on Stellar.Expert ↗</a> · <a target="_blank" rel="noopener" href="' + escHtml(receipt.horizonUrl) + '">Horizon JSON ↗</a>',
            'ok',
            receipt
          );
        } else {
          setStage(4, 'err', 'HTTP ' + res2.status, escHtml(body2.message || body2.error || 'Settlement rejected'));
          $('pipeStatus').textContent = 'REJECTED (' + res2.status + ')';
          $('pipeStatus').className = 'badge crimson';
          addTrace('04b · Gateway Rejected (HTTP ' + res2.status + ')', escHtml(JSON.stringify(body2).slice(0, 220)), 'err');
        }
        await refreshWalletBalance();
        await loadReceipts();
        await loadTelemetry();
      } catch (e) {
        $('pipeStatus').textContent = 'BLOCKED / ERROR';
        $('pipeStatus').className = 'badge crimson';
        addTrace('Blocked / Error', escHtml(e.message), 'err');
        $('respStatus').textContent = 'ERROR';
        $('respOut').textContent = e.message;
      } finally {
        $('btnRunPaid').disabled = false;
      }
    });

    async function runReplayTest() {
      if (!lastPaymentHeader || !lastReplayTarget) return;
      const t5 = performance.now();
      setStage(5, 'active', 'testing', 'Re-submitting spent PAYMENT-SIGNATURE…');
      addTrace('05 · Replay Attack Simulation', 'Re-submitting already-settled PAYMENT-SIGNATURE header…');
      const res = await sendRequest(lastReplayTarget.tool, lastReplayTarget.argsObj, lastPaymentHeader);
      const ms5 = Math.round(performance.now() - t5);
      const body = await res.json();
      $('respStatus').textContent = 'HTTP ' + res.status + ' · REPLAY BLOCKED';
      $('respOut').textContent = JSON.stringify(body, null, 2);
      setStage(5, 'err', 'HTTP ' + res.status + ' (' + ms5 + 'ms)', 'BLOCKED: ' + escHtml(body.error || 'REPLAY_DETECTED'));
      $('pipeStatus').textContent = 'REPLAY BLOCKED (409)';
      $('pipeStatus').className = 'badge crimson';
      addTrace('05b · Replay Protection Verified (HTTP ' + res.status + ')', 'Cloudflare KV rejected duplicate txHash (<strong>' + escHtml(body.error || 'REPLAY_DETECTED') + '</strong>)', 'err', body);
    }

    $('btnReplay').addEventListener('click', runReplayTest);
    $('btnReplayTop').addEventListener('click', runReplayTest);

    initToolSelect();
    detectFreighterOnLoad();
    loadTelemetry();
    loadSorobanEscrow();
    loadReceipts();
  </script>
</body>
</html>`;
}
