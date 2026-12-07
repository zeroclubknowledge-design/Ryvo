"use client";
import {useEffect,useState,type ReactNode} from "react";
import {PlayerBanner} from "@/components/player-profile";
import {PlayerProfileProgress} from "@/components/player-profile-progress";
import {Icon} from "@/components/collection-art";
import {supabase} from "@/lib/supabase";
import {levelFor,levelProgress} from "@/lib/levels";
import type {SocialPlayer} from "@/lib/social";

type PlayerStats={boards:number;completed:number;tokens:number};
export function PublicPlayerProfile({player,avatar,action}:{player:SocialPlayer;avatar:ReactNode;action:ReactNode}) {
  const [stats,setStats]=useState<PlayerStats|null>(null);
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let active=true;
    void supabase().rpc("ryvo_player_stats",{target_id:player.id}).then(({data,error})=>{
      if(!active)return;
      if(error){setError(error.code==="PGRST202"?"Player stats need the latest Ryvo database update.":"Player stats couldn’t be loaded. Please try again.");return;}
      setStats(data as PlayerStats);setError("");
    });
    return()=>{active=false};
  },[player.id,revision]);
  const level=stats?levelFor(stats.completed):null;
  return <div className="pp pp-public">
    <section className="pp-cover"><PlayerBanner userId={player.id} path={player.banner_path}/></section>
    <section className="pp-identity">
      <div className="pp-identity-row"><div className="pp-avatar">{avatar}</div>{action}</div>
      <h1 className="pp-name">{player.name}</h1>
      <div className="pp-handle-row"><span className="pp-handle">@{player.username}</span>{level&&<span className="pp-level"><Icon name="spark" size={13}/>Level {level.level} · {level.name}</span>}</div>
      <p className="pp-bio">{player.bio||"Playing for the complete picture."}</p>
      <div className="community-counts"><span><b>{player.followers.toLocaleString()}</b> {player.followers===1?"Follower":"Followers"}</span><span><b>{player.following_count.toLocaleString()}</b> Following</span></div>
    </section>
    {stats&&level?<PlayerProfileProgress boards={stats.boards} completed={stats.completed} tokens={stats.tokens} level={level} progress={levelProgress(stats.completed,level)} statsLabel={`${player.name}’s stats`}/>:error?<section className="pp-card" role="alert"><p>{error}</p><button className="secondary" onClick={()=>setRevision(n=>n+1)}>Try again</button></section>:<section className="pp-card" role="status"><p>Loading player progress…</p></section>}
  </div>;
}
