"use client";
import { useId } from "react";
import type { PlayerLevel } from "@/lib/levels";

/** Shared by your own profile and another player's profile. */
export function PlayerProfileProgress({boards,completed,tokens,level,progress,statsLabel="Your stats"}:{boards:number;completed:number;tokens:number;level:PlayerLevel;progress:number;statsLabel?:string}) {
  const titleId=useId();
  const percent=Math.min(100,Math.round(progress*100));
  const remaining=level.nextBoards===null?0:Math.max(0,level.nextBoards-completed);
  const note=level.nextBoards===null?`Top level · ${completed} boards completed`:`${remaining} more board${remaining===1?"":"s"} to level ${level.level+1}`;
  return <>
    <section className="pp-stats" aria-label={statsLabel}>
      <div><b>{boards.toLocaleString()}</b><span>Boards</span></div>
      <div><b>{completed.toLocaleString()}</b><span>Completed</span></div>
      <div><b>{tokens.toLocaleString()}</b><span>RYVO tokens</span></div>
    </section>
    <section className="pp-card pp-level-card" aria-labelledby={titleId}>
      <div className="pp-card-head"><h2 id={titleId}>Level {level.level} · {level.name}</h2><b>{percent}%</b></div>
      <div className="player-level-bar" role="progressbar" aria-label={level.nextBoards===null?"Top level reached":`Progress to level ${level.level+1}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{width:`${percent}%`}}/></div>
      <p>{note}. Complete boards to level up.</p>
    </section>
  </>;
}
