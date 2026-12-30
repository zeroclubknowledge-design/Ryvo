// Runs every migration in PGlite and checks merchant floats, funding,
// cash-outs, rewards, appeals and the treasury payout queue.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
 alter table storage.objects enable row level security;
 create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
 grant usage on schema auth,public,storage to anon,authenticated,service_role; grant execute on function auth.uid() to anon,authenticated;`);
const dir = new URL('../../supabase/migrations/', import.meta.url);
for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(file, dir), 'utf8'));

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [admin, merchant, player, player2, creator, pending] = [1, 2, 3, 4, 5, 6].map(uid);
for (const [id, name] of [[admin, 'admin'], [merchant, 'ada'], [player, 'bola'], [player2, 'chidi'], [creator, 'creator'], [pending, 'pending']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
await db.query(`insert into public.ryvo_merchants(user_id,name,status,bank_name,account_name,account_number) values($1,'Ada Exchange','approved','Ryvo Bank','Ada Ventures','0123456789'),($2,'Not yet','pending','Bank','Name','1234567890')`, [merchant, pending]);

// Regression: onboarding must remain available after credit trading is retired.
const applicant = uid(7);
await db.query('insert into auth.users(id,email) values($1,$2)', [applicant, 'applicant@example.invalid']);
const operation = async (id, action, payload = {}) => {
  await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id]);
  try { return (await db.query('select public.ryvo_operation($1,$2::jsonb) as data', [action, JSON.stringify(payload)])).rows[0].data; }
  finally { await db.exec('reset role'); }
};
const application = { name: 'New Merchant', bank_name: 'Local Bank', account_name: 'New Merchant Ltd', account_number: '0123456789' };
await assert.rejects(() => operation(applicant, 'apply-merchant', { ...application, account_number: '123' }), /complete bank details/);
await operation(applicant, 'apply-merchant', application);
assert.equal((await operation(applicant, 'workspace')).merchant.status, 'pending', 'Applying must not approve the merchant automatically');
await assert.rejects(() => operation(applicant, 'apply-merchant', application), /already registered/);
await assert.rejects(() => operation(applicant, 'review-merchant', { user_id: applicant, status: 'approved' }), /Administrator/);
for (const action of ['save-offer', 'request-stock', 'save-settings', 'complete-order'])
  await assert.rejects(() => operation(applicant, action), /retired/, `${action} must remain retired`);
await db.exec('set role anon');
await assert.rejects(() => db.query(`select public.ryvo_operation('apply-merchant','{}')`), /permission denied/);
await db.exec('reset role');
await operation(admin, 'review-merchant', { user_id: applicant, status: 'approved' });
assert.equal((await operation(applicant, 'workspace')).merchant.status, 'approved');

const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const merchantWallet = b58(), playerWallet = b58();
const as = async (id, action, payload = {}) => { await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id]); try { return (await db.query('select public.ryvo_merchant_market($1,$2::jsonb) as data', [action, JSON.stringify(payload)])).rows[0].data; } finally { await db.exec('reset role'); } };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const desk = async () => (await db.query('select * from public.ryvo_merchant_desks where merchant_id=$1', [merchant])).rows[0];
const earnings = async (id) => (await db.query('select available_micro::int a, reserved_micro::int r from public.ryvo_usdc_earnings where user_id=$1', [id])).rows[0];
const wallet = async () => { const e = await earnings(merchant); return [e?.a ?? 0, e?.r ?? 0]; };
const payouts = async () => (await db.query(`select * from public.ryvo_treasury_payouts order by created_at`)).rows;
const bank = { bankName: 'Moniepoint', accountName: 'Bola Ade', accountNumber: '9988776655' };

// Desk set-up: going online needs a wallet; only approved merchants.
await assert.rejects(() => as(pending, 'desk'), /approved merchants/);
await assert.rejects(() => as(merchant, 'save-desk', { currency: 'NGN', buyRate: 160000, sellRate: 150000, online: true }), /Phantom wallet address/);
await assert.rejects(() => as(merchant, 'save-desk', { currency: 'NGN', payoutWallet: merchantWallet, phantomUsername: 'no spaces!' }), /Phantom username/);
const saved = await as(merchant, 'save-desk', { currency: 'NGN', buyRate: 160000, sellRate: 150000, payoutWallet: merchantWallet, phantomUsername: '@Ada_Pay', online: true });
assert.equal(saved.phantom_username, 'ada_pay', 'The @ is dropped and the username lower-cased');

// One balance: a confirmed deposit lands in the merchant's RYVO Wallet.
const dep = await service('select public.ryvo_treasury_deposit_open($1,$2,null,$3,$4) as data', [merchant, 'float', 50_000_000, b58()]);
await assert.rejects(() => service('select public.ryvo_treasury_deposit_open($1,$2,null,$3,$4) as data', [player, 'float', 50_000_000, b58()]), /approved merchants/);
await service('select public.ryvo_treasury_deposit_confirm($1,$2,$3) as data', [dep.id, b58() + b58(), merchantWallet]);
await service('select public.ryvo_treasury_deposit_confirm($1,$2,$3) as data', [dep.id, b58() + b58(), merchantWallet]);
assert.deepEqual(await wallet(), [50_000_000, 0], 'Confirming twice credits once');
assert.equal(Number((await desk()).float_micro), 0, 'There is no separate float any more');

// A $2 competition (entries now start at $2).
const launchComp = async () => {
  const id = `custom-${crypto.randomUUID()}`, art = `${creator}/${crypto.randomUUID()}.jpg`;
  const l = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [creator, 'launch', id,
    JSON.stringify({ title: 'Lagos lights', description: 'A city skyline at night, in twelve bright pieces.', artist: 'Ada', fee: 200, capacity: 10, winners: 1, total: 12, artworkPath: art, coverPath: art }), b58()]);
  await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [l.id, b58() + b58(), b58()]);
  return id;
};
const comp = await launchComp(), comp2 = await launchComp();

// Funding: the player pays the merchant naira; the merchant's RYVO Wallet pays the entry.
await assert.rejects(() => as(player, 'fund-merchants', { amountMicro: 1_000_000 }), /minimum is \$2/);
const list = await as(player, 'fund-merchants', { amountMicro: 2_000_000 });
assert.equal(list.length, 1); assert.equal(Number(list[0].fiatMinor), 320000, '$2 at ₦1,600 = ₦3,200'); assert.equal(list[0].account_number, undefined, 'The list never shows bank details');
assert.equal((await as(merchant, 'fund-merchants', { amountMicro: 2_000_000 })).length, 0, 'A merchant never sees their own desk');
await assert.rejects(() => as(player, 'fund-open', { kind: 'entry', competitionId: comp, merchantId: merchant, expectedMicro: 5_000_000 }), /price changed/);
const fund = await as(player, 'fund-open', { kind: 'entry', competitionId: comp, merchantId: merchant, expectedMicro: 2_000_000 });
assert.deepEqual(await wallet(), [48_000_000, 2_000_000], 'The USDC is held while the player pays');
let [mine] = await as(player, 'my-orders');
assert.equal(mine.account_number, '0123456789', 'The player sees where to pay'); assert.equal(Number(mine.fiat_minor), 320000);
await as(player, 'mark-paid', { id: fund.id });
await assert.rejects(() => as(player2, 'confirm-payment', { id: fund.id }), /not found/);
const settled = await as(merchant, 'confirm-payment', { id: fund.id });
assert.equal(settled.status, 'paid');
assert.equal((await db.query('select count(*)::int n from public.competition_entries where competition_id=$1 and user_id=$2', [comp, player])).rows[0].n, 1, 'The player joined');
let d = await desk();
assert.deepEqual([...(await wallet()), Number(d.tokens), d.counted_total], [48_000_000, 0, 0.5, 1], 'The merchant’s wallet pays, 0.5 RYVO earned');

// Cash-out from earnings: held while the merchant pays, then queued to the merchant's wallet.
await db.query('select public.ryvo_credit_earnings($1,$2,$3)', [player, 20_000_000, 'test-prize']);
const sellers = await as(player, 'cashout-merchants', { amountMicro: 5_000_000 });
assert.equal(Number(sellers[0].fiatMinor), 750000, '$5 at ₦1,500 = ₦7,500');
await assert.rejects(() => as(player, 'cashout-open', { merchantId: merchant, amountMicro: 50_000_000, source: 'earnings', ...bank }), /available in Ryvo earnings/);
const out = await as(player, 'cashout-open', { merchantId: merchant, amountMicro: 5_000_000, source: 'earnings', ...bank });
assert.equal(out.status, 'awaiting_merchant');
assert.deepEqual(await earnings(player), { a: 15_000_000, r: 5_000_000 });
await as(merchant, 'fiat-sent', { id: out.id });
await as(player, 'confirm-received', { id: out.id });
assert.deepEqual(await earnings(player), { a: 15_000_000, r: 0 });
let queue = await payouts();
assert.equal(queue.length, 1); assert.equal(queue[0].wallet, merchantWallet); assert.equal(queue[0].phantom_username, 'ada_pay'); assert.equal(Number(queue[0].amount_micro), 5_000_000);

// Each player counts for at most 3 of a merchant's transactions a day.
for (let i = 0; i < 2; i++) {
  const o = await as(player, 'cashout-open', { merchantId: merchant, amountMicro: 2_000_000, source: 'earnings', ...bank });
  await as(player, 'confirm-received', { id: o.id });
}
assert.equal((await desk()).counted_total, 3, 'Funding + three cash-outs: only three count today');

// The merchant's own bank account on the player side never counts.
await db.query('select public.ryvo_credit_earnings($1,$2,$3)', [player2, 30_000_000, 'test-prize-2']);
const selfDeal = await as(player2, 'cashout-open', { merchantId: merchant, amountMicro: 2_000_000, source: 'earnings', bankName: 'Ryvo Bank', accountName: 'Ada Ventures', accountNumber: '0123456789' });
await as(player2, 'confirm-received', { id: selfDeal.id });
assert.equal((await desk()).counted_total, 3, 'Paying the merchant’s own account doesn’t count');

// The 100th counted transaction adds $10; the count starts again.
await db.query('update public.ryvo_merchant_desks set reward_cycle=99 where merchant_id=$1', [merchant]);
await assert.rejects(() => as(merchant, 'withdraw-bonus'), /unlocks at \$10/);
const hundredth = await as(player2, 'cashout-open', { merchantId: merchant, amountMicro: 2_000_000, source: 'earnings', ...bank });
await as(player2, 'confirm-received', { id: hundredth.id });
d = await desk();
assert.deepEqual([d.reward_cycle, Number(d.bonus_micro)], [0, 10_000_000]);
await as(merchant, 'withdraw-bonus');
assert.equal(Number((await desk()).bonus_micro), 0);
assert.ok((await payouts()).some((p) => p.kind === 'bonus' && Number(p.amount_micro) === 10_000_000));
assert.equal((await db.query('select sum(amount)::float s from public.ryvo_token_entries where user_id=$1', [merchant])).rows[0].s, 2, '0.5 RYVO for each of the four counted transactions');

// Cash-out from a wallet: the USDC must reach the treasury first; a decline sends it back.
const fromWallet = await as(player2, 'cashout-open', { merchantId: merchant, amountMicro: 3_000_000, source: 'wallet', wallet: playerWallet, ...bank });
assert.equal(fromWallet.status, 'awaiting_deposit');
await assert.rejects(() => as(merchant, 'fiat-sent', { id: fromWallet.id }), /can't be updated/);
const cdep = await service('select public.ryvo_treasury_deposit_open($1,$2,$3,null,$4) as data', [player2, 'cashout', fromWallet.id, b58()]);
assert.equal(Number(cdep.amountMicro), 3_000_000);
await service('select public.ryvo_treasury_deposit_confirm($1,$2,$3) as data', [cdep.id, b58() + b58(), playerWallet]);
await as(merchant, 'decline', { id: fromWallet.id });
assert.ok((await payouts()).some((p) => p.kind === 'refund' && p.wallet === playerWallet && Number(p.amount_micro) === 3_000_000), 'Declined wallet cash-outs are queued back to the player');

// Appeal: Ryvo cancels a disputed funding order and the held USDC is freed.
const f2 = await as(player2, 'fund-open', { kind: 'entry', competitionId: comp2, merchantId: merchant });
await as(player2, 'mark-paid', { id: f2.id });
await as(merchant, 'dispute', { id: f2.id, reason: 'Nothing arrived' });
await assert.rejects(() => as(merchant, 'resolve', { id: f2.id, outcome: 'cancel' }), /Administrator/);
await as(admin, 'resolve', { id: f2.id, outcome: 'cancel' });
assert.deepEqual(await wallet(), [48_000_000, 0]);

// Unpaid funding orders expire and free the held USDC.
const f3 = await as(player2, 'fund-open', { kind: 'entry', competitionId: comp2, merchantId: merchant });
await db.query(`update public.ryvo_merchant_orders set expires_at=now()-interval '1 minute' where id=$1`, [f3.id]);
await as(player2, 'my-orders');
assert.equal((await db.query('select status from public.ryvo_merchant_orders where id=$1', [f3.id])).rows[0].status, 'expired');
assert.deepEqual(await wallet(), [48_000_000, 0]);

// Merchants withdraw like any player now; payouts are sent by an admin.
await assert.rejects(() => as(merchant, 'withdraw-float', { amountMicro: 8_000_000 }), /in your RYVO Wallet now/);
assert.deepEqual(await wallet(), [48_000_000, 0]);
const adminQueue = await as(admin, 'admin-queue');
assert.equal(adminQueue.payouts.length, 7, 'Five cash-out releases, the bonus and the refund wait for the admin');
await assert.rejects(() => as(player, 'admin-queue'), /Administrator/);
const first = adminQueue.payouts[0];
await assert.rejects(() => service('select public.ryvo_treasury_payout_ref($1,$2,$3) as data', [first.id, player, b58()]), /Administrator/);
const ref = await service('select public.ryvo_treasury_payout_ref($1,$2,$3) as data', [first.id, admin, b58()]);
assert.equal(ref.wallet, first.wallet);
await service('select public.ryvo_treasury_payout_paid($1,$2,$3) as data', [first.id, admin, b58() + b58()]);
assert.equal((await as(admin, 'admin-queue')).payouts.length, 6);

// Tables are only reachable through these functions.
await db.exec('set role authenticated');
await assert.rejects(() => db.query('select * from public.ryvo_merchant_desks'), /permission denied/);
await assert.rejects(() => db.query('select public.ryvo_complete_fund($1,true)', [fund.id]), /permission denied/);
await db.exec('reset role');
console.log('Merchant checks passed.');
