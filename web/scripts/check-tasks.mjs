// Runs every migration in PGlite and checks tasks and RYVO Credit airdrops:
// claims, admin review, one reward per task per player, and airdrops.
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
// Rerunnable.
await db.exec(await readFile(new URL('202612030024_tasks_airdrops.sql', dir), 'utf8'));
await db.exec(await readFile(new URL('202612040027_auto_tasks_piece_trading.sql', dir), 'utf8'));
await db.exec(await readFile(new URL('202612070031_automatic_referral_tasks.sql', dir), 'utf8'));
await db.exec(await readFile(new URL('202612070032_referral_history_rewards.sql', dir), 'utf8'));

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ada, bola, chi, admin] = [1, 2, 3, 9].map(uid);
for (const [id, name] of [[ada, 'ada'], [bola, 'bola'], [chi, 'chi'], [admin, 'admin']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const call = async (id, action, payload = {}) => {
  await db.exec(id ? 'set role authenticated' : 'set role anon');
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']);
  try { return (await db.query('select public.ryvo_tasks($1,$2::jsonb) as data', [action, JSON.stringify(payload)])).rows[0].data; }
  finally { await db.exec('reset role'); }
};
const credits = async (id) => Number((await db.query('select credits from public.wallets where user_id=$1', [id])).rows[0]?.credits ?? 0);
const history = async (id) => (await db.query(`select label,amount::int from public.wallet_entries where user_id=$1 and currency='RYVO' order by date`, [id])).rows;

// The two launch tasks exist (once, even after a rerun) but stay hidden until they have a link and are switched on.
let a = await call(admin, 'admin');
assert.deepEqual(a.tasks.map(t => [t.title, t.kind, t.active, t.reward]), [['Follow RYVO on X', 'social', false, 500], ['Repost the pinned post', 'social', false, 500],
  ['Refer 1 friend to RYVO', 'refer', false, 1000], ['Join a competition', 'join', false, 500]]);
assert.equal((await call(null, 'list')).tasks.length, 0);
const [follow, repost] = a.tasks;
await assert.rejects(() => call(admin, 'save-task', { ...follow, active: true, actionUrl: '' }), /Add the X link/);
await assert.rejects(() => call(ada, 'save-task', { ...follow, active: true }), /Administrator access required/);
await call(admin, 'save-task', { ...follow, actionUrl: 'https://x.com/ryvo', active: true });
a = await call(admin, 'save-task', { ...repost, actionUrl: 'https://x.com/ryvo/status/1', reward: 750, active: true });
let list = await call(null, 'list');
assert.deepEqual(list.tasks.map(t => [t.title, t.reward, t.claim]), [['Follow RYVO on X', 500, null], ['Repost the pinned post', 750, null]]);

// A player claims; nothing is paid until an admin approves.
await assert.rejects(() => call(null, 'claim', { taskId: follow.id, xUsername: 'ada' }), /Sign in/);
await assert.rejects(() => call(ada, 'claim', { taskId: follow.id, xUsername: 'not valid!' }), /X username/);
await assert.rejects(()=>call(ada,'claim',{taskId:follow.id,xUsername:'ada_art'}),/confirmation link/);
await assert.rejects(()=>call(ada,'claim',{taskId:follow.id,xUsername:'ada_art',proofUrl:'   '}),/confirmation link/);
await assert.rejects(()=>call(ada,'claim',{taskId:follow.id,xUsername:'ada_art',proofUrl:'https://'}),/confirmation link/);
await assert.rejects(()=>call(ada,'claim',{taskId:follow.id,xUsername:'ada_art',proofUrl:'https://x.com/bad link'}),/confirmation link/);
list = await call(ada, 'claim', { taskId: follow.id, xUsername: '@Ada_Art', proofUrl:'https://x.com/ada_art' });
assert.deepEqual([list.tasks[0].claim.status, list.xUsername], ['pending', 'ada_art']);
await assert.rejects(() => call(ada, 'claim', { taskId: follow.id, xUsername: 'ada_art' }), /already waiting/);
assert.equal(await credits(ada), 0);
assert.equal((await call(admin, 'queue')).pending, 1);

// Approve: the reward lands once, with a history line.
a = await call(admin, 'admin');
const claim = a.claims.find(c => c.xUsername === 'ada_art');
assert.deepEqual([claim.task, claim.ryvoUsername, claim.reward], ['Follow RYVO on X', 'ada', 500]);
await assert.rejects(() => call(ada, 'review', { claimId: claim.id, decision: 'approve' }), /Administrator access required/);
await call(admin, 'review', { claimId: claim.id, decision: 'approve' });
assert.equal(await credits(ada), 500);
await assert.rejects(() => call(admin, 'review', { claimId: claim.id, decision: 'approve' }), /already been reviewed/);
await assert.rejects(() => call(ada, 'claim', { taskId: follow.id, xUsername: 'ada_art' }), /already been rewarded/);
assert.equal(await credits(ada), 500, 'Paid once');
assert.equal((await call(admin, 'queue')).pending, 0);

// Reject: the player sees the note and can try again.
await call(bola, 'claim', { taskId: repost.id, xUsername: 'bola', proofUrl:'https://x.com/bola/status/1' });
let c2 = (await call(admin, 'admin')).claims.find(c => c.xUsername === 'bola');
await call(admin, 'review', { claimId: c2.id, decision: 'reject', note: 'We could not find your repost.' });
list = await call(bola, 'list');
assert.deepEqual([list.tasks[1].claim.status, list.tasks[1].claim.note], ['rejected', 'We could not find your repost.']);
await call(bola, 'claim', { taskId: repost.id, xUsername: 'bola', proofUrl: 'https://x.com/bola/status/2' });
c2 = (await call(admin, 'admin')).claims.find(c => c.xUsername === 'bola' && c.status === 'pending');
await call(admin, 'review', { claimId: c2.id, decision: 'approve' });
assert.equal(await credits(bola), 750);

// A switched-off task can't be claimed.
await call(admin, 'save-task', { ...follow, actionUrl: 'https://x.com/ryvo', active: false });
await assert.rejects(() => call(chi, 'claim', { taskId: follow.id, xUsername: 'chi' }), /isn't available/);

// Airdrops: by username or email, with a note in the player's history.
await assert.rejects(() => call(ada, 'airdrop', { recipient: 'chi', credits: 100, note: 'Hi' }), /Administrator access required/);
await assert.rejects(() => call(admin, 'airdrop', { recipient: 'nobody', credits: 100, note: 'Hi' }), /No player/);
await assert.rejects(() => call(admin, 'airdrop', { recipient: 'chi', credits: 0, note: 'Hi' }), /1 to 10,000,000/);
await assert.rejects(() => call(admin, 'airdrop', { recipient: 'chi', credits: 100, note: ' ' }), /short note/);
await call(admin, 'airdrop', { recipient: '@CHI', credits: 2000, note: 'Welcome to RYVO' });
a = await call(admin, 'airdrop', { recipient: 'chi@example.invalid', credits: 300, note: 'Launch day' });
assert.equal(await credits(chi), 2300);
assert.deepEqual((await history(chi)).map(r => [r.label, r.amount]), [['Airdrop · Welcome to RYVO', 2000], ['Airdrop · Launch day', 300]]);
assert.equal(a.airdrops.length, 2);
assert.ok((await db.query(`select count(*)::int n from public.ryvo_audit where action in ('airdrop','task:approve','task:reject','task:save')`)).rows[0].n >= 8);

// Automatic tasks: RYVO counts the activity itself and pays at once, once.
a = await call(admin, 'admin');
const refer = a.tasks.find(t => t.kind === 'refer'), joinTask = a.tasks.find(t => t.kind === 'join');
await assert.rejects(() => call(admin, 'save-task', { ...joinTask, kind: 'dance' }), /Choose what the player has to do/);
await assert.rejects(() => call(admin, 'save-task', { ...joinTask, target: 0 }), /1 to 1,000/);
await assert.rejects(() => call(admin, 'save-task', { ...joinTask, reward: 0 }), /reward from 1/);
await call(admin, 'save-task', { ...refer, active: true, reward: 1500 });
await call(admin, 'save-task', { ...joinTask, active: true, target: 2, reward: 400 });
await call(admin, 'save-task', { title: 'Open 3 pieces', description: 'Draw or unlock 3 pieces on any board.', actionLabel: 'Play', kind: 'draw', target: 3, reward: 250, active: true });
let auto = (await call(ada, 'list')).tasks.filter(t => t.kind !== 'social');
assert.deepEqual(auto.map(t => [t.kind, t.target, t.progress, t.reward]), [['refer', 1, 0, 1500], ['join', 2, 0, 400], ['draw', 3, 0, 250]]);
assert.ok((await call(null, 'list')).tasks.filter(t => t.kind !== 'social').every(t => t.progress === null), 'No progress when signed out');
await assert.rejects(() => call(ada, 'claim', { taskId: refer.id }), /Finish the task first: 0 of 1 done/);

// Some activity: a competition, a friend who signs up with Ada's link, joins and draws.
const comp = (n) => db.query(`insert into public.competitions(id,creator_id,definition,published) values($1,$2,$3,true)`, [n, admin, JSON.stringify({ id: n, title: n, total: 10, status: 'open' })]);
await comp('task-c1'); await comp('task-c2');
const enter = (cid, who) => db.query('insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values($1,$2,null,0,0)', [cid, who]);
await db.query(`insert into public.ryvo_referrals(referred_id,referrer_id,via_username) values($1,$2,'ada')`, [bola, ada]);
assert.equal((await call(ada, 'list')).tasks.find(t => t.kind === 'refer').progress, 0, 'A friend counts once they join a competition');
const adaBefore = await credits(ada);
await enter('task-c1', bola);
auto = (await call(ada, 'list')).tasks.filter(t => t.kind !== 'social');
assert.equal(auto[0].progress, 1);
assert.equal(await credits(ada),adaBefore+1500,'The confirmed join pays without opening Tasks or pressing Claim');
list = await call(ada, 'list');
assert.equal(list.tasks.find(t => t.id === refer.id).claim.status, 'approved');
assert.equal(await credits(ada), adaBefore + 1500);
await call(ada, 'claim', { taskId: refer.id });
assert.equal(await credits(ada), adaBefore + 1500, 'Paid once');
// Join 2 competitions.
await enter('task-c1', ada);
await assert.rejects(() => call(ada, 'claim', { taskId: joinTask.id }), /1 of 2 done/);
await enter('task-c2', ada);
await call(ada, 'claim', { taskId: joinTask.id });
assert.equal(await credits(ada), adaBefore + 1900);
// Open pieces: only activity after the task was created counts.
const drawTask = (await call(admin, 'admin')).tasks.find(t => t.kind === 'draw');
const draw = (who, when, src = 'draw') => db.query(`insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id,created_at) values('task-c1',$1,0,0,$3,$4,$2)`, [who, when, src, crypto.randomUUID()]);
await draw(bola, new Date(Date.now() - 86_400_000).toISOString());
await draw(bola, new Date().toISOString()); await draw(bola, new Date().toISOString(), 'trade');
assert.equal((await call(bola, 'list')).tasks.find(t => t.id === drawTask.id).progress, 1, 'Old draws and trades don’t count');
await draw(bola, new Date().toISOString(), 'unlock'); await draw(bola, new Date().toISOString());
const bolaBefore = await credits(bola);
await call(bola, 'claim', { taskId: drawTask.id });
assert.equal(await credits(bola), bolaBefore + 250);
// Admin sees automatic claims as already paid, never in the review queue.
a = await call(admin, 'admin');
assert.equal(a.pending, 0);
assert.ok(a.claims.some(c => c.kind === 'refer' && c.status === 'approved' && c.xUsername === null));
assert.deepEqual((await history(ada)).slice(-2).map(r => r.label), ['Task reward · Refer 1 friend to RYVO', 'Task reward · Join a competition']);

// An invited friend counts once, even if they enter more than one competition.
await enter('task-c2',bola);
assert.equal(await credits(ada),adaBefore+1900,'Further joins cannot repay an approved referral task');

// Existing eligible referrals are recovered exactly once by the repair migration.
const recover=uid(20),friend=uid(21),oldRef=uid(30),oldFriend=uid(31);
for(const [who,name,ref] of [[recover,'recover',null],[friend,'recoverfriend','recover'],[oldRef,'oldref',null],[oldFriend,'oldfriend','oldref']])
 await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[who,`${name}@example.invalid`,JSON.stringify({username:name,referred_by:ref})]);
await db.query("insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits,created_at) values('task-c1',$1,null,0,0,now()-interval '2 days')",[oldFriend]);
assert.equal(await credits(oldRef),1500,'Historical confirmed joins qualify too');
await db.exec('alter table public.competition_entries disable trigger ryvo_auto_referral_entry');
await enter('task-c1',friend);
await db.exec('alter table public.competition_entries enable trigger ryvo_auto_referral_entry');
assert.equal(await credits(recover),0);
const repair=(await readFile(new URL('202612070031_automatic_referral_tasks.sql',dir),'utf8'))+(await readFile(new URL('202612070032_referral_history_rewards.sql',dir),'utf8'));
await db.exec(repair);
assert.equal(await credits(recover),1500,'An eligible missed reward is backfilled');
await db.exec(repair);await call(recover,'list');
assert.equal(await credits(recover),1500,'Rerunning repair/list never pays twice');
assert.equal((await db.query("select count(*)::int n from public.wallet_entries where user_id=$1 and label like 'Task reward%'",[recover])).rows[0].n,1);
await call(recover,'claim',{taskId:refer.id});
// An inactive referral task does not pay; turning it on reconciles existing activity.
const disabled=(await db.query("insert into public.ryvo_tasks(title,kind,target,reward_credits,active,created_at) values('Later referral reward','refer',1,777,false,now()-interval '1 hour') returning id")).rows[0].id;
assert.equal(await credits(recover),1500);
await db.query('update public.ryvo_tasks set active=true where id=$1',[disabled]);
assert.equal(await credits(recover),2277);
await db.query('update public.ryvo_tasks set reward_credits=999 where id=$1',[disabled]);
assert.equal(await credits(recover),2277,'Editing a reward cannot re-pay an already approved claim');
await db.exec('set role authenticated');await assert.rejects(()=>db.query('select public.ryvo_pay_referral_tasks($1)',[recover]),/permission denied/);await assert.rejects(()=>db.query("select public.ryvo_tasks_before_auto_referrals('list')"),/permission denied/);await db.exec('reset role');
const more=uid(22);
await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[more,'more@example.invalid',JSON.stringify({username:'morefriend',referred_by:'recover'})]);
await enter('task-c1',more);
assert.equal(await credits(recover),2277+1500+999,'Another distinct friend earns another configured reward');
const beforeRerun=await credits(recover);
await db.exec(await readFile(new URL('202612070032_referral_history_rewards.sql',dir),'utf8'));
assert.equal(await credits(recover),beforeRerun,'History catch-up does not repay existing milestones');
const repeat=(await call(recover,'list')).tasks.find(t=>t.id===refer.id);
assert.deepEqual([repeat.qualifying,Number(repeat.earned),Number(repeat.rewarded)],[2,3000,2]);

// The reported case: five old invited friends, but only one former 100-credit payout.
const legacy=uid(40);
await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[legacy,'legacy@example.invalid',JSON.stringify({username:'legacyinviter'})]);
for(let n=41;n<=45;n++){
 await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[uid(n),`${n}@example.invalid`,JSON.stringify({username:`historical${n}`,referred_by:'legacyinviter'})]);
 await db.query("insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits,created_at) values('task-c1',$1,null,0,0,now()-interval '2 days')",[uid(n)]);
}
const legacyTask=(await db.query("insert into public.ryvo_tasks(title,kind,target,reward_credits,active) values('Historical 100 reward','refer',1,100,false) returning id")).rows[0].id;
const priorClaim=(await db.query("insert into public.ryvo_task_claims(task_id,user_id,reward_credits,status) values($1,$2,100,'approved') returning id",[legacyTask,legacy])).rows[0].id;
await db.query("select public.ryvo_grant_credits($1,100,'Legacy task reward',$2)",[legacy,'task:'+priorClaim]);
const beforeCatchup=await credits(legacy);
await db.query('update public.ryvo_tasks set active=true where id=$1',[legacyTask]);
assert.equal(await credits(legacy),beforeCatchup+400,'Four missing rewards added; the original 100 is not duplicated');
const historical=(await call(legacy,'list')).tasks.find(t=>t.id===legacyTask);
assert.deepEqual([historical.qualifying,Number(historical.earned),Number(historical.rewarded)],[5,500,5]);
const beforeGroup=await credits(legacy);
await db.query("insert into public.ryvo_tasks(title,kind,target,reward_credits,active) values('Two-friend milestone','refer',2,100,true)");
assert.equal(await credits(legacy),beforeGroup+200,'A configured target of two pays two completed groups for five friends');
await db.exec('set role authenticated');await assert.rejects(()=>db.query('select * from public.ryvo_referral_task_rewards'),/permission denied/);await db.exec('reset role');
console.log('Automatic referral rewards passed: confirmed joins, no double payment, historical recovery, task activation, timing and permissions.');
console.log('Task and airdrop checks passed, including automatic tasks.');
