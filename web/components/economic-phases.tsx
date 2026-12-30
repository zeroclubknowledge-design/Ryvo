import {ECONOMIC_PHASES} from '@/lib/economics';
export function EconomicPhaseTable({currentPhase}:{currentPhase?:number}){
 return <div className="economic-phase-table" tabIndex={0} role="region" aria-label="Ryvo entry allocation by platform size"><table><thead><tr><th>Platform players</th><th>Referrals</th><th>Winners pool</th><th>Creator marketing</th><th>RYVO</th></tr></thead><tbody>{ECONOMIC_PHASES.map(p=><tr key={p.phase} className={p.phase===currentPhase?'is-current':''}><th scope="row"><span>Phase {p.phase}{p.phase===currentPhase?' · Current':''}</span><b>{p.label}</b></th><td data-label="Referrals">{p.referrals}%</td><td data-label="Winners">{p.winners}%</td><td data-label="Creator">{p.creator}%</td><td data-label="RYVO">{p.ryvo}%</td></tr>)}</tbody></table></div>;
}
