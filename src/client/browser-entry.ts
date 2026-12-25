import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  getAddress as freighterGetAddress,
  getNetwork as freighterGetNetwork,
  isConnected as freighterIsConnected,
  requestAccess as freighterRequestAccess,
  signTransaction as freighterSignTransaction,
} from '@stellar/freighter-api';

interface LegacyWindowFreighterApi {
  isConnected?: () => Promise<boolean | { isConnected?: boolean }>;
  requestAccess?: () => Promise<string | { address?: string; error?: unknown }>;
  getPublicKey?: () => Promise<string>;
  getNetwork?: () => Promise<string | { network?: string; networkPassphrase?: string }>;
  signTransaction?: (
    xdr: string,
    opts?: { networkPassphrase?: string; accountToSign?: string; address?: string }
  ) => Promise<string | { signedTxXdr?: string; signerAddress?: string; error?: unknown }>;
}

export interface FreighterDetectionResult {
  installed: boolean;
  source: 'freighter-api' | 'window' | 'none';
}

export interface FreighterConnectionResult {
  address: string;
  network: string;
  networkPassphrase: string;
  isTestnet: boolean;
  source: 'freighter-api' | 'window';
}

export interface BrowserWalletApi {
  generateKeypair(): { publicKey: string; secret: string };
  buildUnsignedPaymentXdr(params: {
    sourcePublicKey: string;
    sequence: string;
    destination: string;
    amountDecimal: string;
    asset?: string;
    memo: string;
    networkPassphrase: string;
  }): { txXdr: string; txHash: string; source: string };
  signPaymentXdr(params: {
    secret: string;
    sequence: string;
    destination: string;
    amountXlm?: string;
    amountDecimal?: string;
    asset?: string;
    memo: string;
    networkPassphrase: string;
  }): { txXdr: string; txHash: string; source: string };
  hashTransactionXdr(
    txXdr: string,
    networkPassphrase: string
  ): { txHash: string; source: string; signatureCount: number };
  detectFreighter(): Promise<FreighterDetectionResult>;
  connectFreighter(): Promise<FreighterConnectionResult>;
  signWithFreighter(params: {
    unsignedXdr: string;
    networkPassphrase: string;
    address: string;
  }): Promise<{ signedTxXdr: string; signerAddress: string; txHash: string }>;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseStellarAsset(assetSpec?: string): Asset {
  if (!assetSpec || assetSpec.toUpperCase() === 'XLM' || assetSpec.toLowerCase() === 'native') {
    return Asset.native();
  }
  const [code, issuer] = assetSpec.split(':');
  if (!code || !issuer) {
    throw new Error(`Invalid Stellar asset spec: ${assetSpec}`);
  }
  return new Asset(code, issuer);
}

function getWindowFreighter(): LegacyWindowFreighterApi | null {
  const g = globalThis as unknown as { freighterApi?: LegacyWindowFreighterApi };
  return g.freighterApi ?? null;
}

function formatFreighterError(err: unknown): string {
  if (!err) return 'Unknown Freighter error';
  if (typeof err === 'string') return err;
  if (typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message ?? 'Freighter error');
  }
  return String(err);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const Orbit402BrowserWallet: BrowserWalletApi = {
  generateKeypair() {
    const kp = Keypair.random();
    return {
      publicKey: kp.publicKey(),
      secret: kp.secret(),
    };
  },

  buildUnsignedPaymentXdr(params) {
    const account = new Account(params.sourcePublicKey, params.sequence);
    const asset = parseStellarAsset(params.asset);
    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: params.networkPassphrase,
    })
      .addOperation(
        Operation.payment({
          destination: params.destination,
          asset,
          amount: params.amountDecimal,
        })
      )
      .addMemo(Memo.text(params.memo))
      .setTimeout(180)
      .build();
    return {
      txXdr: tx.toXDR(),
      txHash: bytesToHex(tx.hash()),
      source: params.sourcePublicKey,
    };
  },

  signPaymentXdr(params) {
    const kp = Keypair.fromSecret(params.secret);
    const account = new Account(kp.publicKey(), params.sequence);
    const asset = parseStellarAsset(params.asset);
    const amount = params.amountDecimal ?? params.amountXlm ?? '0.05';
    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: params.networkPassphrase,
    })
      .addOperation(
        Operation.payment({
          destination: params.destination,
          asset,
          amount,
        })
      )
      .addMemo(Memo.text(params.memo))
      .setTimeout(180)
      .build();
    tx.sign(kp);
    return {
      txXdr: tx.toXDR(),
      txHash: bytesToHex(tx.hash()),
      source: kp.publicKey(),
    };
  },

  hashTransactionXdr(txXdr, networkPassphrase) {
    const parsed = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    return {
      txHash: bytesToHex(parsed.hash()),
      source: 'source' in parsed ? parsed.source : '',
      signatureCount: parsed.signatures.length,
    };
  },

  async detectFreighter() {
    const legacy = getWindowFreighter();
    try {
      const res = await withTimeout(
        freighterIsConnected(),
        1200,
        { isConnected: false } as { isConnected: boolean }
      );
      if (res && res.isConnected) {
        return { installed: true, source: 'freighter-api' };
      }
    } catch {
      // fall through to window.freighterApi check
    }
    if (legacy) {
      try {
        const connected = legacy.isConnected ? await legacy.isConnected() : true;
        const ok = typeof connected === 'boolean' ? connected : Boolean(connected?.isConnected);
        if (ok) {
          return { installed: true, source: 'window' };
        }
      } catch {
        // ignore
      }
    }
    return { installed: false, source: 'none' };
  },

  async connectFreighter() {
    const detected = await this.detectFreighter();
    if (!detected.installed) {
      throw new Error(
        'Freighter extension was not detected. Install Freighter (freighter.app) or switch to Instant Ephemeral Friendbot Wallet.'
      );
    }

    if (detected.source === 'freighter-api') {
      const access = await freighterRequestAccess();
      if (access.error) {
        throw new Error(`Freighter access rejected: ${formatFreighterError(access.error)}`);
      }
      let address = access.address;
      if (!address) {
        const addrRes = await freighterGetAddress();
        if (addrRes.error) {
          throw new Error(`Freighter getAddress failed: ${formatFreighterError(addrRes.error)}`);
        }
        address = addrRes.address;
      }
      if (!address) {
        throw new Error('Freighter did not return a Stellar G... public address');
      }
      const net = await freighterGetNetwork();
      const network = net.network || 'UNKNOWN';
      const networkPassphrase = net.networkPassphrase || '';
      const isTestnet =
        network.toUpperCase() === 'TESTNET' ||
        networkPassphrase.includes('Test SDF Network');
      return {
        address,
        network,
        networkPassphrase,
        isTestnet,
        source: 'freighter-api',
      };
    }

    const legacy = getWindowFreighter();
    if (!legacy) {
      throw new Error('window.freighterApi unavailable');
    }
    const rawAccess = legacy.requestAccess
      ? await legacy.requestAccess()
      : legacy.getPublicKey
        ? await legacy.getPublicKey()
        : '';
    const address =
      typeof rawAccess === 'string' ? rawAccess : (rawAccess?.address ?? '');
    if (!address) {
      throw new Error('Freighter did not return a public key');
    }
    const rawNet = legacy.getNetwork ? await legacy.getNetwork() : 'TESTNET';
    const network = typeof rawNet === 'string' ? rawNet : (rawNet?.network ?? 'TESTNET');
    const networkPassphrase =
      typeof rawNet === 'string' ? '' : (rawNet?.networkPassphrase ?? '');
    const isTestnet =
      network.toUpperCase() === 'TESTNET' ||
      networkPassphrase.includes('Test SDF Network');
    return {
      address,
      network,
      networkPassphrase,
      isTestnet,
      source: 'window',
    };
  },

  async signWithFreighter(params) {
    const detected = await this.detectFreighter();
    if (!detected.installed) {
      throw new Error('Freighter wallet extension is not connected');
    }

    if (detected.source === 'freighter-api') {
      const signed = await freighterSignTransaction(params.unsignedXdr, {
        networkPassphrase: params.networkPassphrase,
        address: params.address,
      });
      if (signed.error) {
        throw new Error(`Freighter signing rejected: ${formatFreighterError(signed.error)}`);
      }
      if (!signed.signedTxXdr) {
        throw new Error('Freighter returned an empty signed XDR');
      }
      const { txHash } = this.hashTransactionXdr(signed.signedTxXdr, params.networkPassphrase);
      return {
        signedTxXdr: signed.signedTxXdr,
        signerAddress: signed.signerAddress || params.address,
        txHash,
      };
    }

    const legacy = getWindowFreighter();
    if (!legacy?.signTransaction) {
      throw new Error('window.freighterApi.signTransaction is unavailable');
    }
    const res = await legacy.signTransaction(params.unsignedXdr, {
      networkPassphrase: params.networkPassphrase,
      accountToSign: params.address,
      address: params.address,
    });
    const signedTxXdr = typeof res === 'string' ? res : (res?.signedTxXdr ?? '');
    if (!signedTxXdr) {
      throw new Error('Freighter returned an empty signed XDR');
    }
    const { txHash } = this.hashTransactionXdr(signedTxXdr, params.networkPassphrase);
    return {
      signedTxXdr,
      signerAddress: typeof res === 'string' ? params.address : (res?.signerAddress ?? params.address),
      txHash,
    };
  },
};

(globalThis as unknown as { Orbit402BrowserWallet: BrowserWalletApi }).Orbit402BrowserWallet =
  Orbit402BrowserWallet;
