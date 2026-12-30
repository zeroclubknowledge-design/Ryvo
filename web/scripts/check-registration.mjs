// Run the real payment route and data loader against local doubles. No network or funds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
// Anything under @/lib that isn't mocked is the real module.
function load(file, mocks) {
  const source = read(file);
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const loadedModule = { exports: {} };
  vm.runInNewContext(code, { module: loadedModule, exports: loadedModule.exports, require: name => name in mocks ? mocks[name] : name.startsWith('@/lib/') ? load(`../${name.slice(2)}.ts`, mocks) : require(name), Request, Response, Buffer, process, console, Set, Map }, { filename: file });
  return loadedModule.exports;
}

let rows = [];
const actor = 'player-one', competition = 'custom-registration';
function paymentQuery() {
  let result = rows;
  const query = {
    select() { return query; },
    eq(key, value) { result = result.filter(row => row[key] === value); return query; },
    in(key, values) { result = result.filter(row => values.includes(row[key])); return query; },
    gte() { return query; }, order() { return query; }, limit() { return query; },
    async maybeSingle() { return { data: result[0] ?? null, error: null }; },
  };
  return query;
}
const route = await load('../app/api/competitions/pay/route.ts', {
  '@/lib/server/solana': { requestUser: async () => ({ user: { id: actor } }), serviceClient: () => ({ from: paymentQuery }) },
  '@/lib/solana-config': { SOLANA_RPC: 'http://localhost:8899', TREASURY_ADDRESS: '11111111111111111111111111111111', USDC_MINT: '11111111111111111111111111111111' },
});
const recover = async kind => {
  const response = await route.POST(new Request('http://localhost/api/competitions/pay', { method: 'POST', body: JSON.stringify({ action: 'resume', competitionId: competition, kind }) }));
  assert.equal(response.status, 200);
  return response.json();
};
rows = [{ id: 'launch', user_id: actor, competition_id: competition, kind: 'launch', status: 'paid' }];
assert.equal((await recover('entry')).status, 'none', 'A paid launch must not unlock a player board');
assert.equal((await recover('launch')).status, 'paid', 'Launch recovery still works');
assert.equal((await recover(undefined)).status, 'none', 'Older entry clients must also exclude launch payments');
rows.unshift({ id: 'entry', user_id: actor, competition_id: competition, kind: 'entry', status: 'paid' });
assert.equal((await recover('entry')).status, 'paid');
rows[0].status = 'refund_due';
assert.equal((await recover('entry')).status, 'refund_due', 'A refund does not become a successful entry');
rows[0].user_id = 'someone-else';
assert.equal((await recover('entry')).status, 'none', 'Other accounts cannot unlock this player’s board');

let entryError = null;
const tables = {
  competitions: [{definition:{id:'paid',title:'Visible artwork',theme:'explorer',total:12,status:'open'},creator_id:actor},{definition:{id:'paid-empty',title:'Empty board',theme:'bloom',total:10,status:'open'},creator_id:actor}], wallets: null, wallet_entries: [],
  player_boards: [{ competition_id: 'unpaid', pieces: [0, 1] }, { competition_id: 'paid', pieces: [2] }],
  competition_entries: [{ competition_id: 'paid' }, { competition_id: 'paid-empty' }, {competition_id:'deleted'}], token_program: null,
};
const db = { from(name) {
  const query = {
    select() { return query; }, eq() { return query; }, gt() { return query; }, order() { return query; }, limit() { return query; }, maybeSingle() { return query; },
    then(resolve, reject) { return Promise.resolve({ data: tables[name], error: name === 'competition_entries' ? entryError : null }).then(resolve, reject); },
  }; return query;
}, rpc: async () => ({ data: null, error: null }) };
const { loadLiveData } = await load('../lib/live-data.ts', { '@/lib/supabase': { supabase: () => db } });
const loaded = await loadLiveData({ id: actor });
assert.equal(loaded.competitions[0].creatorId,actor,'Creator identity is available to the edit control');
assert.equal(Object.hasOwn(loaded.state.boards,'deleted'),false,'Deleted or unpublished competitions leave no board card');
assert.equal(Object.hasOwn(loaded.state.boards, 'unpaid'), false, 'An orphan board is not a paid registration');
assert.deepEqual(Array.from(loaded.state.boards.paid), [2]);
assert.deepEqual(Array.from(loaded.state.boards['paid-empty']), [], 'A paid registration opens an empty board');
assert.equal(Object.keys((await loadLiveData(null)).state.boards).length, 0);
entryError = { message: 'Unavailable' };
await assert.rejects(() => loadLiveData({ id: actor }), /load the latest game data/, 'An unavailable payment check must never fall back to unpaid board records');
console.log('Registration checks passed: launch/entry isolation, recovery ownership, refunds, paid-only boards and fail-closed loading.');

const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {BoardGallery}=await load('../components/board-gallery.tsx',{
  '@/components/competition-edit-action':{CompetitionEditAction:()=>null},
  'next/link':{__esModule:true,default:({children,...props})=>React.createElement('a',props,children)},
  '@/components/collection-art':{Artwork:({theme})=>React.createElement('img',{src:theme,alt:'Competition artwork'}),Icon:()=>null},
});
const markup=renderToStaticMarkup(React.createElement(BoardGallery,{catalog:loaded.competitions,boards:{paid:[2,2,3],deleted:[0]}}));
assert.match(markup,/src="explorer"/,'Board cards render the competition artwork');
assert.match(markup,/2 \/ 12 unique pieces/,'Duplicates do not inflate board completion');
assert.doesNotMatch(markup,/board\/deleted|Your competition/,'Unknown competitions do not render fallback cards');
console.log('Board gallery checks passed: artwork, unique progress, creator identity and deleted competition filtering.');

const {CompetitionEditAction}=await load('../components/competition-edit-action.tsx',{
  '@/lib/competition-edit':{useCompetitionRules:()=>({admin:false,feeOptions:[200,500]})},
  '@/components/competition-edit':{CompetitionEditSheet:()=>null},
  '@/components/collection-art':{Icon:()=>null},
});
assert.match(renderToStaticMarkup(React.createElement(CompetitionEditAction,{competition:loaded.competitions[0],userId:actor,onSaved(){}})),/Edit competition/,'Creators have a visible edit action');
assert.equal(renderToStaticMarkup(React.createElement(CompetitionEditAction,{competition:loaded.competitions[0],userId:'another-player',onSaved(){}})),'','Other players do not see creator edit controls');
