import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=await readFile(new URL('../lib/app-entry.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
const {resumeDestination,RETURN_AFTER_MS}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const now=100000000;
assert.equal(resumeDestination('/board/custom-test',{path:'/board/custom-test',at:now-RETURN_AFTER_MS},now),'/explore');
assert.equal(resumeDestination('/wallet',{path:'/wallet',at:now-60000},now),null,'Short wallet handoffs stay on the payment page');
assert.equal(resumeDestination('/explore',{path:'/wallet',at:now-60000},now,true),'/wallet','Short installed-app relaunches can resume');
assert.equal(resumeDestination('/explore',{path:'/wallet',at:now-RETURN_AFTER_MS},now,true),null,'Long relaunches remain on Explore');
assert.equal(resumeDestination('/collection/custom-test',null,now),null,'New direct links remain usable');
assert.equal(resumeDestination('/signin',{path:'/wallet',at:0},now),null,'Authentication is not interrupted');
assert.equal(resumeDestination('/marketplace/custom-test',{path:'/wallet',at:0},now),'/explore');
assert.equal(resumeDestination('/explore',{path:'https://example.invalid',at:now},now,true),null,'Only internal app destinations are restored');
const auth=await readFile(new URL('../components/auth-pages.tsx',import.meta.url),'utf8');assert.match(auth,/const next = "\/explore"/);assert.doesNotMatch(auth,/setNext/);
console.log('App-entry checks passed: Explore after sign-in/long absence, short wallet handoffs and safe internal resume.');

// The splash must release even if the client bundle never hydrates.
const bootSource=await readFile(new URL('../lib/pwa-splash-boot.ts',import.meta.url),'utf8');
const bootCode=ts.transpileModule(bootSource,{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
const {SPLASH_BOOT}=await import('data:text/javascript;base64,'+Buffer.from(bootCode).toString('base64'));
const {runInNewContext}=await import('node:vm');
const attrs=new Map(),timers=[];
runInNewContext(SPLASH_BOOT,{matchMedia:()=>({matches:true}),navigator:{standalone:true},localStorage:{'sb-project-auth-token':'present'},sessionStorage:{getItem:()=>null,setItem:()=>{}},document:{documentElement:{setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)}},setTimeout:(fn,ms)=>timers.push({fn,ms})});
assert.equal(attrs.get('data-splash'),'in');assert.equal(timers[0].ms,6000);timers[0].fn();assert.equal(attrs.has('data-splash'),false);
assert.doesNotThrow(()=>runInNewContext(SPLASH_BOOT,{matchMedia:()=>({matches:true}),navigator:{},get localStorage(){throw Error('Storage blocked')}}));
console.log('Splash watchdog passed: exits without hydration and tolerates blocked storage.');

// iOS can deny cache storage. Static scripts must still load from the network.
const handlers={},waits=[];let requests=0,response;
runInNewContext(await readFile(new URL('../public/sw.js',import.meta.url),'utf8'),{
 self:{location:{origin:'https://ryvo.invalid'},addEventListener:(name,fn)=>handlers[name]=fn,skipWaiting:()=>Promise.resolve(),clients:{claim:()=>Promise.resolve()}},
 caches:{open:()=>Promise.reject(Error('Storage unavailable')),keys:()=>Promise.reject(Error('Storage unavailable'))},URL,
 fetch:async()=>{requests++;return new Response('script-loaded',{headers:{'content-type':'application/javascript'}})}
});
handlers.install({waitUntil:p=>waits.push(p)});handlers.activate({waitUntil:p=>waits.push(p)});
await Promise.all(waits);
handlers.fetch({request:{method:'GET',url:'https://ryvo.invalid/_next/static/chunks/app.js',mode:'cors'},respondWith:p=>response=p});
assert.equal(await (await response).text(),'script-loaded');assert.equal(requests,1);
console.log('Service-worker fallback passed: denied cache storage cannot block scripts or activation.');
