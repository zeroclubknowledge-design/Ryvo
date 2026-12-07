"use client";
import {supabase} from '@/lib/supabase';

type Bid={id:string;piece:number;price:number;mine:boolean;buyer:string;expiresAt:string};
export type Book={live:boolean;credits:number;held:number;prices:{piece:number;marketPrice:number;bestAsk:number;asks:number}[];bids:Bid[];listings:{piece:number;price:number}[];spare:{piece:number;count:number}[];trades:{piece:number;price:number;at:string}[]};
export async function exchange<T>(action:string,payload:Record<string,unknown>){const {data,error}=await supabase().rpc('ryvo_piece_exchange',{action,payload});if(error)throw Error(error.code==='PGRST202'?'The marketplace needs database update 202612050029_piece_exchange.sql.':error.message);return data as T;}
