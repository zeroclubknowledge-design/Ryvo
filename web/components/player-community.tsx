"use client";
import Image from 'next/image';
import Link from 'next/link';
import {Menu} from '@base-ui/react/menu';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Icon} from '@/components/collection-art';
import {BackLink} from '@/components/back-button';
import {PublicPlayerProfile} from "@/components/public-player-profile";
import {ownedAvatarPath,PROFILE_PHOTO_BUCKET} from '@/lib/profile-media';
import {supabase} from '@/lib/supabase';
import {social,type SocialPlayer,type SocialInbox} from '@/lib/social';
import {useNotices,notices,NOTICES_CHANGED} from '@/lib/notices';
import {PlayerFace,ProBadge,useHasRyvy} from '@/components/player-face';

function CommunityAvatar({player}:{player:SocialPlayer}){
 const [failed,setFailed]=useState(false);
 const src=ownedAvatarPath(player.id,player.avatar_path)?supabase().storage.from(PROFILE_PHOTO_BUCKET).getPublicUrl(player.avatar_path).data.publicUrl:null;
 const ryvy=useHasRyvy(player.id);
 return <span className={`community-avatar ${ryvy?"has-ryvy":""}`}><PlayerFace id={player.id} size={72}>{src&&!failed?<Image unoptimized width={72} height={72} src={src} alt="" onError={()=>setFailed(true)}/>:player.name.slice(0,2).toUpperCase()}</PlayerFace></span>;
}
function FollowControl({player,busy,onToggle}:{player:SocialPlayer;busy:boolean;onToggle:()=>void}){
 if(!player.following)return <button type="button" className="community-follow-button" disabled={busy} onClick={onToggle} aria-label={`Follow ${player.name}`}><Icon name="referrals" size={16}/>{busy?'Following…':'Follow'}</button>;
 return <Menu.Root><Menu.Trigger className="community-follow-button is-following" disabled={busy} aria-label={`Following ${player.name}, manage following`}><Icon name="check" size={16}/><span>{busy?'Updating…':'Following'}</span><Icon name="chevronDown" size={14}/></Menu.Trigger><Menu.Portal><Menu.Positioner className="ryvo-select-positioner" align="end" sideOffset={10}><Menu.Popup className="community-follow-menu"><div className="community-follow-menu-note"><Icon name="bell" size={18}/><span>Competition updates are on</span></div><Menu.Item className="community-unfollow-item" onClick={onToggle}>Unfollow {player.name}</Menu.Item></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}
export function PlayerCommunity({userId,playerId}:{userId:string|null;playerId?:string}){
 const [players,setPlayers]=useState<SocialPlayer[]|null>(null),[query,setQuery]=useState(''),[scope,setScope]=useState('all'),[error,setError]=useState(''),[busy,setBusy]=useState(''),[revision,setRevision]=useState(0),[feedback,setFeedback]=useState(''),[searching,setSearching]=useState(false);
 const searchInput=useRef<HTMLInputElement>(null);
 const openSearch=()=>{setSearching(true);requestAnimationFrame(()=>searchInput.current?.focus())};
 const closeSearch=()=>{setQuery('');setSearching(false)};
 useEffect(()=>{if(!userId)return;let active=true;const timer=setTimeout(()=>{
  const request=playerId?social<SocialPlayer>('profile',{id:playerId}).then(p=>p?[p]:[]):social<SocialPlayer[]>('players',{query,scope});
  void request.then(rows=>{if(active){setPlayers(rows);setError('')}}).catch(e=>{if(active)setError(e.message)});
 },query?250:0);return()=>{active=false;clearTimeout(timer)}},[userId,playerId,query,scope,revision]);
 async function toggle(p:SocialPlayer){setBusy(p.id);setError('');try{const updated=await social<SocialPlayer>(p.following?'unfollow':'follow',{id:p.id});setPlayers(rows=>rows?.map(row=>row.id===p.id?updated:row).filter(row=>playerId||scope!=='following'||row.following)??null);setFeedback(updated.following?`Following ${p.name}.`:`You unfollowed ${p.name}.`)}catch(e){setError(e instanceof Error?e.message:'Unable to update following.')}finally{setBusy('')}}
 if(!userId)return <section className="community-empty"><h1>Find your people.</h1><p>Sign in to follow players and catch their next challenge.</p><Link className="primary" href={`/signin?next=${encodeURIComponent(playerId?`/players/${playerId}`:'/players')}`}>Sign in<Icon name="arrow"/></Link></section>;
 return <div className="community-page">
  <div className="community-follow-feedback" role="status" aria-live="polite">{feedback&&<><Icon name="check" size={18}/><span>{feedback}</span><button aria-label="Dismiss follow update" onClick={()=>setFeedback('')}><Icon name="close" size={16}/></button></>}</div>
  <BackLink href={playerId?'/players':'/profile'} ariaLabel={playerId?'Back to players':'Back to profile'}/>
  {!playerId&&<><div className="page-heading"><div><h1>Players.</h1><p className="subheading">Find your people. Follow their next move.</p></div></div><div className="community-controls"><div className="px-tabs" role="group" aria-label="Player list">{[['all','Discover'],['following','Following'],['followers','Followers']].map(([id,label])=><button key={id} aria-pressed={scope===id} className={scope===id?'is-on':''} onClick={()=>setScope(id)}>{label}</button>)}</div>{/* A round search button; tapped, the box grows from right to left over the tabs. */}<div className={`community-search${searching?' is-open':''}`}><button type="button" className="community-search-toggle" aria-label={searching?'Search players':'Open search'} aria-expanded={searching} onClick={()=>searching?searchInput.current?.focus():openSearch()}><Icon name="search" size={19}/></button><input ref={searchInput} aria-label="Search players" placeholder="Search name or username" value={query} tabIndex={searching?0:-1} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')closeSearch()}} onBlur={()=>{if(!query)setSearching(false)}}/>{searching&&<button type="button" className="community-search-close" aria-label="Close search" onMouseDown={e=>e.preventDefault()} onClick={closeSearch}><Icon name="close" size={16}/></button>}</div></div></>}
  {error?<div className="community-error" role="alert"><p>{error}</p><button className="secondary" onClick={()=>setRevision(v=>v+1)}>Try again</button></div>:!players?<p className="subheading" role="status">Finding players…</p>:!players.length?<section className="community-empty"><Icon name="referrals" size={30}/><h2>{playerId?'Player unavailable.':scope==='following'?'Who’s your next follow?':'No players found.'}</h2><p>{scope==='following'?'Discover a player and follow them to get competition updates.':'Try a different name or check back soon.'}</p></section>:playerId?<PublicPlayerProfile key={players[0].id} player={players[0]} avatar={<CommunityAvatar player={players[0]}/>} action={players[0].id===userId?<Link className="pp-edit" href="/profile">My profile</Link>:<FollowControl player={players[0]} busy={!!busy} onToggle={()=>void toggle(players[0])}/>}/>:<div className="community-grid">{players.map(p=><article className="community-player" key={p.id}><Link className="community-player-link" href={`/players/${p.id}`}><CommunityAvatar player={p}/><div><h2>{p.name}<ProBadge id={p.id}/></h2><span>@{p.username}</span><small>{p.followers} {p.followers===1?'follower':'followers'}</small></div></Link>{p.id===userId?<Link href="/profile" className="secondary">My profile</Link>:<FollowControl player={p} busy={!!busy} onToggle={()=>void toggle(p)}/>}</article>)}</div>}
 </div>;
}

function useInbox(userId:string|null){
 const [state,setState]=useState<{owner:string;data:SocialInbox}|null>(null),[error,setError]=useState('');
 const refresh=useCallback(async()=>{if(!userId)return;const data=await social<SocialInbox>('inbox');setState({owner:userId,data});setError('')},[userId]);
 useEffect(()=>{if(!userId)return;let active=true;const load=()=>{void social<SocialInbox>('inbox').then(data=>{if(active){setState({owner:userId,data});setError('')}}).catch(e=>{if(active)setError(e.message)})};load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},15000);window.addEventListener('ryvo-inbox-change',load);return()=>{active=false;clearInterval(timer);window.removeEventListener('ryvo-inbox-change',load)}},[userId]);
 return {data:state?.owner===userId?state.data:null,error,refresh};
}
export function PlayerNotificationBell({userId}:{userId:string|null}){
 const {data}=useInbox(userId);const game=useNotices(userId).data;const count=(data?.unread??0)+(game?.unread??0);
 return <Link href="/notifications" className="icon-button notification" aria-label={count?`Open notifications, ${count} unread`:'Open notifications'}><Icon name="bell"/>{count>0&&<span className="community-notification-dot" aria-hidden="true">{count>9?'9+':count}</span>}</Link>;
}
export function FollowingUpdates({userId}:{userId:string|null}){
 const {data,error,refresh}=useInbox(userId);const [busy,setBusy]=useState(false),[problem,setProblem]=useState('');
 async function markRead(id?:string){setBusy(true);try{await social('read',id?{id}:{});window.dispatchEvent(new Event('ryvo-inbox-change'));setProblem('')}catch(e){setProblem(e instanceof Error?e.message:'Unable to mark updates read.')}finally{setBusy(false)}}
 if(!userId || (data && !data.items.length && !error && !problem)) return null;
 return <section className="community-updates"><div className="community-updates-heading"><h2>Players you follow</h2><Link className="secondary" href="/players">Find players<Icon name="arrow" size={15}/></Link></div>{!userId?<p className="subheading">Sign in to see updates from players you follow.</p>:error||problem?<div role="alert"><p>{error||problem}</p><button className="secondary" onClick={()=>void refresh().catch(()=>{})}>Try again</button></div>:!data?<p role="status" className="subheading">Loading player updates…</p>:<>{data.unread>0&&<button className="community-mark-read" disabled={busy} onClick={()=>void markRead()}>Mark all as read · {data.unread}</button>}{data.items.length?data.items.map(n=><article className={`community-update ${n.read_at?'':'is-unread'}`} key={n.id}><span className="community-update-icon"><Icon name={n.kind==='launched'?'spark':'boards'} size={21}/></span><div><p><Link href={`/players/${n.actor_id}`}>{n.actor_name}</Link> {n.kind==='launched'?'launched':'joined'} <Link href={`/collection/${n.competition_id}`}>{n.competition_title}</Link>.</p><time dateTime={n.created_at}>{new Date(n.created_at).toLocaleString('en-NG',{dateStyle:'medium',timeStyle:'short'})}</time>{!n.read_at&&<button disabled={busy} className="community-mark-read" onClick={()=>void markRead(n.id)}>Mark as read</button>}</div></article>):null}</>}</section>;
}

const NOTICE_ICON={round:'boards',prize:'spark',wallet:'wallet',p2p:'marketplace',admin:'bell'} as const;
/** Game, wallet, P2P and admin notifications. Opening the page marks them read; this visit still highlights what was new. */
export function GameNoticesFeed({userId}:{userId:string|null}){
 const {data,error}=useNotices(userId);const [fresh,setFresh]=useState<Set<string>|null>(null);const marked=useRef(false);
 // Remember what was new on arrival (adjusting state while rendering), then mark it read once.
 if(data&&!fresh)setFresh(new Set(data.items.filter(n=>!n.readAt).map(n=>n.id)));
 useEffect(()=>{if(!fresh?.size||marked.current)return;marked.current=true;void notices('read').then(()=>window.dispatchEvent(new Event(NOTICES_CHANGED))).catch(()=>{})},[fresh]);
 if(!userId||(data&&!data.items.length&&!error))return null;
 return <section className="community-updates" aria-labelledby="game-notices-title"><div className="community-updates-heading"><h2 id="game-notices-title">Game &amp; wallet</h2></div>
  {error?<p role="alert" className="community-error">{error}</p>:!data?<p role="status" className="subheading">Loading notifications…</p>:data.items.map(n=>{const isNew=fresh?.has(n.id)??!n.readAt;const body=<><b className="game-notice-title">{n.title}</b>{n.body&&<span className="game-notice-body">{n.body}</span>}</>;
   return <article className={`community-update game-notice ${isNew?'is-unread':''}`} key={n.id}><span className="community-update-icon"><Icon name={NOTICE_ICON[n.kind]??'bell'} size={21}/></span><div><p>{n.href?<Link className="game-notice-link" href={n.href}>{body}</Link>:body}</p><time dateTime={n.createdAt}>{isNew&&<em className="game-notice-new">New · </em>}{new Date(n.createdAt).toLocaleString('en-NG',{dateStyle:'medium',timeStyle:'short'})}</time></div></article>})}
 </section>;
}
