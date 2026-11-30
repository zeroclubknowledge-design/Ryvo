import { Connection, VersionedTransaction, type PublicKey, type SendOptions } from "@solana/web3.js";
import { Buffer } from "buffer";
import { SOLANA_RPC } from "@/lib/solana-config";

/**
 * Hands a server-built transaction to the wallet.
 *
 * Phantom recommends signAndSendTransaction, and its sign-only call can come
 * back empty (the adapter then returns the unsigned transaction, which fails
 * with "Missing signature"). So when the wallet can send, it signs and sends
 * itself and we return the signature; the server then records the payment
 * only after finding the exact transfer on Solana by its reference.
 * Wallets that can only sign get the old path: sign here, server sends.
 *
 * The transaction is handed over as a VersionedTransaction (same legacy
 * message, same bytes on the wire). Android's Mobile Wallet Adapter calls
 * serialize() on what it's given before Phantom opens; on a legacy
 * Transaction that demands every signature already be present and fails
 * with "Missing signature for public key". VersionedTransaction doesn't.
 */
export type PayWallet = {
  publicKey: PublicKey;
  signTransaction?: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
  sendTransaction?: (tx: VersionedTransaction, connection: Connection, options?: SendOptions) => Promise<string>;
};
export type WalletResult = { sent: string } | { signed: string };

// Only used if a transaction has no blockhash; every Ryvo transaction has one.
let connection: Connection | null = null;

export async function walletSubmit(serialized: string, wallet: PayWallet): Promise<WalletResult> {
  const tx = VersionedTransaction.deserialize(Buffer.from(serialized, "base64"));
  if (wallet.sendTransaction) {
    connection ??= new Connection(SOLANA_RPC, "confirmed");
    return { sent: await wallet.sendTransaction(tx, connection, { skipPreflight: false, preflightCommitment: "confirmed" }) };
  }
  if (!wallet.signTransaction) throw Error("This wallet can’t approve Solana payments. Connect Phantom.");
  const signed = await wallet.signTransaction(tx);
  // The fee payer signs first; an all-zero signature means the wallet didn't sign.
  if (!signed.signatures[0]?.some((byte) => byte !== 0)) {
    throw Error("Your wallet didn’t sign the payment. Nothing was sent — please try again.");
  }
  return { signed: Buffer.from(signed.serialize()).toString("base64") };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls `check` until it reports something other than pending (about 90 seconds). */
export async function waitFor<T extends { status: string }>(check: () => Promise<T | null>, done: (r: T) => boolean, tries = 30): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    await pause(3000);
    const result = await check().catch(() => null);
    if (result && done(result)) return result;
  }
  return null;
}
