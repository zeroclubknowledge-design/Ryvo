"use client";
import Image from 'next/image';
import Link from 'next/link';
import {Menu} from '@base-ui/react/menu';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Icon} from '@/components/collection-art';
import {BackLink} from '@/components/back-button';
import {PlayerBanner} from '@/components/player-profile';
import {ownedAvatarPath,PROFILE_PHOTO_BUCKET} from '@/lib/profile-media';
import {supabase} from '@/lib/supabase';
import {social,type SocialPlayer,type SocialInbox} from '@/lib/social';

function CommunityAvatar({player}:{player:SocialPlayer}){
 const [failed,setFailed]=useState(false);
 const src=ownedAvatarPath(player.id,player.avatar_path)?supabase().storage.from(PROFILE_PHOTO_BUCKET).getPublicUrl(player.avatar_path).data.publicUrl:null;
 return <span className="community-avatar">{src&&!failed?<Image unoptimized width={72} height={72} src={src} alt="" onError={()=>setFailed(true)}/>:player.name.slice(0,2).toUpperCase()}</span>;
}
function FollowControl({player,busy,onToggle}:{player:SocialPlayer;busy:boolean;onToggle:()=>void}){
 if(!player.following)return <button type="button" className="community-follow-button" disabled={busy} onClick={onToggle} aria-label={`Follow ${player.name}`}><Icon name="referrals" size={16}/>{busy?'Following…':'Follow'}</button>;
 return <Menu.Root><Menu.Trigger className="community-follow-button is-following" disabled={busy} aria-label={`Following ${player.name}, manage following`}><Icon name="check" size={16}/><span>{busy?'Updating…':'Following'}</span><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></Menu.Trigger><Menu.Portal><Menu.Positioner className="ryvo-select-positioner" align="end" sideOffset={10}><Menu.Popup className="community-follow-menu"><div className="community-follow-menu-note"><Icon name="bell" size={18}/><span>Competition updates are on</span></div><Menu.Item className="community-unfollow-item" onClick={onToggle}>Unfollow {player.name}</Menu.Item></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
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
 async function toggle(p:SocialPlayer){setBusy(p.id);setError('');try{const updated=await social<SocialPlayer>(p.following?'unfollow':'follow',{id:p.id});setPlayers(rows=>rows?.map(row=>row.id===p.id?updated:row).filter(row=>playerId||scope!=='following'||row.following)??null);setFeedback(updated.following?`Following ${p.name}. Competition updates are on.`:`You unfollowed ${p.name}.`)}catch(e){setError(e instanceof Error?e.message:'Unable to update following.')}finally{setBusy('')}}
 if(!userId)return <section className="community-empty"><h1>Find your people.</h1><p>Sign in to follow players and catch their next challenge.</p><Link className="primary" href={`/signin?next=${encodeURIComponent(playerId?`/players/${playerId}`:'/players')}`}>Sign in<Icon name="arrow"/></Link></section>;
 return <div className="community-page">
  <div className="community-follow-feedback" role="status" aria-live="polite">{feedback&&<><Icon name="check" size={18}/><span>{feedback}</span><button aria-label="Dismiss follow update" onClick={()=>setFeedback('')}><Icon name="close" size={16}/></button></>}</div>
  <BackLink href={playerId?'/players':'/profile'} ariaLabel={playerId?'Back to players':'Back to profile'}/>
  {!playerId&&<><div className="page-heading"><div><h1>Players.</h1><p className="subheading">Find your people. Follow their next move.</p></div></div><div className="community-controls"><div className="px-tabs" role="group" aria-label="Player list">{[['all','Discover'],['following','Following'],['followers','Followers']].map(([id,label])=><button key={id} aria-pressed={scope===id} className={scope===id?'is-on':''} onClick={()=>setScope(id)}>{label}</button>)}</div>{/* A round search button; tapped, the box grows from right to left over the tabs. */}<div className={`community-search${searching?' is-open':''}`}><button type="button" className="community-search-toggle" aria-label={searching?'Search players':'Open search'} aria-expanded={searching} onClick={()=>searching?searchInput.current?.focus():openSearch()}><Icon name="search" size={19}/></button><input ref={searchInput} aria-label="Search players" placeholder="Search name or username" value={query} tabIndex={searching?0:-1} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')closeSearch()}} onBlur={()=>{if(!query)setSearching(false)}}/>{searching&&<button type="button" className="community-search-close" aria-label="Close search" onMouseDown={e=>e.preventDefault()} onClick={closeSearch}><Icon name="close" size={16}/></button>}</div></div></>}
  {error?<div className="community-error" role="alert"><p>{error}</p><button className="secondary" onClick={()=>setRevision(v=>v+1)}>Try again</button></div>:!players?<p className="subheading" role="status">Finding players…</p>:!players.length?<section className="community-empty"><Icon name="referrals" size={30}/><h2>{playerId?'Player unavailable.':scope==='following'?'Who’s your next follow?':'No players found.'}</h2><p>{scope==='following'?'Discover a player and follow them to get competition updates.':'Try a different name or check back soon.'}</p></section>:playerId?<>
   <section className="player-cover"><PlayerBanner userId={players[0].id} path={players[0].banner_path}/></section>
   <section className="player-identity community-identity"><div className="community-identity-top"><CommunityAvatar player={players[0]}/>{players[0].id===userId?<Link className="secondary" href="/profile">My profile</Link>:<FollowControl player={players[0]} busy={!!busy} onToggle={()=>void toggle(players[0])}/>}</div><h1>{players[0].name}</h1><p className="player-handle">@{players[0].username}</p><p className="player-bio">{players[0].bio||'Playing for the complete picture.'}</p><div className="community-counts"><span><b>{players[0].followers}</b> Followers</span><span><b>{players[0].following_count}</b> Following</span></div><p className="community-follow-note">{players[0].following?'You’ll be notified when this player joins or launches a competition.':'Follow this player to hear when they join or launch a competition.'}</p></section>
  </>:<div className="community-grid">{players.map(p=><article className="community-player" key={p.id}><Link className="community-player-link" href={`/players/${p.id}`}><CommunityAvatar player={p}/><div><h2>{p.name}</h2><span>@{p.username}</span><small>{p.followers} {p.followers===1?'follower':'followers'}</small></div></Link>{p.id===userId?<Link href="/profile" className="secondary">My profile</Link>:<FollowControl player={p} busy={!!busy} onToggle={()=>void toggle(p)}/>}</article>)}</div>}
 </div>;
}

function useInbox(userId:string|null){
 const [state,setState]=useState<{owner:string;data:SocialInbox}|null>(null),[error,setError]=useState('');
 const refresh=useCallback(async()=>{if(!userId)return;const data=await social<SocialInbox>('inbox');setState({owner:userId,data});setError('')},[userId]);
 useEffect(()=>{if(!userId)return;let active=true;const load=()=>{void social<SocialInbox>('inbox').then(data=>{if(active){setState({owner:userId,data});setError('')}}).catch(e=>{if(active)setError(e.message)})};load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},15000);window.addEventListener('ryvo-inbox-change',load);return()=>{active=false;clearInterval(timer);window.removeEventListener('ryvo-inbox-change',load)}},[userId]);
 return {data:state?.owner===userId?state.data:null,error,refresh};
}
export function PlayerNotificationBell({userId}:{userId:string|null}){
 const {data}=useInbox(userId);const count=data?.unread??0;
 return <Link href="/notifications" className="icon-button notification" aria-label={count?`Open notifications, ${count} unread`:'Open notifications'}><Icon name="bell"/>{count>0&&<span className="community-notification-count">{count>99?'99+':count}</span>}</Link>;
}
export function FollowingUpdates({userId}:{userId:string|null}){
 const {data,error,refresh}=useInbox(userId);const [busy,setBusy]=useState(false),[problem,setProblem]=useState('');
 async function markRead(id?:string){setBusy(true);try{await social('read',id?{id}:{});window.dispatchEvent(new Event('ryvo-inbox-change'));setProblem('')}catch(e){setProblem(e instanceof Error?e.message:'Unable to mark updates read.')}finally{setBusy(false)}}
 return <section className="community-updates"><div className="community-updates-heading"><h2>Players you follow</h2><Link className="secondary" href="/players">Find players<Icon name="arrow" size={15}/></Link></div>{!userId?<p className="subheading">Sign in to see updates from players you follow.</p>:error||problem?<div role="alert"><p>{error||problem}</p><button className="secondary" onClick={()=>void refresh().catch(()=>{})}>Try again</button></div>:!data?<p role="status" className="subheading">Loading player updates…</p>:<>{data.unread>0&&<button className="community-mark-read" disabled={busy} onClick={()=>void markRead()}>Mark all as read · {data.unread}</button>}{data.items.length?data.items.map(n=><article className={`community-update ${n.read_at?'':'is-unread'}`} key={n.id}><span className="community-update-icon"><Icon name={n.kind==='launched'?'spark':'boards'} size={21}/></span><div><p><Link href={`/players/${n.actor_id}`}>{n.actor_name}</Link> {n.kind==='launched'?'launched':'joined'} <Link href={`/collection/${n.competition_id}`}>{n.competition_title}</Link>.</p><time dateTime={n.created_at}>{new Date(n.created_at).toLocaleString('en-NG',{dateStyle:'medium',timeStyle:'short'})}</time>{!n.read_at&&<button disabled={busy} className="community-mark-read" onClick={()=>void markRead(n.id)}>Mark as read</button>}</div></article>):<div className="community-empty"><Icon name="bell" size={28}/><h3>Their next move starts here.</h3><p>Follow players to get notified when they join or launch a competition.</p></div>}</>}</section>;
}
