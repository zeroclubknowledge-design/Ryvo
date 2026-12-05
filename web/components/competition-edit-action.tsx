"use client";
import {useState} from "react";
import {CompetitionEditSheet} from "@/components/competition-edit";
import {useCompetitionRules} from "@/lib/competition-edit";
import type {Competition} from "@/lib/demo";

export function CompetitionEditAction({competition:c,userId,onSaved}:{competition:Competition;userId?:string;onSaved:()=>void}) {
  const rules=useCompetitionRules();
  const [open,setOpen]=useState(false);
  if(!userId||(!rules.admin&&c.creatorId!==userId)||!['open','active'].includes(c.status))return null;
  return <><button type="button" className="competition-edit-action" aria-label="Edit competition" onClick={()=>setOpen(true)}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4"/></svg>Edit</button>{open&&<CompetitionEditSheet id={c.id} competition={c} feeOptions={rules.feeOptions} onClose={()=>setOpen(false)} onSaved={onSaved}/>}</>;
}
