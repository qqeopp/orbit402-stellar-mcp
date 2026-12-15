import type { Env } from '../types.js';
import { STELLAR_TESTNET_DEFAULTS, TOOL_CATALOG } from '../config/catalog.js';

export function renderPlaygroundHtml(env: Env, origin: string): string {
  const merchant = env.MERCHANT_ADDRESS;
  const horizonUrl = env.HORIZON_URL || STELLAR_TESTNET_DEFAULTS.HORIZON_URL;
  const passphrase =
    env.STELLAR_NETWORK_PASSPHRASE || STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE;
  const catalogJson = JSON.stringify(TOOL_CATALOG);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Orbit402 — Stellar Testnet x402 Payment Gateway &amp; Remote MCP</title>
  <style>
    :root {
      --bg: #070a12;
      --bg-panel: #0e1424;
      --bg-elev: #141c30;
      --border: #222e4a;
      --border-hi: #354a75;
      --text: #e8eefc;
      --muted: #8ea0c5;
      --cyan: #38e8ff;
      --cyan-dim: rgba(56, 232, 255, 0.12);
      --amber: #ffb84d;
      --amber-dim: rgba(255, 184, 77, 0.14);
      --green: #34d399;
      --green-dim: rgba(52, 211, 153, 0.13);
      --red: #fb7185;
      --red-dim: rgba(251, 113, 133, 0.13);
      --mono: ui-monospace, 'Cascadia Code', 'Fira Code', Menlo, Consolas, monospace;
      --sans: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: var(--sans);
      background:
        radial-gradient(900px 480px at 12% -10%, rgba(56, 232, 255, 0.10), transparent 60%),
        radial-gradient(760px 420px at 90% 0%, rgba(255, 184, 77, 0.08), transparent 55%),
        var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    a { color: var(--cyan); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .wrap { max-width: 1220px; margin: 0 auto; padding: 24px 20px 56px; }
    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 14px; padding-bottom: 18px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 40px; height: 40px; border-radius: 10px;
      background: linear-gradient(135deg, #0ea5e9, #38e8ff 55%, #ffb84d);
      display: grid; place-items: center; color: #050810; font-weight: 900; font-family: var(--mono);
      box-shadow: 0 0 24px rgba(56, 232, 255, 0.25);
    }
    .brand h1 { margin: 0; font-size: 1.35rem; letter-spacing: -0.02em; }
    .brand p { margin: 2px 0 0; color: var(--muted); font-size: 0.85rem; }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill {
      font-family: var(--mono); font-size: 0.74rem; padding: 5px 10px;
      border-radius: 999px; border: 1px solid var(--border); background: var(--bg-panel); color: var(--muted);
    }
    .pill.live { border-color: rgba(52, 211, 153, 0.45); color: var(--green); background: var(--green-dim); }
    .pill.net { border-color: rgba(56, 232, 255, 0.4); color: var(--cyan); background: var(--cyan-dim); }

    .metrics {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 20px 0;
    }
    @media (max-width: 860px) { .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .metric {
      background: var(--bg-panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px;
    }
    .metric .label { font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .metric .val { font-family: var(--mono); font-size: 1.18rem; font-weight: 700; margin-top: 4px; color: var(--text); }
    .metric .sub { font-size: 0.74rem; color: var(--muted); margin-top: 3px; word-break: break-all; }

    .grid { display: grid; grid-template-columns: 1.05fr 1.25fr; gap: 18px; align-items: start; }
    @media (max-width: 960px) { .grid { grid-template-columns: 1fr; } }

    .card {
      background: var(--bg-panel); border: 1px solid var(--border); border-radius: 14px;
      padding: 18px; margin-bottom: 18px;
    }
    .card h2 {
      margin: 0 0 10px; font-size: 1.0rem; display: flex; align-items: center; justify-content: space-between;
      gap: 8px; letter-spacing: -0.01em;
    }
    .step-badge {
      font-family: var(--mono); font-size: 0.72rem; padding: 2px 8px; border-radius: 6px;
      background: var(--cyan-dim); color: var(--cyan); border: 1px solid rgba(56, 232, 255, 0.35);
    }
    .muted { color: var(--muted); font-size: 0.86rem; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; flex: 1; min-width: 140px; }
    label { font-size: 0.78rem; color: var(--muted); font-family: var(--mono); }
    input, select, textarea {
      background: var(--bg-elev); border: 1px solid var(--border); color: var(--text);
      border-radius: 8px; padding: 9px 11px; font-family: var(--mono); font-size: 0.84rem; width: 100%;
    }
    textarea { min-height: 92px; resize: vertical; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--cyan); }

    button {
      cursor: pointer; border-radius: 9px; padding: 10px 14px; font-weight: 600;
      font-size: 0.86rem; border: 1px solid transparent; transition: all 0.14s ease;
    }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary {
      background: linear-gradient(135deg, #06b6d4, #38e8ff); color: #050a14;
    }
    .btn-primary:hover:not(:disabled) { filter: brightness(1.08); }
    .btn-amber {
      background: var(--amber-dim); border-color: rgba(255, 184, 77, 0.45); color: var(--amber);
    }
    .btn-amber:hover:not(:disabled) { background: rgba(255, 184, 77, 0.22); }
    .btn-danger {
      background: var(--red-dim); border-color: rgba(251, 113, 133, 0.45); color: var(--red);
    }
    .btn-danger:hover:not(:disabled) { background: rgba(251, 113, 133, 0.22); }
    .btn-ghost {
      background: var(--bg-elev); border-color: var(--border); color: var(--text);
    }
    .btn-ghost:hover:not(:disabled) { border-color: var(--border-hi); }

    .wallet-box {
      background: var(--bg-elev); border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; font-family: var(--mono); font-size: 0.8rem; margin-top: 12px;
    }
    .kv-line { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; border-bottom: 1px dashed rgba(255,255,255,0.05); }
    .kv-line:last-child { border-bottom: none; }
    .kv-k { color: var(--muted); }
    .kv-v { color: var(--text); word-break: break-all; text-align: right; }

    .trace {
      display: flex; flex-direction: column; gap: 8px; margin-top: 10px;
    }
    .trace-item {
      border: 1px solid var(--border); background: var(--bg-elev); border-radius: 9px; padding: 10px 12px;
      font-family: var(--mono); font-size: 0.78rem;
    }
    .trace-item.ok { border-color: rgba(52, 211, 153, 0.45); }
    .trace-item.warn { border-color: rgba(255, 184, 77, 0.5); }
    .trace-item.err { border-color: rgba(251, 113, 133, 0.55); }
    .trace-head { display: flex; justify-content: space-between; gap: 8px; font-weight: 700; margin-bottom: 4px; }

    pre {
      background: #060911; border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; overflow: auto; max-height: 340px; font-family: var(--mono);
      font-size: 0.76rem; color: #c7d6f5; margin: 10px 0 0;
    }
    .tabs { display: flex; gap: 8px; margin-bottom: 12px; }
    .tab { padding: 7px 12px; font-size: 0.8rem; border-radius: 8px; background: var(--bg-elev); border: 1px solid var(--border); color: var(--muted); }
    .tab.active { color: var(--cyan); border-color: var(--cyan); background: var(--cyan-dim); }
    .receipt-row {
      display: flex; flex-direction: column; gap: 3px; padding: 10px;
      border-radius: 9px; border: 1px solid var(--border); background: var(--bg-elev);
      margin-bottom: 8px; font-family: var(--mono); font-size: 0.76rem;
    }
    .tag { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.7rem; font-weight: 700; }
    .tag-paid { background: var(--amber-dim); color: var(--amber); }
    .tag-free { background: var(--green-dim); color: var(--green); }
    .footer { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--border); color: var(--muted); font-size: 0.8rem; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <div class="brand">
        <div class="logo">402</div>
        <div>
          <h1>Orbit402 — Stellar x402 AI Payment Gateway &amp; MCP</h1>
          <p>HTTP 402 pay-per-call settlement on Stellar Testnet + Streamable HTTP Remote MCP + Spend-Capped Agent Wallet</p>
        </div>
      </div>
      <div class="pills">
        <span class="pill live" id="pulsePill">● Stellar Testnet Live</span>
        <span class="pill net">CAIP-2: stellar:testnet</span>
        <span class="pill">x402 v2 + MCP 2025-03-26</span>
      </div>
    </header>

    <section class="metrics">
      <div class="metric">
        <div class="label">Horizon Latest Ledger</div>
        <div class="val" id="mLedger">Loading...</div>
        <div class="sub" id="mProto">Protocol —</div>
      </div>
      <div class="metric">
        <div class="label">Soroban Testnet RPC</div>
        <div class="val" id="mSoroban">Loading...</div>
        <div class="sub" id="mRetention">Retention —</div>
      </div>
      <div class="metric">
        <div class="label">Verified x402 Settlements</div>
        <div class="val" id="mCount">0</div>
        <div class="sub" id="mVolume">0 XLM settled</div>
      </div>
      <div class="metric">
        <div class="label">Merchant Treasury (Public)</div>
        <div class="val" style="font-size:0.86rem;">
          <a target="_blank" rel="noopener" href="${STELLAR_TESTNET_DEFAULTS.EXPLORER_ACCOUNT_PREFIX}${merchant}">${merchant.slice(0, 10)}…${merchant.slice(-8)}</a>
        </div>
        <div class="sub">Zero server private keys · On-chain verified</div>
      </div>
    </section>

    <div class="grid">
      <div>
        <div class="card">
          <h2>
            <span>1. Ephemeral Agent Wallet &amp; Spend Guard</span>
            <span class="step-badge">10-SEC DEMO</span>
          </h2>
          <p class="muted" style="margin-top:0;">
            Generates a real Stellar Ed25519 keypair <strong>locally in your browser</strong>, funds it with 10,000 Testnet XLM via official Friendbot, and signs real Stellar transactions client-side.
          </p>
          <div class="row">
            <button class="btn-primary" id="btnFund">Generate &amp; Fund Agent Wallet (Friendbot)</button>
            <button class="btn-ghost" id="btnRefreshBal" disabled>Refresh Balance</button>
          </div>
          <div class="wallet-box" id="walletBox">
            <div class="kv-line"><span class="kv-k">Status</span><span class="kv-v" id="wStatus">No wallet yet — click Generate &amp; Fund</span></div>
            <div class="kv-line"><span class="kv-k">Agent Public Key</span><span class="kv-v" id="wPub">—</span></div>
            <div class="kv-line"><span class="kv-k">Testnet Balance</span><span class="kv-v" id="wBal">—</span></div>
            <div class="kv-line"><span class="kv-k">Session Spent</span><span class="kv-v" id="wSpent">0 XLM</span></div>
          </div>
          <div class="row" style="margin-top:12px;">
            <div class="field" style="margin-bottom:0;">
              <label for="capCall">Max XLM / Call (Budget Guard)</label>
              <input id="capCall" type="number" step="0.01" min="0.01" value="0.10" />
            </div>
            <div class="field" style="margin-bottom:0;">
              <label for="capSession">Max XLM / Session</label>
              <input id="capSession" type="number" step="0.05" min="0.05" value="1.00" />
            </div>
            <div class="field" style="margin-bottom:0;">
              <label for="settleMode">x402 Settlement Mode</label>
              <select id="settleMode">
                <option value="tx-envelope">tx-envelope (Facilitator submits XDR)</option>
                <option value="tx-hash">tx-hash (Client submits to Horizon first)</option>
              </select>
            </div>
          </div>
        </div>

        <div class="card">
          <h2>
            <span>2. Execute Live Stellar x402 Paid Call</span>
            <span class="step-badge">REAL TESTNET TX</span>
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
            <button class="btn-amber" id="btnProbe402">Probe 402 Quote Only</button>
            <button class="btn-danger" id="btnReplay" disabled>Test Replay Attack (409)</button>
          </div>
          <div class="trace" id="traceLog"></div>
        </div>
      </div>

      <div>
        <div class="card">
          <h2>
            <span>Live Protocol Output &amp; Stellar Data</span>
            <span class="step-badge" id="respStatus">IDLE</span>
          </h2>
          <pre id="respOut">Click "Generate &amp; Fund Agent Wallet" then "Run Live x402 Paid Call" to execute a real Stellar Testnet HTTP 402 payment and inspect the live response here.</pre>
        </div>

        <div class="card">
          <h2>
            <span>Recent Verified On-Chain Settlements (KV Ledger)</span>
            <button class="btn-ghost" id="btnRefreshReceipts" style="padding:5px 10px;font-size:0.76rem;">Refresh</button>
          </h2>
          <div id="receiptList"><p class="muted">Loading verified Testnet receipts...</p></div>
        </div>

        <div class="card">
          <h2>
            <span>Connect Any AI Agent (MCP &amp; x402 Discovery)</span>
            <span class="step-badge">ZERO LOCK-IN</span>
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
            Discovery endpoints:
            <a href="/.well-known/x402.json" target="_blank">/.well-known/x402.json</a> ·
            <a href="/.well-known/mcp.json" target="_blank">/.well-known/mcp.json</a> ·
            <a href="/api/catalog" target="_blank">/api/catalog</a> ·
            <a href="/api/v1/network/pulse" target="_blank">/api/v1/network/pulse</a>
          </p>
        </div>
      </div>
    </div>

    <footer class="footer">
      <span>Orbit402 · Built for Stellar Hacks: Full Orbit (Dec 2026) · MIT Open Source</span>
      <span>Horizon: <a href="${horizonUrl}" target="_blank">${horizonUrl}</a></span>
    </footer>
  </div>

  <script src="/assets/stellar-wallet.js"></script>
  <script>
    const TOOLS = ${catalogJson}.filter(t => t.tier === 'paid');
    const HORIZON_URL = ${JSON.stringify(horizonUrl)};
    const PASSPHRASE = ${JSON.stringify(passphrase)};
    const EXPLORER_TX = ${JSON.stringify(STELLAR_TESTNET_DEFAULTS.EXPLORER_TX_PREFIX)};

    let wallet = null;
    let sessionSpent = 0;
    let activeTransport = 'rest';
    let lastPaymentHeader = null;
    let lastReplayTarget = null;

    const $ = id => document.getElementById(id);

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

    function addTrace(title, detail, kind = '') {
      const div = document.createElement('div');
      div.className = 'trace-item ' + kind;
      div.innerHTML = '<div class="trace-head"><span>' + title + '</span><span>' + new Date().toLocaleTimeString() + '</span></div><div>' + detail + '</div>';
      $('traceLog').appendChild(div);
    }

    function clearTrace() { $('traceLog').innerHTML = ''; }

    function initToolSelect() {
      const sel = $('toolSelect');
      sel.innerHTML = '';
      for (const t of TOOLS) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = t.mcpName + ' — ' + t.priceXlm + ' XLM (' + t.restPath + ')';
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
      } catch (e) {
        $('pulsePill').textContent = '● Telemetry error';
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
        list.innerHTML = data.receipts.slice(0, 8).map(r => \`
          <div class="receipt-row">
            <div style="display:flex;justify-content:space-between;gap:8px;">
              <span><span class="tag tag-paid">\${r.amountXlm} XLM</span> <strong>\${r.toolId}</strong> (\${r.mode})</span>
              <span style="color:var(--green);">Ledger #\${r.ledger}</span>
            </div>
            <div style="color:var(--muted);">Memo: \${r.memo} · Payer: \${r.payer.slice(0,8)}…\${r.payer.slice(-6)}</div>
            <div>
              Tx: <a target="_blank" rel="noopener" href="\${r.explorerUrl}">\${r.txHash.slice(0,18)}…</a>
              · <a target="_blank" rel="noopener" href="\${r.horizonUrl}">Horizon JSON</a>
            </div>
          </div>
        \`).join('');
      } catch (e) {
        $('receiptList').innerHTML = '<p class="muted">Failed to load receipts.</p>';
      }
    }

    async function refreshWalletBalance() {
      if (!wallet) return;
      const res = await fetch(HORIZON_URL + '/accounts/' + wallet.publicKey);
      if (!res.ok) return;
      const acc = await res.json();
      const native = (acc.balances || []).find(b => b.asset_type === 'native');
      wallet.sequence = acc.sequence;
      $('wBal').textContent = (native ? Number(native.balance).toFixed(4) : '0') + ' XLM (seq ' + acc.sequence + ')';
    }

    $('btnFund').addEventListener('click', async () => {
      $('btnFund').disabled = true;
      $('wStatus').textContent = 'Generating keypair & requesting Testnet Friendbot...';
      try {
        const kp = window.Orbit402BrowserWallet.generateKeypair();
        const fundRes = await fetch('/api/testnet/fund', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: kp.publicKey })
        });
        const fundData = await fundRes.json();
        if (!fundRes.ok) throw new Error(fundData.message || 'Friendbot failed');
        wallet = { ...kp, sequence: null };
        sessionSpent = 0;
        $('wPub').innerHTML = '<a target="_blank" rel="noopener" href="https://stellar.expert/explorer/testnet/account/' + kp.publicKey + '">' + kp.publicKey + '</a>';
        $('wStatus').textContent = 'Funded on Stellar Testnet (local browser memory only)';
        $('wSpent').textContent = '0 XLM';
        $('btnRefreshBal').disabled = false;
        await refreshWalletBalance();
      } catch (e) {
        $('wStatus').textContent = 'Error: ' + e.message;
      } finally {
        $('btnFund').disabled = false;
      }
    });

    $('btnRefreshBal').addEventListener('click', refreshWalletBalance);
    $('btnRefreshReceipts').addEventListener('click', () => { loadReceipts(); loadTelemetry(); });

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
      if (activeTransport === 'rest') {
        const headers = { 'Content-Type': 'application/json' };
        if (paymentHeader) headers['PAYMENT-SIGNATURE'] = paymentHeader;
        return fetch(tool.restPath, {
          method: 'POST',
          headers,
          body: JSON.stringify(argsObj)
        });
      }
      const headers = { 'Content-Type': 'application/json' };
      if (paymentHeader) headers['PAYMENT-SIGNATURE'] = paymentHeader;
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
      addTrace('→ Unpaid Probe (' + activeTransport.toUpperCase() + ')', tool.restPath + ' / ' + tool.mcpName);
      const res = await sendRequest(tool, argsObj, null);
      const hdr = res.headers.get('PAYMENT-REQUIRED');
      const body = await res.json();
      $('respStatus').textContent = 'HTTP ' + res.status;
      $('respOut').textContent = JSON.stringify({ status: res.status, paymentRequiredHeaderDecoded: hdr ? decodeB64Json(hdr) : null, body }, null, 2);
      addTrace('← Challenge Issued (HTTP ' + res.status + ')', 'PAYMENT-REQUIRED header received with signed quote & memo', 'warn');
    });

    $('btnRunPaid').addEventListener('click', async () => {
      if (!wallet) { alert('Click "Generate & Fund Agent Wallet (Friendbot)" first!'); return; }
      clearTrace();
      $('btnRunPaid').disabled = true;
      try {
        const tool = getSelectedTool();
        const argsObj = JSON.parse($('toolArgs').value || '{}');
        const capCall = Number($('capCall').value || '0.10');
        const capSession = Number($('capSession').value || '1.00');
        const mode = $('settleMode').value;

        addTrace('1. Initial Unpaid Request', activeTransport === 'rest' ? ('POST ' + tool.restPath) : ('POST /mcp tools/call ' + tool.mcpName));
        const res1 = await sendRequest(tool, argsObj, null);
        const reqHdr = res1.headers.get('PAYMENT-REQUIRED');
        const body1 = await res1.json();
        if (!reqHdr) {
          $('respStatus').textContent = 'HTTP ' + res1.status;
          $('respOut').textContent = JSON.stringify(body1, null, 2);
          return;
        }
        const challenge = decodeB64Json(reqHdr);
        const quote = challenge.accepts[0];
        addTrace('2. HTTP 402 Challenge Verified', 'Quote ' + quote.amountXlm + ' XLM · Memo: ' + quote.memo + ' · ChallengeId: ' + quote.challengeId, 'warn');

        const priceNum = Number(quote.amountXlm);
        if (priceNum > capCall) {
          throw new Error('Agent Spend Guard blocked payment: ' + priceNum + ' XLM exceeds per-call cap ' + capCall + ' XLM');
        }
        if (sessionSpent + priceNum > capSession) {
          throw new Error('Agent Spend Guard blocked payment: session spend would exceed ' + capSession + ' XLM');
        }

        await refreshWalletBalance();
        addTrace('3. Local Client-Side Stellar Signing', 'Signing real Stellar Testnet payment XDR (' + quote.amountXlm + ' XLM → ' + quote.payTo.slice(0,8) + '… with memo ' + quote.memo + ')');
        const signed = window.Orbit402BrowserWallet.signPaymentXdr({
          secret: wallet.secret,
          sequence: wallet.sequence,
          destination: quote.payTo,
          amountXlm: quote.amountXlm,
          memo: quote.memo,
          networkPassphrase: PASSPHRASE
        });

        let payload = {
          x402Version: 2,
          scheme: quote.scheme,
          network: quote.network,
          challengeId: quote.challengeId,
          challengeSignature: quote.signature,
          expiresAt: quote.expiresAt,
          resource: quote.resource,
          amount: quote.amount,
          payTo: quote.payTo,
          memo: quote.memo,
          mode
        };

        if (mode === 'tx-hash') {
          addTrace('3b. Direct Horizon Submission', 'Submitting signed XDR directly to Horizon Testnet...');
          const hRes = await fetch(HORIZON_URL + '/transactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ tx: signed.txXdr }).toString()
          });
          if (!hRes.ok) throw new Error('Horizon submission failed: ' + await hRes.text());
          payload.txHash = signed.txHash;
        } else {
          payload.txXdr = signed.txXdr;
        }

        const paymentHeader = encodeB64Json(payload);
        lastPaymentHeader = paymentHeader;
        lastReplayTarget = { tool, argsObj };
        $('btnReplay').disabled = false;

        addTrace('4. Retry with PAYMENT-SIGNATURE', 'Sending cryptographic proof (' + mode + ') to Orbit402 gateway...');
        const res2 = await sendRequest(tool, argsObj, paymentHeader);
        const receiptHdr = res2.headers.get('PAYMENT-RESPONSE');
        const receipt = receiptHdr ? decodeB64Json(receiptHdr) : null;
        const body2 = await res2.json();

        $('respStatus').textContent = 'HTTP ' + res2.status + (receipt ? ' · SETTLED' : '');
        $('respOut').textContent = JSON.stringify({ paymentResponseHeader: receipt, response: body2 }, null, 2);

        if (receipt) {
          sessionSpent = Number((sessionSpent + Number(receipt.amountXlm)).toFixed(7));
          $('wSpent').textContent = sessionSpent + ' XLM';
          addTrace(
            '5. On-Chain Settlement Finalized (HTTP 200)',
            'Ledger #' + receipt.ledger + ' · <a target="_blank" rel="noopener" href="' + EXPLORER_TX + receipt.txHash + '">View on Stellar.Expert</a> · <a target="_blank" rel="noopener" href="' + receipt.horizonUrl + '">Horizon Tx</a>',
            'ok'
          );
        } else {
          addTrace('5. Gateway Response (HTTP ' + res2.status + ')', JSON.stringify(body2).slice(0, 180), 'err');
        }
        await refreshWalletBalance();
        await loadReceipts();
        await loadTelemetry();
      } catch (e) {
        addTrace('Blocked / Error', e.message, 'err');
        $('respStatus').textContent = 'ERROR';
        $('respOut').textContent = e.message;
      } finally {
        $('btnRunPaid').disabled = false;
      }
    });

    $('btnReplay').addEventListener('click', async () => {
      if (!lastPaymentHeader || !lastReplayTarget) return;
      addTrace('Replay Attack Simulation', 'Re-submitting already-settled PAYMENT-SIGNATURE header...');
      const res = await sendRequest(lastReplayTarget.tool, lastReplayTarget.argsObj, lastPaymentHeader);
      const body = await res.json();
      $('respStatus').textContent = 'HTTP ' + res.status + ' · REPLAY BLOCKED';
      $('respOut').textContent = JSON.stringify(body, null, 2);
      addTrace('Replay Protection Triggered (HTTP ' + res.status + ')', 'Cloudflare KV rejected duplicate txHash (' + (body.error || 'REPLAY_DETECTED') + ')', 'err');
    });

    initToolSelect();
    loadTelemetry();
    loadReceipts();
  </script>
</body>
</html>`;
}
