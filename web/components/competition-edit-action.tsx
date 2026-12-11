"use client";
import {useState} from "react";
import {CompetitionEditSheet} from "@/components/competition-edit";
import {useCompetitionRules} from "@/lib/competition-edit";
import type {Competition} from "@/lib/demo";
import { Icon } from "@/components/collection-art";

export function CompetitionEditAction({competition:c,userId,onSaved}:{competition:Competition;userId?:string;onSaved:()=>void}) {
  const rules=useCompetitionRules();
  const [open,setOpen]=useState(false);
  if(!userId||(!rules.admin&&c.creatorId!==userId)||!['open','active'].includes(c.status))return null;
  return <><button type="button" className="competition-edit-action" aria-label="Edit competition" onClick={()=>setOpen(true)}><Icon name="pen" size={17}/>Edit</button>{open&&<CompetitionEditSheet id={c.id} competition={c} feeOptions={rules.feeOptions} onClose={()=>setOpen(false)} onSaved={onSaved}/>}</>;
}
