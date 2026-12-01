import { Keypair, PublicKey } from '@solana/web3.js';
import { requestUser, serviceClient } from '@/lib/server/solana';
import { KnownError, buildTransfer, connection, findTransfer, sendExact, treasury, usdcTransfer } from '@/lib/server/usdc';

/**
 * RYVO PRO, paid and used with USDC on Solana.
 *
 * join-*: $10 to the Ryvo treasury. The database opens the payment with a
 *   one-off reference and the username to claim; the wallet signs (or signs
 *   and sends) the exact transfer; the seat is recorded once Solana shows it.
 * send-*: a member sends USDC from their wallet straight to another member's
 *   wallet, found by RYVO username. Ryvo never holds this money; it only
 *   builds the transfer and records it once it lands.
 */
const headers = { 'Cache-Control': 'no-store' };
const fail = (message: string, status = 400) => Response.json({ error: message }, { status, headers });
const uuid = (v: unknown) => { if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/.test(v)) throw new KnownError('Invalid request.'); return v; };
const sigOf = (v: unknown) => (typeof v === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(v) ? v : null);

async function rpc<T>(fn: string, args: Record<string, unknown>) {
  const { data, error } = await serviceClient().rpc(fn, args);
  if (error) throw new KnownError(error.code === 'PGRST202' ? 'RYVO PRO needs the latest Ryvo database update.' : error.code === '23505' ? 'That transaction is already recorded.' : error.message);
  return data as T;
}
function walletOf(value: unknown) {
  try { return new PublicKey(String(value)); } catch { throw new KnownError('Connect your Phantom wallet first.'); }
}

type ProPayment = { id: string; user_id: string; amount_micro: number; reference: string; status: string };
type Transfer = { id: string; sender_id: string; amount_micro: number; reference: string; from_wallet: string; to_wallet: string; status: string };

async function loadPayment(id: unknown, userId: string) {
  const { data } = await serviceClient().from('ryvo_pro_payments').select('id,user_id,amount_micro,reference,status').eq('id', uuid(id)).maybeSingle();
  if (!data || data.user_id !== userId) throw new KnownError('Payment not found.');
  return data as ProPayment;
}
async function loadTransfer(id: unknown, userId: string) {
  const { data } = await serviceClient().from('ryvo_pro_transfers').select('id,sender_id,amount_micro,reference,from_wallet,to_wallet,status').eq('id', uuid(id)).maybeSingle();
  if (!data || data.sender_id !== userId) throw new KnownError('Transfer not found.');
  return data as Transfer;
}

export async function POST(req: Request) {
  try {
    if (Number(req.headers.get('content-length') || 0) > 20000) return fail('Request too large.', 413);
    if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return fail('Invalid origin.', 403);
    const { user } = await requestUser(req);
    const body = await req.json();

    if (body.action === 'join-prepare') {
      const payer = walletOf(body.wallet);
      const reference = Keypair.generate().publicKey;
      const opened = await rpc<{ id: string; amountMicro: number; handle: string }>('ryvo_pro_prepare', { actor: user.id, v_handle: String(body.handle ?? ''), ref: reference.toBase58() });
      if (body.expectedMicro != null && Number(body.expectedMicro) !== Number(opened.amountMicro)) return fail('The RYVO PRO price changed. Refresh and review it before paying.');
      return Response.json({ payment: opened, ...(await buildTransfer(payer, treasury, BigInt(opened.amountMicro), reference)) }, { headers });
    }

    if (body.action === 'join-submit') {
      const p = await loadPayment(body.paymentId, user.id);
      if (p.status !== 'pending') return Response.json({ status: p.status }, { headers });
      const sent = await sendExact(String(body.transaction ?? ''), Number(body.lastValidBlockHeight), (payer) => usdcTransfer(payer, treasury, BigInt(p.amount_micro), new PublicKey(p.reference)));
      return Response.json({ ...(await rpc<Record<string, unknown>>('ryvo_pro_settle', { payment: p.id, sig: sent.signature, v_wallet: sent.payer })), signature: sent.signature }, { headers });
    }

    if (body.action === 'join-check') {
      const p = await loadPayment(body.paymentId, user.id);
      if (p.status !== 'pending') return Response.json({ status: p.status }, { headers });
      const given = sigOf(body.signature);
      const candidates = given ? [given] : [];
      for (const item of await connection.getSignaturesForAddress(new PublicKey(p.reference), { limit: 10 }, 'confirmed')) if (!item.err) candidates.push(item.signature);
      for (const signature of candidates) {
        const payer = await findTransfer(signature, treasury, BigInt(p.amount_micro), { reference: p.reference });
        if (payer) return Response.json({ ...(await rpc<Record<string, unknown>>('ryvo_pro_settle', { payment: p.id, sig: signature, v_wallet: payer })), signature }, { headers });
      }
      return Response.json({ status: 'pending' }, { headers });
    }

    if (body.action === 'send-prepare') {
      const from = walletOf(body.wallet);
      const amount = Math.round(Number(body.amountMicro));
      if (!Number.isSafeInteger(amount)) return fail('Enter an amount to send.');
      const reference = Keypair.generate().publicKey;
      const opened = await rpc<{ id: string; toWallet: string; handle: string; amountMicro: number }>('ryvo_pro_transfer_open', {
        actor: user.id, v_handle: String(body.handle ?? ''), amount, v_from: from.toBase58(), v_note: typeof body.note === 'string' ? body.note.slice(0, 80) : null, ref: reference.toBase58(),
      });
      return Response.json({ transfer: opened, ...(await buildTransfer(from, new PublicKey(opened.toWallet), BigInt(opened.amountMicro), reference)) }, { headers });
    }

    if (body.action === 'send-submit') {
      const t = await loadTransfer(body.transferId, user.id);
      if (t.status !== 'pending') return Response.json({ status: t.status }, { headers });
      const to = new PublicKey(t.to_wallet);
      const sent = await sendExact(String(body.transaction ?? ''), Number(body.lastValidBlockHeight), (payer) => usdcTransfer(payer, to, BigInt(t.amount_micro), new PublicKey(t.reference)), new PublicKey(t.from_wallet));
      return Response.json(await rpc<Record<string, unknown>>('ryvo_pro_transfer_sent', { transfer: t.id, sig: sent.signature }), { headers });
    }

    if (body.action === 'send-check') {
      const t = await loadTransfer(body.transferId, user.id);
      if (t.status !== 'pending') return Response.json({ status: t.status }, { headers });
      const to = new PublicKey(t.to_wallet), from = new PublicKey(t.from_wallet);
      const given = sigOf(body.signature);
      const candidates = given ? [given] : [];
      for (const item of await connection.getSignaturesForAddress(new PublicKey(t.reference), { limit: 10 }, 'confirmed')) if (!item.err) candidates.push(item.signature);
      for (const signature of candidates) {
        if (await findTransfer(signature, to, BigInt(t.amount_micro), { reference: t.reference, from })) return Response.json(await rpc<Record<string, unknown>>('ryvo_pro_transfer_sent', { transfer: t.id, sig: signature }), { headers });
      }
      return Response.json({ status: 'pending' }, { headers });
    }

    return fail('Invalid request.');
  } catch (e) {
    const message = e instanceof Error ? e.message : 'The payment failed.';
    const known = e instanceof KnownError || /Sign in|not configured/.test(message);
    return fail(known ? message : 'The payment could not be completed. If USDC left your wallet, it will be recorded — check again shortly.', known ? 400 : 502);
  }
}
