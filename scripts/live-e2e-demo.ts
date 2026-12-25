import { Orbit402AgentClient } from '../src/client/agent-wallet.js';
import { STELLAR_TESTNET_DEFAULTS } from '../src/config/catalog.js';

const BASE_URL =
  process.env.ORBIT402_URL || 'https://orbit402-stellar-mcp.uulltcy.workers.dev';

async function main() {
  console.log(`\n=== Orbit402 Live Stellar Testnet End-to-End Agent Demo ===`);
  console.log(`Target Gateway: ${BASE_URL}\n`);

  // Check live Soroban orbit402_escrow contract telemetry
  const escrowRes = await fetch(`${BASE_URL}/api/v1/soroban/stats`);
  if (escrowRes.ok) {
    const escrow = (await escrowRes.json()) as {
      configured?: boolean;
      contractId?: string | null;
      stats?: { totalCalls: number; totalVolumeXlm: string } | null;
    };
    if (escrow.configured && escrow.contractId) {
      console.log(
        `0) Live Soroban Escrow Contract: ${escrow.contractId} (on-chain calls=${escrow.stats?.totalCalls ?? 0}, volume=${escrow.stats?.totalVolumeXlm ?? '0'} XLM)`
      );
    }
  }

  const agent = new Orbit402AgentClient({
    baseUrl: BASE_URL,
    budget: { maxPerCallXlm: '0.25', maxSessionXlm: '1.00' },
    settlementMode: 'tx-envelope',
  });

  console.log(`1) Generated ephemeral Stellar Testnet agent wallet: ${agent.publicKey}`);
  const funded = await agent.fundOnTestnet();
  console.log(
    `   Friendbot funding status=${funded.status}, txHash=${funded.hash ?? 'n/a'}`
  );
  if (funded.status >= 400) {
    throw new Error(`Friendbot funding failed with status ${funded.status}`);
  }

  // Call 1: REST x402 tx-envelope mode (Facilitator submits signed XDR) -> DEX Route Optimizer
  console.log(`\n2) REST Paid Call [tx-envelope]: POST /api/v1/dex/route (0.05 XLM)...`);
  const dexRes = await agent.callPaidRest(
    '/api/v1/dex/route',
    {
      sourceAsset: 'XLM',
      destinationAsset: `${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_CODE}:${STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_ISSUER}`,
      amount: '25',
    },
    'tx-envelope'
  );
  console.log(`   HTTP ${dexRes.status} | Settled txHash=${dexRes.receipt?.txHash}`);
  console.log(`   Ledger #${dexRes.receipt?.ledger} | Explorer: ${dexRes.receipt?.explorerUrl}`);

  // Replay Attack Verification: resend exact same PAYMENT-SIGNATURE header -> expect 409 Conflict
  console.log(`\n3) Replay Protection Verification (re-submitting settled tx header)...`);
  const replayRes = await fetch(`${BASE_URL}/api/v1/dex/route`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'PAYMENT-SIGNATURE': dexRes.paymentHeader ?? '',
    },
    body: JSON.stringify({ sourceAsset: 'XLM', amount: '25' }),
  });
  const replayBody = await replayRes.json();
  console.log(`   Replay HTTP ${replayRes.status} | Body: ${JSON.stringify(replayBody).slice(0, 140)}`);

  // Call 2: Streamable HTTP MCP paid tool call [tx-hash direct mode] -> Soroban USDC SAC Inspector
  console.log(
    `\n4) MCP Paid Call [tx-hash direct]: stellar_account_soroban_inspector (0.03 XLM)...`
  );
  const mcpInspectRes = await agent.callMcpTool(
    'stellar_account_soroban_inspector',
    { target: STELLAR_TESTNET_DEFAULTS.TESTNET_USDC_SAC, recentTxLimit: 3 },
    'tx-hash'
  );
  console.log(`   HTTP ${mcpInspectRes.status} | Settled txHash=${mcpInspectRes.receipt?.txHash}`);
  console.log(
    `   Ledger #${mcpInspectRes.receipt?.ledger} | Explorer: ${mcpInspectRes.receipt?.explorerUrl}`
  );

  // Call 3: REST x402 [tx-envelope] -> Audit Call 1's real on-chain transaction hash!
  console.log(
    `\n5) REST Paid Call [tx-envelope]: POST /api/v1/verify-tx auditing tx #1 (0.02 XLM)...`
  );
  const auditRes = await agent.callPaidRest(
    '/api/v1/verify-tx',
    { txHash: dexRes.receipt?.txHash },
    'tx-envelope'
  );
  console.log(`   HTTP ${auditRes.status} | Settled txHash=${auditRes.receipt?.txHash}`);
  console.log(`   Ledger #${auditRes.receipt?.ledger} | Explorer: ${auditRes.receipt?.explorerUrl}`);

  console.log(`\n=== Final Agent Spend Budget Telemetry ===`);
  console.log(JSON.stringify(agent.getBudgetSnapshot(), null, 2));

  console.log(`\n=== All Real Testnet Tx Hashes ===`);
  for (const r of agent.getReceipts()) {
    console.log(`- [${r.toolId}] (${r.mode}, ${r.amountXlm} XLM) ${r.txHash}`);
    console.log(`  Horizon:  ${r.horizonUrl}`);
    console.log(`  Explorer: ${r.explorerUrl}`);
  }
}

main().catch((err) => {
  console.error('Demo failed:', err);
  process.exit(1);
});
