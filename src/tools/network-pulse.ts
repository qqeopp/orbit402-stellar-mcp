import type { HorizonClient } from '../stellar/horizon.js';
import type { SorobanClient } from '../stellar/soroban.js';
import { STELLAR_TESTNET_DEFAULTS, stroopsToXlm } from '../config/catalog.js';

export interface NetworkPulseResult {
  network: string;
  networkPassphrase: string;
  horizon: {
    latestLedger: number;
    closedAt: string;
    protocolVersion: number;
    baseFeeStroops: number;
    baseFeeXlm: string;
    baseReserveStroops: number;
    baseReserveXlm: string;
    successfulTxCount: number;
    failedTxCount: number;
    operationCount: number;
  };
  sorobanRpc: {
    status: string;
    latestLedger: number;
    oldestLedger: number;
    ledgerRetentionWindow: number;
  };
  horizonSorobanLedgerDelta: number;
  fetchedAt: string;
}

export async function runNetworkPulse(
  horizon: HorizonClient,
  soroban: SorobanClient,
  network: string = STELLAR_TESTNET_DEFAULTS.CAIP2_NETWORK,
  networkPassphrase: string = STELLAR_TESTNET_DEFAULTS.NETWORK_PASSPHRASE
): Promise<NetworkPulseResult> {
  const [ledger, sorobanHealth] = await Promise.all([
    horizon.getLatestLedger(),
    soroban.getHealth(),
  ]);

  return {
    network,
    networkPassphrase,
    horizon: {
      latestLedger: ledger.sequence,
      closedAt: ledger.closed_at,
      protocolVersion: ledger.protocol_version,
      baseFeeStroops: ledger.base_fee_in_stroops,
      baseFeeXlm: stroopsToXlm(BigInt(ledger.base_fee_in_stroops)),
      baseReserveStroops: ledger.base_reserve_in_stroops,
      baseReserveXlm: stroopsToXlm(BigInt(ledger.base_reserve_in_stroops)),
      successfulTxCount: ledger.successful_transaction_count,
      failedTxCount: ledger.failed_transaction_count,
      operationCount: ledger.operation_count,
    },
    sorobanRpc: {
      status: sorobanHealth.status,
      latestLedger: sorobanHealth.latestLedger,
      oldestLedger: sorobanHealth.oldestLedger,
      ledgerRetentionWindow: sorobanHealth.ledgerRetentionWindow,
    },
    horizonSorobanLedgerDelta: ledger.sequence - sorobanHealth.latestLedger,
    fetchedAt: new Date().toISOString(),
  };
}
