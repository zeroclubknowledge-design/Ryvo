import {supabase} from '@/lib/supabase';
import {waitFor,walletSubmit,type PayWallet} from '@/lib/wallet-send';
import type {TransferStage} from '@/lib/merchant-market';
export type ExchangeAsset='USDC'|'SOL'|'RYVO';
export type ExchangeSide='buy'|'sell';
export type ExchangeQuote={id:string;merchant_id:string;name:string;asset:ExchangeAsset;side:ExchangeSide;currency:string;price_minor:number;min_units:number;max_units:number;available_units:number;terms:string;completed:number;completion_rate?:number|null;avg_minutes?:number|null;enabled?:boolean};
export type ExchangeOrder={id:string;user_id:string;merchant_id:string;merchant:string;asset:ExchangeAsset;side:ExchangeSide;units:number;currency:string;fiat_minor:number;price_minor:number;source:string;wallet:string|null;merchant_wallet:string;bank_name:string;account_name:string;account_number:string;terms:string;status:string;created_at:string;note:string|null;expires_at?:string|null;receipts?:string[]};
export const assetScale=(asset:ExchangeAsset)=>asset==='SOL'?1e9:asset==='USDC'?1e6:1;
export const assetLabel=(asset:ExchangeAsset)=>asset==='RYVO'?'RYVO Credit':asset;
export const assetAmount=(units:number,asset:ExchangeAsset)=>`${(Number(units)/assetScale(asset)).toLocaleString('en-US',{maximumFractionDigits:asset==='SOL'?9:asset==='USDC'?6:0})} ${asset==='RYVO'?'r/':asset}`;
export function parseAssetAmount(value:string,asset:ExchangeAsset){const decimals=asset==='SOL'?9:asset==='USDC'?6:0;if(!new RegExp(`^\\d{1,12}${decimals?`(?:\\.\\d{1,${decimals}})?`:''}$`).test(value))return null;const [whole,fraction='']=value.split('.');const units=Number(whole)*assetScale(asset)+Number(fraction.padEnd(decimals,'0'));return Number.isSafeInteger(units)&&units>0&&units<=1e12?units:null;}
export const EXCHANGE_OPEN=['awaiting_payment','paid','awaiting_deposit','funded','accepted','fiat_sent','releasing','disputed'];
export const exchangeStatus=(status:string)=>({awaiting_payment:'Awaiting bank transfer',paid:'Merchant checking payment',awaiting_deposit:'Deposit needed',accepted:'Merchant arranging payout',fiat_sent:'Check your bank',releasing:'Wallet payout queued',funded:'Waiting for the merchant',completed:'Completed',cancelled:'Cancelled',refunded:'Refunded',disputed:'Under review'}[status]??status);
export async function exchange<T>(action:string,payload:Record<string,unknown>={}){const {data,error}=await supabase().rpc('ryvo_exchange',{action,payload});if(error)throw Error(error.code==='PGRST202'?'The new P2P markets need the latest Ryvo database update.':error.message);return data as T;}
async function api<T>(body:Record<string,unknown>){const {data}=await supabase().auth.getSession();if(!data.session)throw Error('Sign in to continue.');const response=await fetch('/api/exchange',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${data.session.access_token}`},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw Error(result.error||'Unable to verify the transfer.');return result as T;}
export async function depositExchange(input:{asset:'USDC'|'SOL';units?:number;orderId?:string},wallet:PayWallet,onStage:(s:TransferStage)=>void){
 onStage('preparing');const prepared=await api<{deposit:{id:string;status:string};transaction?:string;lastValidBlockHeight?:number}>({action:'prepare',...input,wallet:wallet.publicKey.toBase58()});if(prepared.deposit.status==='confirmed')return;
 onStage('signing');const result=await walletSubmit(prepared.transaction!,wallet);onStage('confirming');
 const check=()=>api<{status:string}>({action:'check',depositId:prepared.deposit.id});
 if('sent' in result){if(await waitFor(check,r=>r.status==='confirmed'))return;throw Error('Your deposit is still confirming on Solana. Tap Check deposit in a minute.');}
 try{await api({action:'submit',depositId:prepared.deposit.id,transaction:result.signed,lastValidBlockHeight:prepared.lastValidBlockHeight})}catch(error){const checked=await check().catch(()=>null);if(checked?.status!=='confirmed')throw error;}
}
export const checkExchangeDeposit=(orderId:string)=>api<{status:string}>({action:'check-order',orderId});
