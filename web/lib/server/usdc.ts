import 'server-only';
import { Connection, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { SOLANA_RPC, TREASURY_ADDRESS, USDC_MINT } from '@/lib/solana-config';

/** Shared USDC transfer building and checking for treasury deposits and payouts. */
export const connection = new Connection(process.env.SOLANA_RPC_URL || SOLANA_RPC, 'confirmed');
export const mint = new PublicKey(USDC_MINT);
export const treasury = new PublicKey(process.env.SOLANA_TREASURY_ADDRESS || TREASURY_ADDRESS);
export const ataOf = (owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

/** An exact USDC transfer from one wallet to another, tagged with a one-off reference key. */
export function usdcTransfer(from: PublicKey, to: PublicKey, amount: bigint, reference: PublicKey): TransactionInstruction[] {
  const transfer = createTransferCheckedInstruction(ataOf(from), mint, ataOf(to), from, amount, 6);
  transfer.keys.push({ pubkey: reference, isSigner: false, isWritable: false });
  return [createAssociatedTokenAccountIdempotentInstruction(from, ataOf(to), to, mint), transfer];
}

const same = (a: TransactionInstruction, b: TransactionInstruction) =>
  a.programId.equals(b.programId) && Buffer.from(a.data).equals(Buffer.from(b.data)) && a.keys.length === b.keys.length &&
  a.keys.every((k, i) => k.pubkey.equals(b.keys[i].pubkey) && k.isSigner === b.keys[i].isSigner && k.isWritable === b.keys[i].isWritable);

export async function buildTransfer(from: PublicKey, to: PublicKey, amount: bigint, reference: PublicKey) {
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(from, 'confirmed'),
    connection.getTokenAccountBalance(ataOf(from), 'confirmed').then((b) => BigInt(b.value.amount)).catch(() => BigInt(0)),
  ]);
  if (usdc < amount) throw new KnownError(`This wallet needs ${(Number(amount) / 1e6).toFixed(2)} USDC. It has ${(Number(usdc) / 1e6).toFixed(2)} USDC.`);
  if (lamports < 3_000_000) throw new KnownError('Add a little SOL (about 0.003) to this wallet to cover the network fee.');
  const block = await connection.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: from, blockhash: block.blockhash, lastValidBlockHeight: block.lastValidBlockHeight }).add(...usdcTransfer(from, to, amount, reference));
  return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), lastValidBlockHeight: block.lastValidBlockHeight };
}

/** Sends a signed transaction only if it is exactly the expected transfer; returns its signature once confirmed. */
export async function sendExact(serialized: string, lastValidBlockHeight: number, expected: (payer: PublicKey) => TransactionInstruction[], requiredPayer?: PublicKey) {
  const tx = Transaction.from(Buffer.from(serialized, 'base64'));
  const payer = tx.feePayer;
  if (!payer || !tx.recentBlockhash) throw new KnownError('Invalid transaction.');
  if (requiredPayer && !payer.equals(requiredPayer)) throw new KnownError('Sign with the Ryvo treasury wallet.');
  const want = expected(payer);
  if (tx.instructions.length !== want.length || !tx.instructions.every((ix, i) => same(ix, want[i]))) throw new KnownError('This transaction does not match the Ryvo transfer.');
  if (!tx.verifySignatures()) throw new KnownError('The wallet signature is missing or invalid.');
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
  const confirmed = await connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash, lastValidBlockHeight: lastValidBlockHeight || 0 }, 'confirmed');
  if (confirmed.value.err) throw new KnownError('Solana rejected the transfer. No USDC moved.');
  return { signature, payer: payer.toBase58() };
}

/** Finds a confirmed USDC transfer of exactly `amount` into `to`'s account; returns the sender's wallet. */
export async function findTransfer(signature: string, to: PublicKey, amount: bigint, opts: { reference?: string; from?: PublicKey } = {}) {
  const tx = await connection.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  if (!tx || tx.meta?.err) return null;
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  if (opts.reference && !keys.includes(opts.reference)) return null;
  for (const ix of tx.transaction.message.instructions) {
    if (!('parsed' in ix) || ix.program !== 'spl-token' || !['transferChecked', 'transfer'].includes(ix.parsed?.type)) continue;
    const info = ix.parsed.info;
    const value = info.tokenAmount?.amount ?? info.amount;
    if (info.destination !== ataOf(to).toBase58() || String(value) !== amount.toString()) continue;
    if (ix.parsed.type === 'transferChecked' && info.mint !== mint.toBase58()) continue;
    if (opts.from && info.source !== ataOf(opts.from).toBase58()) continue;
    // The reference key rides on the transfer, so parsers report the owner as
    // "multisigAuthority" (with the reference as a pseudo-signer). Either way
    // the owner must have actually signed this transaction.
    const owner = (info.authority ?? info.multisigAuthority) as string | undefined;
    if (!owner || !tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.toBase58() === owner)) continue;
    return owner;
  }
  return null;
}

/** An error whose message is safe and useful to show the person. */
export class KnownError extends Error {}
