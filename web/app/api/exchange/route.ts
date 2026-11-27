import {Keypair,PublicKey} from '@solana/web3.js';
import {requestUser,serviceClient} from '@/lib/server/solana';
import {connection,KnownError,sendExact,treasury} from '@/lib/server/usdc';
import {assetInstructions,buildAssetTransfer,findAssetTransfer} from '@/lib/server/asset-transfer';
const headers={'Cache-Control':'no-store'};
type Deposit={id:string;user_id:string;asset:string;units:number;wallet:string;reference:string;status:string};
async function rpc<T>(fn:string,args:Record<string,unknown>){const {data,error}=await serviceClient().rpc(fn,args);if(error)throw new KnownError(error.code==='23505'?'This transfer has already been recorded.':error.message);return data as T;}
export async function POST(req:Request){try{
 if(req.headers.get('origin')&&req.headers.get('origin')!==new URL(req.url).origin)throw new KnownError('Invalid origin.');
 const raw=await req.text();if(raw.length>20000)throw new KnownError('Request too large.');const body=JSON.parse(raw);
 const {user}=await requestUser(req);let dep:Deposit;
 if(body.action==='prepare'){
  const payer=new PublicKey(body.wallet);
  dep=await rpc<Deposit>('ryvo_exchange_deposit_open',{actor:user.id,order_id:body.orderId??null,coin:body.asset,amount:body.units??null,payer:payer.toBase58(),ref:Keypair.generate().publicKey.toBase58()});
  if(dep.status==='confirmed')return Response.json({deposit:dep},{headers});
  return Response.json({deposit:dep,...await buildAssetTransfer(dep.asset,payer,treasury,BigInt(dep.units),new PublicKey(dep.reference))},{headers});
 }
 const db=serviceClient();let query=db.from('ryvo_exchange_deposits').select('*').eq('user_id',user.id);
 query=body.action==='check-order'?query.eq('order_id',body.orderId):query.eq('id',body.depositId);
 const {data}=await query.order('created_at',{ascending:true}).limit(1).maybeSingle();if(!data)throw new KnownError('Deposit not found.');dep=data as Deposit;
 if(dep.status==='confirmed')return Response.json({status:'confirmed'},{headers});
 if(body.action==='submit'){
  const sent=await sendExact(String(body.transaction??''),Number(body.lastValidBlockHeight),payer=>assetInstructions(dep.asset,payer,treasury,BigInt(dep.units),new PublicKey(dep.reference)),new PublicKey(dep.wallet));
  return Response.json(await rpc('ryvo_exchange_deposit_confirm',{deposit:dep.id,sig:sent.signature,payer:sent.payer}),{headers});
 }
 if(!['check','check-order'].includes(body.action))throw new KnownError('Invalid request.');
 for(const item of await connection.getSignaturesForAddress(new PublicKey(dep.reference),{limit:10},'confirmed')){
  if(item.err)continue;const payer=await findAssetTransfer(dep.asset,item.signature,treasury,BigInt(dep.units),{reference:dep.reference,from:new PublicKey(dep.wallet)});
  if(payer)return Response.json(await rpc('ryvo_exchange_deposit_confirm',{deposit:dep.id,sig:item.signature,payer}),{headers});
 }
 return Response.json({status:'pending'},{headers});
 }catch(e){const known=e instanceof KnownError||e instanceof Error&&/Sign in|not configured/.test(e.message);return Response.json({error:known?(e as Error).message:'Unable to verify the transfer. If it left your wallet, use Check deposit on the order.'},{status:known?400:502,headers});}}
