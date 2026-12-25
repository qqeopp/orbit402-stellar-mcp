#!/usr/bin/env node
/**
 * Orbit402 — Standalone Headless Autonomous AI Agent Client CLI
 *
 * Run directly with Node.js >= 20 (zero TypeScript compilation required):
 *   npm run demo:agent
 *   ORBIT402_URL=https://orbit402-stellar-mcp.uulltcy.workers.dev node scripts/agent-client.mjs
 *
 * Flow:
 *   1. Discovers /.well-known/x402.json, /api/v1/soroban/stats, and /mcp (initialize + tools/list)
 *   2. Calls free MCP tool (orbit_network_pulse)
 *   3. Provisions an ephemeral Stellar Testnet agent wallet & funds via Friendbot
 *   4. Calls paid REST tool (/api/v1/dex/route): intercepts HTTP 402, enforces spend cap,
 *      signs real Stellar Testnet XDR bound to challenge memo, settles, parses live result
 *   5. Verifies HTTP 409 Conflict replay attack protection by re-submitting spent payment proof
 *   6. Calls paid Streamable HTTP MCP tool (stellar_account_soroban_inspector) end-to-end
 */

import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

const BASE_URL = (
  process.env.ORBIT402_URL || 'https://orbit402-stellar-mcp.uulltcy.workers.dev'
).replace(/\/+$/, '');
const HORIZON_URL = (
  process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org'
).replace(/\/+$/, '');
const FRIENDBOT_URL = (
  process.env.FRIENDBOT_URL || 'https://friendbot.stellar.org'
).replace(/\/+$/, '');
const MAX_PER_CALL_XLM = Number(process.env.MAX_PER_CALL_XLM || '0.10');
const MAX_SESSION_XLM = Number(process.env.MAX_SESSION_XLM || '0.50');

function encodeB64Json(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

function decodeB64Json(str) {
  const trimmed = str.trim();
  if (trimmed.startsWith('{')) return JSON.parse(trimmed);
  return JSON.parse(Buffer.from(trimmed, 'base64').toString('utf8'));
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function signStellarQuote(keypair, quote, mode = 'tx-envelope') {
  const accRes = await fetch(`${HORIZON_URL}/accounts/${keypair.publicKey()}`);
  if (!accRes.ok) {
    throw new Error(`Horizon account lookup failed (${accRes.status})`);
  }
  const acc = await accRes.json();
  const account = new Account(keypair.publicKey(), acc.sequence);

  let asset = Asset.native();
  if (quote.asset && quote.asset !== 'XLM') {
    const [code, issuer] = quote.asset.split(':');
    asset = new Asset(code, issuer);
  }

  const tx = new TransactionBuilder(account, {
    fee: '1000',
    networkPassphrase: quote.networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        destination: quote.payTo,
        asset,
        amount: quote.amountDecimal || quote.amountXlm,
      })
    )
    .addMemo(Memo.text(quote.memo))
    .setTimeout(180)
    .build();

  tx.sign(keypair);
  const txXdr = tx.toXDR();
  const txHash = bytesToHex(tx.hash());

  if (mode === 'tx-hash') {
    const subRes = await fetch(`${HORIZON_URL}/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ tx: txXdr }).toString(),
    });
    if (!subRes.ok) {
      throw new Error(`Direct Horizon submit failed (${subRes.status}): ${await subRes.text()}`);
    }
  }

  const payload = {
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
    mode,
    ...(mode === 'tx-envelope' ? { txXdr } : { txHash }),
  };

  return { headerValue: encodeB64Json(payload), txHash };
}

async function main() {
  console.log('\n============================================================');
  console.log(' Orbit402 Autonomous AI Agent CLI (Stellar Testnet x402 v2) ');
  console.log('============================================================');
  console.log(`Gateway: ${BASE_URL}`);
  console.log(`Spend Guard: max ${MAX_PER_CALL_XLM} XLM/call · ${MAX_SESSION_XLM} XLM/session\n`);

  // Step 1: Discover x402 capabilities & Soroban escrow contract
  console.log('[1/6] Discovering /.well-known/x402.json & /api/v1/soroban/stats ...');
  const [x402DiscRes, sorobanStatsRes] = await Promise.all([
    fetch(`${BASE_URL}/.well-known/x402.json`),
    fetch(`${BASE_URL}/api/v1/soroban/stats`),
  ]);
  const x402Disc = await x402DiscRes.json();
  const sorobanStats = await sorobanStatsRes.json();
  console.log(
    `  ✓ Network: ${x402Disc.network} | PayTo: ${x402Disc.payTo}`
  );
  console.log(
    `  ✓ Supported Assets: ${(x402Disc.supportedAssets || []).map((a) => a.code).join(', ')}`
  );
  console.log(
    `  ✓ Paid Resources: ${(x402Disc.resources || []).map((r) => `${r.id} (${r.priceXlm} XLM)`).join(' · ')}`
  );
  if (sorobanStats.configured && sorobanStats.contractId) {
    console.log(
      `  ✓ Live Soroban Escrow Contract: ${sorobanStats.contractId} (${sorobanStats.stats?.totalCalls ?? 0} calls, ${sorobanStats.stats?.totalVolumeXlm ?? '0'} XLM on-chain)`
    );
    const sampleReceiptRes = await fetch(
      `${BASE_URL}/api/v1/soroban/receipt/fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265`
    );
    if (sampleReceiptRes.ok) {
      const rec = await sampleReceiptRes.json();
      if (rec.found && rec.receipt) {
        console.log(
          `  ✓ On-Chain Soroban Receipt Verified: tool=${rec.receipt.toolId} amount=${rec.receipt.amountXlm} XLM ledger=#${rec.receipt.ledger}`
        );
      }
    }
  } else {
    console.log('  • Soroban escrow contract not yet configured on target');
  }

  // Step 2: MCP Discovery (initialize + tools/list)
  console.log('\n[2/6] Connecting to Streamable HTTP MCP (/mcp) ...');
  const initRes = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  const initJson = await initRes.json();
  const listRes = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  });
  const listJson = await listRes.json();
  const tools = listJson.result?.tools || [];
  console.log(
    `  ✓ MCP Server: ${initJson.result?.serverInfo?.name} v${initJson.result?.serverInfo?.version} (${tools.length} tools exposed)`
  );

  // Step 3: Ephemeral Stellar Testnet wallet & Friendbot funding
  console.log('\n[3/6] Provisioning ephemeral Stellar Testnet agent wallet via Friendbot ...');
  const keypair = process.env.AGENT_SECRET
    ? Keypair.fromSecret(process.env.AGENT_SECRET)
    : Keypair.random();
  console.log(`  • Agent Public Key: ${keypair.publicKey()}`);
  if (!process.env.AGENT_SECRET) {
    const fbRes = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(keypair.publicKey())}`);
    const fbJson = await fbRes.json().catch(() => ({}));
    if (!fbRes.ok) {
      throw new Error(`Friendbot failed (${fbRes.status}): ${JSON.stringify(fbJson)}`);
    }
    console.log(`  ✓ Funded 10,000 Testnet XLM | Friendbot tx: ${fbJson.hash || 'ok'}`);
  }

  let sessionSpent = 0;
  const receipts = [];

  // Step 4: Paid REST Call -> Auto-handle HTTP 402 -> Sign & Settle
  console.log('\n[4/6] Calling paid REST endpoint POST /api/v1/dex/route ...');
  const dexBody = {
    sourceAsset: 'XLM',
    destinationAsset: 'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    amount: '25',
  };
  const restProbe = await fetch(`${BASE_URL}/api/v1/dex/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dexBody),
  });
  if (restProbe.status !== 402) {
    throw new Error(`Expected HTTP 402 from unpaid call, got ${restProbe.status}`);
  }
  const restChallenge = decodeB64Json(restProbe.headers.get('PAYMENT-REQUIRED') || '{}');
  const restQuote = (restChallenge.accepts || []).find((a) => a.asset === 'XLM') || restChallenge.accepts[0];
  const restPrice = Number(restQuote.amountDecimal || restQuote.amountXlm);
  console.log(
    `  ✓ Received HTTP 402 | Quote: ${restPrice} ${restQuote.assetCode} | Accepts ${restChallenge.accepts.length} assets | Memo: ${restQuote.memo}`
  );
  if (restPrice > MAX_PER_CALL_XLM || sessionSpent + restPrice > MAX_SESSION_XLM) {
    throw new Error(`Spend guard aborted payment (${restPrice} XLM exceeds cap)`);
  }

  const restSigned = await signStellarQuote(keypair, restQuote, 'tx-envelope');
  const restPaid = await fetch(`${BASE_URL}/api/v1/dex/route`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'PAYMENT-SIGNATURE': restSigned.headerValue,
    },
    body: JSON.stringify(dexBody),
  });
  if (!restPaid.ok) {
    throw new Error(`Paid REST call failed (${restPaid.status}): ${await restPaid.text()}`);
  }
  const restReceipt = decodeB64Json(restPaid.headers.get('PAYMENT-RESPONSE') || '{}');
  const restData = await restPaid.json();
  sessionSpent += restPrice;
  receipts.push(restReceipt);
  console.log(
    `  ✓ Settled HTTP 200 | Ledger #${restReceipt.ledger} | Tx: ${restReceipt.txHash}`
  );
  console.log(`  ✓ DEX Recommendation: ${restData.data?.recommendation}`);

  // Step 5: Replay Attack Verification (expect HTTP 409)
  console.log('\n[5/6] Verifying Replay Protection (re-sending spent PAYMENT-SIGNATURE) ...');
  const replayRes = await fetch(`${BASE_URL}/api/v1/dex/route`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'PAYMENT-SIGNATURE': restSigned.headerValue,
    },
    body: JSON.stringify(dexBody),
  });
  const replayJson = await replayRes.json();
  if (replayRes.status !== 409) {
    throw new Error(`Expected HTTP 409 REPLAY_DETECTED, got ${replayRes.status}`);
  }
  console.log(`  ✓ Replay Blocked: HTTP ${replayRes.status} (${replayJson.error})`);

  // Step 6: Paid MCP Tool Call (inspect live Soroban contract or Testnet USDC SAC)
  const inspectTarget =
    sorobanStats.configured && sorobanStats.contractId
      ? sorobanStats.contractId
      : 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
  console.log(
    `\n[6/6] Calling paid MCP tool stellar_account_soroban_inspector on ${inspectTarget} ...`
  );
  const mcpProbe = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'stellar_account_soroban_inspector',
        arguments: { target: inspectTarget, recentTxLimit: 3 },
      },
    }),
  });
  const mcpChallengeHdr = mcpProbe.headers.get('PAYMENT-REQUIRED');
  if (!mcpChallengeHdr) {
    throw new Error('Expected PAYMENT-REQUIRED header on unpaid MCP tool call');
  }
  const mcpChallenge = decodeB64Json(mcpChallengeHdr);
  const mcpQuote = (mcpChallenge.accepts || []).find((a) => a.asset === 'XLM') || mcpChallenge.accepts[0];
  const mcpPrice = Number(mcpQuote.amountDecimal || mcpQuote.amountXlm);
  if (mcpPrice > MAX_PER_CALL_XLM || sessionSpent + mcpPrice > MAX_SESSION_XLM) {
    throw new Error(`Spend guard aborted MCP payment (${mcpPrice} XLM exceeds cap)`);
  }

  const mcpSigned = await signStellarQuote(keypair, mcpQuote, 'tx-hash');
  const mcpPaid = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'PAYMENT-SIGNATURE': mcpSigned.headerValue,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'stellar_account_soroban_inspector',
        arguments: { target: inspectTarget, recentTxLimit: 3 },
      },
    }),
  });
  const mcpReceipt = decodeB64Json(mcpPaid.headers.get('PAYMENT-RESPONSE') || '{}');
  const mcpJson = await mcpPaid.json();
  if (mcpJson.result?.isError) {
    throw new Error(`MCP tool returned error: ${mcpJson.result.content?.[0]?.text}`);
  }
  sessionSpent += mcpPrice;
  receipts.push(mcpReceipt);
  const parsedToolOut = JSON.parse(mcpJson.result?.content?.[0]?.text || '{}');
  console.log(
    `  ✓ Settled MCP Call (tx-hash) | Ledger #${mcpReceipt.ledger} | Tx: ${mcpReceipt.txHash}`
  );
  console.log(
    `  ✓ Soroban Contract Exists: ${parsedToolOut.data?.exists} | Executable: ${parsedToolOut.data?.instance?.executableType} | TTL Ledgers: ${parsedToolOut.data?.instance?.ttlRemainingLedgers}`
  );

  console.log('\n============================================================');
  console.log(` Autonomous Agent Run Complete · Total Spent: ${sessionSpent.toFixed(4)} XLM`);
  console.log('============================================================');
  for (const r of receipts) {
    console.log(`- [${r.toolId}] (${r.mode}, ${r.amountDecimal || r.amountXlm} ${r.assetCode || 'XLM'})`);
    console.log(`  TxHash:   ${r.txHash}`);
    console.log(`  Explorer: ${r.explorerUrl}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error('\n[Orbit402 Agent CLI Error]', err.message || err);
  process.exit(1);
});
