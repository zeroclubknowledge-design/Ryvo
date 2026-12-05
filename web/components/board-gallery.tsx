import Link from "next/link";
import { Artwork, Icon } from "@/components/collection-art";
import { CompetitionEditAction } from "@/components/competition-edit-action";
import type { Competition } from "@/lib/demo";

export function AnimatedGameTitle({text}:{text:string}) {
  return <span className="animated-game-title">{text}<span aria-hidden="true" className="game-title-highlight">{text}</span></span>;
}

export function BoardGallery({boards,catalog,userId,onSaved}:{boards:Record<string,number[]>;catalog:Competition[];userId?:string;onSaved?:()=>void}) {
  return <div className="board-gallery">{catalog.filter(c=>Object.hasOwn(boards,c.id)).map(c=>{
    const owned=new Set(boards[c.id].filter(p=>p>=0&&p<c.total)).size;
    const percent=Math.round(owned/Math.max(1,c.total)*100);
    return <article className="board-art-card" key={c.id}><Link className="board-art-link" href={`/board/${c.id}`}>
      <div className="board-art-image"><Artwork theme={c.theme}/><span className="board-art-status">{c.status==='active'?'In play':c.status==='ended'?'Round ended':'Registration open'}</span></div>
      <div className="board-art-copy"><h2>{c.title}</h2><p>{owned} / {c.total} unique pieces collected</p><div className="board-art-progress" role="progressbar" aria-label={`${c.title} completion`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{width:`${percent}%`}}/></div><span className="board-art-footer"><b>{percent}% complete</b><span className="pill-link">View board <Icon name="arrow" size={17}/></span></span></div>
    </Link>{onSaved&&userId===c.creatorId&&<div className="board-art-edit"><CompetitionEditAction competition={c} userId={userId} onSaved={onSaved}/></div>}</article>;
  })}</div>;
}
