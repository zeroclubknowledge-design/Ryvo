import { supabase } from '@/lib/supabase';
export type SocialPlayer = { id:string; name:string; username:string; bio:string; avatar_path:string|null; banner_path?:string|null; following:boolean; followers:number; following_count:number };
export type SocialNotice = { id:string; actor_id:string; actor_name:string; competition_id:string; competition_title:string; kind:'joined'|'launched'; created_at:string; read_at:string|null };
export type SocialInbox = { unread:number; items:SocialNotice[] };
export async function social<T>(action:string,payload:Record<string,unknown>={}){
 const {data,error}=await supabase().rpc('ryvo_social',{action,payload});
 if(error)throw Error(error.code==='PGRST202'?'Player following needs the latest Ryvo database update.':error.code==='42501'?'Sign in to follow players and see their updates.':error.message);
 return data as T;
}
