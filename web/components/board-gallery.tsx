import Link from "next/link";
import { artworkCount, piecesPerArtwork, progressByArtwork } from "@/lib/artworks";
import { Artwork, Icon } from "@/components/collection-art";
import { CompetitionEditAction } from "@/components/competition-edit-action";
import type { Competition } from "@/lib/demo";

export function AnimatedGameTitle({text}:{text:string}) {
  return <span className="animated-game-title">{text}</span>;
}

export function BoardGallery({boards,catalog,userId,onSaved}:{boards:Record<string,number[]>;catalog:Competition[];userId?:string;onSaved?:()=>void}) {
  return <div className="board-gallery">{catalog.filter(c=>Object.hasOwn(boards,c.id)).map(c=>{
    // With 2–3 artworks, progress is the player's closest artwork.
    const per=piecesPerArtwork(c),arts=artworkCount(c),counts=Array<number>(c.total).fill(0);
    for(const p of boards[c.id])if(p>=0&&p<c.total)counts[p]++;
    const owned=Math.max(0,...progressByArtwork(c,counts));
    const percent=Math.round(owned/Math.max(1,per)*100);
    return <article className="board-art-card" key={c.id}><Link className="board-art-link" href={`/board/${c.id}`}>
      <div className="board-art-image"><Artwork theme={c.theme}/><span className="board-art-status">{c.status==='active'?'In play':c.status==='ended'?'Round ended':'Registration open'}</span></div>
      <div className="board-art-copy"><h2>{c.title}</h2><p>{owned} / {per} unique pieces collected{arts>1?` · best of ${arts} artworks`:''}</p><div className="board-art-progress" role="progressbar" aria-label={`${c.title} completion`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{width:`${percent}%`}}/></div><span className="board-art-footer"><b>{percent}% complete</b><span className="pill-link">View board <Icon name="arrow" size={17}/></span></span></div>
    </Link>{onSaved&&userId===c.creatorId&&<div className="board-art-edit"><CompetitionEditAction competition={c} userId={userId} onSaved={onSaved}/></div>}</article>;
  })}</div>;
}
