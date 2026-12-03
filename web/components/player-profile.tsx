"use client";
import Image from "next/image";
import Link from "next/link";
import { Menu } from "@base-ui/react/menu";
import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { Icon } from "@/components/collection-art";
import { profileBannerAt, profileBanners, ownedAvatarPath, ownedBannerPath, PROFILE_PHOTO_BUCKET } from "@/lib/profile-media";
import { useProfilePhoto } from "@/lib/use-profile-photo";
import type { PlayerLevel } from "@/lib/levels";

export function PlayerAvatar({user,className=""}:{user:User|null;className?:string}){
 const path=user?.user_metadata.avatar_path;
 const src=user&&ownedAvatarPath(user.id,path)?supabase().storage.from(PROFILE_PHOTO_BUCKET).getPublicUrl(path).data.publicUrl:null;
 const [failed,setFailed]=useState<string|null>(null);
 const initials=(user?.user_metadata.name??"Player").split(/\s+/).filter(Boolean).map((s:string)=>s[0]).slice(0,2).join("");
 return <span className={`player-avatar ${className}`}>{src&&failed!==src?<Image unoptimized src={src} width={112} height={112} alt="" onError={()=>setFailed(src)}/>:user?initials:<Icon name="profile" size={26}/>}</span>;
}
export function SharedPlayerBanner(){
 const [banner,setBanner]=useState(profileBanners[0]);
 useEffect(()=>{const update=()=>setBanner(profileBannerAt(Date.now()));const start=setTimeout(update,0),timer=setInterval(update,60000);return()=>{clearTimeout(start);clearInterval(timer)}},[]);
 return <div className="player-cover-art"><Image src={banner.src} alt={banner.alt} fill priority sizes="(max-width: 700px) 100vw, 1000px"/><div className="player-cover-scrim"/></div>;
}
/** The player's own banner when they've uploaded one, otherwise Ryvo's shared cover. */
export function PlayerBanner({ userId, path }: { userId: string | null; path: unknown }) {
  const own = userId && ownedBannerPath(userId, path) ? supabase().storage.from(PROFILE_PHOTO_BUCKET).getPublicUrl(path as string).data.publicUrl : null;
  const [failed, setFailed] = useState<string | null>(null);
  if (own && failed !== own) {
    return <div className="player-cover-art"><Image unoptimized src={own} alt="" fill priority sizes="(max-width: 700px) 100vw, 1000px" onError={() => setFailed(own)} /><div className="player-cover-scrim" /></div>;
  }
  return <SharedPlayerBanner />;
}

const CameraGlyph = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z" /><circle cx="12" cy="13" r="4" /></svg>
);

export function PlayerProfile({user,loading,boards,completed,level,progress,tokens,onUser,onLogout}:{user:User|null;loading:boolean;boards:number;completed:number;level:PlayerLevel;progress:number;tokens:number;onUser:(user:User)=>void;onLogout:()=>Promise<void>}){
  const photo = useProfilePhoto(user, onUser);
  const banner = useProfilePhoto(user, onUser, "banner");
  const photoInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const percent = Math.min(100, Math.round(progress * 100));
  const remaining = level.nextBoards === null ? 0 : Math.max(0, level.nextBoards - completed);
  const levelNote = level.nextBoards === null ? `Top level · ${completed} boards completed` : `${remaining} more board${remaining === 1 ? "" : "s"} to level ${level.level + 1}`;
  const busy = photo.uploading || banner.uploading;
  const message = photo.uploading ? "Uploading your photo…" : banner.uploading ? "Uploading your banner…" : photo.notice || banner.notice;
  const failure = photo.error || banner.error;
  const pick = (input: React.RefObject<HTMLInputElement | null>) => input.current?.click();
  const chosen = (upload: (f: File) => Promise<void>) => (e: React.ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); };

  return (
    <div className="pp" aria-busy={loading}>
      <section className="pp-cover">
        <PlayerBanner userId={user?.id ?? null} path={user?.user_metadata.banner_path} />
        <div className="pp-cover-top">
          {user && (
            <Menu.Root>
              <Menu.Trigger className="pp-round" aria-label="Profile options">•••</Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="ryvo-select-positioner" align="end" sideOffset={10}>
                  <Menu.Popup className="player-profile-menu">
                    <Menu.Item className="player-profile-menu-item" onClick={() => pick(bannerInput)}>Change banner</Menu.Item>
                    <Menu.Item className="player-profile-menu-item" onClick={() => pick(photoInput)}>Change photo</Menu.Item>
                    <Menu.Item className="player-profile-menu-item" render={<Link href="/profile/edit" />}>Edit profile</Menu.Item>
                    <Menu.Item className="player-profile-menu-item" render={<Link href="/tasks" />}>Earn RYVO Credit</Menu.Item>
                    <Menu.Item className="player-profile-menu-item is-danger" onClick={() => void onLogout()}>Log out</Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
        {user && (
          <button className="pp-banner-button" disabled={busy} onClick={() => pick(bannerInput)} aria-label={banner.uploading ? "Uploading banner" : "Change banner"}>
            <CameraGlyph /><span>{banner.uploading ? "Uploading…" : "Change banner"}</span>
          </button>
        )}
      </section>

      {user && (
        <>
          <input ref={bannerInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a banner" onChange={chosen(banner.upload)} />
          <input ref={photoInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a profile photo" onChange={chosen(photo.upload)} />
        </>
      )}

      <section className="pp-identity">
        <div className="pp-identity-row">
          <div className="pp-avatar">
            <PlayerAvatar user={user} />
            {user && <button className="pp-avatar-button" disabled={busy} onClick={() => pick(photoInput)} aria-label={photo.uploading ? "Uploading profile photo" : "Change profile photo"}><CameraGlyph /></button>}
          </div>
          {user && <Link className="pp-edit" href="/profile/edit">Edit profile</Link>}
        </div>

        {loading ? (
          <div className="player-identity-placeholder" role="status"><span /><span /><p>Loading your player profile…</p></div>
        ) : user ? (
          <>
            <h1 className="pp-name">{user.user_metadata.name || "Player"}</h1>
            <div className="pp-handle-row">
              <span className="pp-handle">@{user.user_metadata.username || "player"}</span>
              <span className="pp-level"><Icon name="spark" size={13} />Level {level.level} · {level.name}</span>
            </div>
            <p className="pp-bio">{user.user_metadata.bio || "Playing for the complete picture."}</p>
            <div aria-live="polite">{message && <p className="player-photo-message">{message}</p>}</div>
            {failure && <p className="error" role="alert">{failure}</p>}
          </>
        ) : (
          <div className="player-profile-signin"><h1>Your game starts with you.</h1><p>Sign in to build your player profile and add your photo and banner.</p><Link href="/signin?next=/profile" className="primary">Sign in</Link></div>
        )}
      </section>

      {user && !loading && (
        <>
          <section className="pp-stats" aria-label="Your stats">
            <div><b>{boards.toLocaleString()}</b><span>Boards</span></div>
            <div><b>{completed.toLocaleString()}</b><span>Completed</span></div>
            <div><b>{tokens.toLocaleString()}</b><span>RYVO tokens</span></div>
          </section>

          <section className="pp-card pp-level-card" aria-labelledby="pp-level-title">
            <div className="pp-card-head"><h2 id="pp-level-title">Level {level.level} · {level.name}</h2><b>{percent}%</b></div>
            <div className="player-level-bar" role="progressbar" aria-label={`Progress to level ${level.level + 1}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
            <p>{levelNote}. Complete boards to level up.</p>
          </section>

          <nav className="pp-links" aria-label="Profile shortcuts">
            <Link href="/boards"><span className="pp-link-icon"><Icon name="boards" size={18} /></span><b>My boards</b><small>Your progress</small></Link>
            <Link href="/wallet"><span className="pp-link-icon"><Icon name="wallet" size={18} /></span><b>RYVO Wallet</b><small>USDC and credit</small></Link>
            <Link href="/players"><span className="pp-link-icon"><Icon name="referrals" size={18} /></span><b>Find players</b><small>Follow friends</small></Link>
            <Link href="/merchant"><span className="pp-link-icon"><Icon name="marketplace" size={18} /></span><b>Merchant</b><small>Sell USDC</small></Link>
            <Link href="/tasks" className="pp-tasks"><span className="pp-link-icon"><Icon name="check" size={18} /></span><b>Earn credit</b><small>Tasks on X</small></Link>
            <Link href="/referrals" className="pp-invite"><span className="pp-link-icon"><Icon name="heart" size={18} /></span><b>Invite</b><small>Your link</small></Link>
            <Link href="/pro" className="pp-pro"><span className="pp-link-icon"><Icon name="spark" size={18} /></span><b>RYVO PRO</b><small>Free edits, a PRO badge and more</small><span className="pp-pro-go" aria-hidden>›</span></Link>
          </nav>
          <Link href="/influencers" className="inf-promo pp-inf">
            <span className="inf-promo-icon"><Icon name="spark" size={18} /></span>
            <span><b>Join the Influencer 20</b><small>Creator on X? 20 creators share 20% of RYVO’s revenue for 3 months.</small></span>
            <span aria-hidden className="inf-promo-go">›</span>
          </Link>
        </>
      )}
    </div>
  );
}
