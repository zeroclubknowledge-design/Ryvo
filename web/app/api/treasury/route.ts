import { assetInstructions, buildAssetTransfer, findAssetTransfer } from '@/lib/server/asset-transfer';
import { Keypair, PublicKey } from '@solana/web3.js';
import { requestUser, serviceClient } from '@/lib/server/solana';
import { KnownError, buildTransfer, connection, findTransfer, sendExact, treasury, usdcTransfer } from '@/lib/server/usdc';

/**
 * USDC in and out of Ryvo's treasury for the merchant market.
 *
 * Deposits (merchant float, or a player's cash-out sent from their wallet):
 *   deposit-prepare: the database opens a deposit with a one-off reference;
 *     the server builds the exact transfer to the treasury; the wallet signs.
 *   deposit-submit: the signed transfer must match exactly; the server sends
 *     and confirms it, then the database credits it.
 *   deposit-check: recovers a deposit whose confirmation was missed.
 * Payouts (an admin sending queued USDC from the treasury):
 *   payout-prepare / payout-submit: the same, signed by the treasury wallet.
 *   payout-record: records a transfer the admin made in Phantom directly,
 *     after checking it on Solana (from the treasury, exact amount, to the
 *     payout wallet).
 */
const headers = { 'Cache-Control': 'no-store' };
const fail = (message: string, status = 400) => Response.json({ error: message }, { status, headers });
const uuid = (v: unknown) => { if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/.test(v)) throw new KnownError('Invalid request.'); return v; };

type Deposit = { id: string; user_id: string; amount_micro: number; reference: string; status: string };
type Payout = { id: string; asset: string; amount_micro: number; wallet: string; reference: string | null; status: string };

async function rpc<T>(fn: string, args: Record<string, unknown>) {
  const { data, error } = await serviceClient().rpc(fn, args);
  if (error) throw new KnownError(error.code === 'PGRST202' ? 'The merchant market database update has not been applied yet.' : error.code === '23505' ? 'That transaction is already recorded.' : error.message);
  return data as T;
}
async function loadDeposit(id: unknown, userId: string) {
  const { data } = await serviceClient().from('ryvo_treasury_deposits').select('id,user_id,amount_micro,reference,status').eq('id', uuid(id)).maybeSingle();
  if (!data || data.user_id !== userId) throw new KnownError('Deposit not found.');
  return data as Deposit;
}
async function loadPayout(id: unknown) {
  const { data } = await serviceClient().from('ryvo_treasury_payouts').select('id,asset,amount_micro,wallet,reference,status').eq('id', uuid(id)).maybeSingle();
  if (!data) throw new KnownError('Payout not found.');
  return data as Payout;
}
async function isAdmin(userId: string) {
  const { data } = await serviceClient().from('ryvo_staff').select('role').eq('user_id', userId).maybeSingle();
  return data?.role === 'admin';
}

export async function POST(req: Request) {
  try {
    if (Number(req.headers.get('content-length') || 0) > 20000) return fail('Request too large.', 413);
    if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return fail('Invalid origin.', 403);
    const { user } = await requestUser(req);
    const body = await req.json();

    if (body.action === 'deposit-prepare') {
      let payer: PublicKey;
      try { payer = new PublicKey(body.wallet); } catch { return fail('Connect your Phantom wallet first.'); }
      const reference = Keypair.generate().publicKey;
      const opened = await rpc<{ id: string; amountMicro: number; wallet: string | null }>('ryvo_treasury_deposit_open', {
        actor: user.id, deposit_kind: body.kind, order_id: body.kind === 'cashout' ? uuid(body.orderId) : null,
        amount: body.kind === 'float' || body.kind === 'wallet' ? Number(body.amountMicro) : null, ref: reference.toBase58(),
      });
      if (opened.wallet && opened.wallet !== payer.toBase58()) return fail('Send from the wallet you chose for this cash-out.');
      const built = await buildTransfer(payer, treasury, BigInt(opened.amountMicro), reference);
      return Response.json({ deposit: opened, ...built }, { headers });
    }

    if (body.action === 'deposit-submit') {
      const dep = await loadDeposit(body.depositId, user.id);
      if (dep.status !== 'pending') return Response.json({ status: dep.status }, { headers });
      const sent = await sendExact(String(body.transaction ?? ''), Number(body.lastValidBlockHeight), (payer) => usdcTransfer(payer, treasury, BigInt(dep.amount_micro), new PublicKey(dep.reference)));
      return Response.json({ ...(await rpc<Record<string, unknown>>('ryvo_treasury_deposit_confirm', { deposit: dep.id, sig: sent.signature, payer_wallet: sent.payer })), signature: sent.signature }, { headers });
    }

    if (body.action === 'deposit-check') {
      const dep = await loadDeposit(body.depositId, user.id);
      if (dep.status === 'confirmed') return Response.json({ status: dep.status }, { headers });
      for (const item of await connection.getSignaturesForAddress(new PublicKey(dep.reference), { limit: 10 }, 'confirmed')) {
        if (item.err) continue;
        const payer = await findTransfer(item.signature, treasury, BigInt(dep.amount_micro), { reference: dep.reference });
        if (payer) return Response.json(await rpc<Record<string, unknown>>('ryvo_treasury_deposit_confirm', { deposit: dep.id, sig: item.signature, payer_wallet: payer }), { headers });
      }
      return Response.json({ status: 'pending' }, { headers });
    }

    if (['payout-prepare', 'payout-submit', 'payout-record'].includes(body.action)) {
      if (!(await isAdmin(user.id))) return fail('Administrator access required.', 403);
      const payout = await loadPayout(body.payoutId);
      if (payout.status === 'paid') return Response.json({ status: 'paid' }, { headers });
      const to = new PublicKey(payout.wallet), amount = BigInt(payout.amount_micro);

      if (body.action === 'payout-prepare') {
        let payer: PublicKey;
        try { payer = new PublicKey(body.wallet); } catch { return fail('Connect the Ryvo treasury wallet first.'); }
        if (!payer.equals(treasury)) return fail(`Connect the Ryvo treasury wallet (${treasury.toBase58().slice(0, 4)}…${treasury.toBase58().slice(-4)}) to send payouts.`);
        const reference = Keypair.generate().publicKey;
        await rpc('ryvo_treasury_payout_ref', { payout: payout.id, admin: user.id, ref: reference.toBase58() });
        return Response.json(await buildAssetTransfer(payout.asset, treasury, to, amount, reference), { headers });
      }
      if (body.action === 'payout-submit') {
        if (!payout.reference) return fail('Prepare this payout again.');
        const sent = await sendExact(String(body.transaction ?? ''), Number(body.lastValidBlockHeight), () => assetInstructions(payout.asset, treasury, to, amount, new PublicKey(payout.reference!)), treasury);
        return Response.json({ ...(await rpc<Record<string, unknown>>('ryvo_treasury_payout_paid', { payout: payout.id, admin: user.id, sig: sent.signature })), signature: sent.signature }, { headers });
      }
      const signature = String(body.signature ?? '').trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) return fail('Paste the transaction signature from Phantom.');
      const from = await findAssetTransfer(payout.asset, signature, to, amount, { from: treasury });
      if (from !== treasury.toBase58()) return fail(`That transaction isn't a ${(Number(amount) / (payout.asset==='SOL'?1e9:1e6)).toFixed(payout.asset==='SOL'?9:2)} ${payout.asset} transfer from the treasury to this wallet.`);
      return Response.json(await rpc<Record<string, unknown>>('ryvo_treasury_payout_paid', { payout: payout.id, admin: user.id, sig: signature }), { headers });
    }

    return fail('Invalid request.');
  } catch (e) {
    const message = e instanceof Error ? e.message : 'The transfer failed.';
    const known = e instanceof KnownError || /Sign in|not configured/.test(message);
    return fail(known ? message : 'The transfer could not be completed. If USDC left the wallet, check again shortly — it will be recorded.', known ? 400 : 502);
  }
}
