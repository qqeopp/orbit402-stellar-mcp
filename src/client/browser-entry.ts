import {
  Account,
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

export interface BrowserWalletApi {
  generateKeypair(): { publicKey: string; secret: string };
  signPaymentXdr(params: {
    secret: string;
    sequence: string;
    destination: string;
    amountXlm: string;
    memo: string;
    networkPassphrase: string;
  }): { txXdr: string; txHash: string; source: string };
}

const Orbit402BrowserWallet: BrowserWalletApi = {
  generateKeypair() {
    const kp = Keypair.random();
    return {
      publicKey: kp.publicKey(),
      secret: kp.secret(),
    };
  },
  signPaymentXdr(params) {
    const kp = Keypair.fromSecret(params.secret);
    const account = new Account(kp.publicKey(), params.sequence);
    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: params.networkPassphrase,
    })
      .addOperation(
        Operation.payment({
          destination: params.destination,
          asset: Asset.native(),
          amount: params.amountXlm,
        })
      )
      .addMemo(Memo.text(params.memo))
      .setTimeout(180)
      .build();
    tx.sign(kp);
    const txHash = Array.from(tx.hash(), (b) => b.toString(16).padStart(2, '0')).join('');
    return {
      txXdr: tx.toXDR(),
      txHash,
      source: kp.publicKey(),
    };
  },
};

(globalThis as unknown as { Orbit402BrowserWallet: BrowserWalletApi }).Orbit402BrowserWallet =
  Orbit402BrowserWallet;
