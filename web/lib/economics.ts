/** Entry allocations are percentages of the full paid entry, never of Ryvo’s share. */
export type EconomicPhase={phase:number;from:number;to:number|null;label:string;referrals:number;winners:number;creator:number;ryvo:number};
export const ECONOMIC_PHASES:readonly EconomicPhase[]=[
 {phase:1,from:1,to:1000,label:'1–1,000 players',referrals:50,winners:30,creator:10,ryvo:10},
 {phase:2,from:1001,to:10000,label:'1,001–10,000 players',referrals:40,winners:30,creator:10,ryvo:20},
 {phase:3,from:10001,to:100000,label:'10,001–100,000 players',referrals:30,winners:40,creator:10,ryvo:20},
 {phase:4,from:100001,to:1000000,label:'100,001–1,000,000 players',referrals:20,winners:40,creator:10,ryvo:30},
 {phase:5,from:1000001,to:null,label:'1,000,001+ players',referrals:10,winners:40,creator:10,ryvo:40},
];
export const CREATOR_PERCENT=10;
export function economicPhaseFor(users:number){const count=Math.max(1,Math.floor(Number.isFinite(users)?users:1));return ECONOMIC_PHASES.find(p=>p.to===null||count<=p.to)!;}
export function entrySplit(platformPlayers:number){return economicPhaseFor(platformPlayers);}
export const winnerSharePercent=(platformPlayers:number)=>economicPhaseFor(platformPlayers).winners;
export const referralShareOfEntry=(referralRate:number)=>referralRate;
export type CurrentEconomics=EconomicPhase&{users:number;unassignedPolicy:'reserve'|'ryvo'|'winners';phaseTiming:'entry'|'launch'};
