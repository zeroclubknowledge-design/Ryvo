"use client";
import { useEffect, useState } from "react";
import { SOLAR_ICONS } from "@/lib/solar-icons.generated";
import dynamic from "next/dynamic";
import Image from "next/image";
import { readArtwork } from "@/lib/demo-assets";
const ArtworkScene=dynamic(()=>import("@/components/artwork-scene"),{ssr:false,loading:()=>null});
const sceneThemes=["explorer","bloom","chrome","orbit"];
// Solar line-duotone icons (the Spyda set); see scripts/build-solar-icons.mjs.
export function Icon({name,size=20}:{name:string;size?:number}) { if(name==="arrow")return null;return <svg className="ryvo-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden focusable="false" dangerouslySetInnerHTML={{__html:SOLAR_ICONS[name]??SOLAR_ICONS.spark}}/> }
export function Artwork({theme,className="",scene=false,priority=false}:{theme:string;className?:string;scene?:boolean;priority?:boolean}) {

 const live=scene&&sceneThemes.includes(theme);

 const [ready,setReady]=useState(false);

 const poster=theme.startsWith("art:")?<StoredArtwork path={theme.slice(4)} priority={priority}/>:theme.startsWith("upload:")?<UploadedArtwork assetKey={theme.slice(7)}/>:theme==="explorer"?<div className="explorer-image"/>:theme==="bloom"?<div className="bloom-sculpture">{Array.from({length:8},(_,i)=><i key={i} style={{transform:`rotate(${i*45}deg) rotateY(25deg)`}}/>)}<b/></div>:theme==="chrome"?<div className="chrome-sculpture"><i/><b/><span/></div>:<div className="orbit-sculpture"><i/><b/><span/></div>;

 return <div className={`artwork art-${theme} ${live?ready?"has-scene scene-ready":"has-scene":""} ${className}`} aria-label={theme.startsWith("upload:")||theme.startsWith("art:")?"Competition artwork":`${theme} collectible artwork`} role="img">{live?<div className="artwork-poster">{poster}</div>:poster}{live&&<ArtworkScene theme={theme as "explorer"|"bloom"|"chrome"|"orbit"} onReady={()=>setReady(true)}/>}</div>

}

function UploadedArtwork({assetKey}:{assetKey:string}){const [url,setUrl]=useState("");useEffect(()=>{let active=true,objectURL="";readArtwork(assetKey).then(blob=>{if(blob&&active){objectURL=URL.createObjectURL(blob);setUrl(objectURL)}}).catch(()=>{});return()=>{active=false;if(objectURL)URL.revokeObjectURL(objectURL)}},[assetKey]);return url?<img src={url} alt="Uploaded competition artwork" className="uploaded-artwork"/>:<div className="uploaded-art-placeholder">Artwork preview</div>}

/** Creator artwork in the public competition-art bucket. */
export const storedArtworkUrl=(path:string)=>`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/competition-art/${path.split("/").map(encodeURIComponent).join("/")}`;
/* Served through Next's image optimizer, so a card downloads a copy sized for
   the screen instead of the full upload (up to 8 MB). The first cards on a
   page load straight away. It stays in the page flow (no `fill`) because some
   frames, like the competition page, take their height from the picture. */
function StoredArtwork({path,priority=false}:{path:string;priority?:boolean}){
 return /^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(path)
  ?<Image src={storedArtworkUrl(path)} alt="Competition artwork" className="uploaded-artwork" width={0} height={0} sizes="(max-width: 700px) 100vw, (max-width: 1200px) 50vw, 600px" quality={80} loading={priority?"eager":"lazy"} fetchPriority={priority?"high":"auto"}/>
  :<div className="uploaded-art-placeholder">Artwork preview</div>
}
