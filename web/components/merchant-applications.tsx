"use client";

import { useEffect, useRef, useState } from "react";
import { BackButton } from "@/components/back-button";
import { Icon } from "@/components/collection-art";
import { RyvoSelect } from "@/components/ryvo-select";
import { tradeStatus, type Merchant } from "@/lib/operations";

type Props = {
  merchants: Merchant[];
  busy: boolean;
  run: (action: string, payload: Record<string, unknown>) => Promise<boolean>;
};

export function MerchantApplications({ merchants, busy, run }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const pending = merchants.filter(m => m.status === "pending").sort((a,b) => Date.parse(a.created_at)-Date.parse(b.created_at));
  const selected = merchants.find(m => m.user_id === selectedId);
  const rows = merchants.filter(m => (filter === "All" || m.status === filter.toLowerCase()) && m.name.toLowerCase().includes(query.toLowerCase()));

  useEffect(() => {
    if (selectedId) heading.current?.focus();
  }, [selectedId]);

  if (selected) return <section className="ops-panel ops-application-detail" aria-labelledby="merchant-application-title">
    <BackButton label="All merchants" ariaLabel="Back to all merchants" onClick={() => { setSelectedId(null); requestAnimationFrame(() => reviewButton.current?.focus()); }}/>
    <div className="ops-application-detail-heading">
      <span className="ops-monogram"><Icon name="marketplace" size={24}/></span>
      <div><h2 ref={heading} tabIndex={-1} id="merchant-application-title">{selected.name}</h2><span className={`ops-status status-${selected.status}`}>{tradeStatus(selected.status)}</span></div>
    </div>
    <p className="ops-context">Merchant application · Submitted {new Date(selected.created_at).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })}</p>
    <dl className="ops-application-fields">
      <div><dt>Business name</dt><dd>{selected.name}</dd></div>
      <div><dt>Bank name</dt><dd>{selected.bank_name}</dd></div>
      <div><dt>Account holder</dt><dd>{selected.account_name}</dd></div>
      <div><dt>Account number</dt><dd>{selected.account_number}</dd></div>
      <div className="ops-application-account"><dt>Applicant account ID</dt><dd>{selected.user_id}</dd></div>
    </dl>
    {selected.status === "pending" ? <><p className="ops-context">Check the submitted business and bank details before granting merchant access.</p><button className="primary" disabled={busy} onClick={() => run('review-merchant', { user_id: selected.user_id, status: 'approved' })}>{busy ? 'Saving…' : 'Approve merchant'}<Icon name="arrow" size={16}/></button></> : <p className="ops-context" role="status">{selected.status === 'approved' ? 'This application has been approved.' : 'This merchant account is suspended.'}</p>}
  </section>;

  return <>
    <div className="ops-application-notice" role="status" aria-live="polite">
      <span className="ops-application-notice-icon"><Icon name={pending.length ? "bell" : "check"} size={22}/></span>
      <div><strong>{pending.length ? `${pending.length} merchant application${pending.length === 1 ? ' needs' : 's need'} your review.` : 'You’re all caught up.'}</strong><p>{pending.length ? 'Open an application to review the submitted details.' : 'New merchant applications will appear here.'}</p></div>
      {pending.length > 0 && <button ref={reviewButton} className="secondary" onClick={() => setSelectedId(pending[0].user_id)}>Review application<Icon name="arrow" size={16}/></button>}
    </div>
    <div className="ops-toolbar">
      <label className="ops-search"><Icon name="search" size={18}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search merchants" aria-label="Search merchants"/></label>
      <RyvoSelect label="Merchant status" value={filter} onValueChange={setFilter} options={['All','Pending','Approved','Suspended'].map(value => ({ value, label: value === 'All' ? 'All merchants' : value }))}/>
    </div>
    {rows.length ? <div className="ops-merchant-list">{rows.map(m => <article className="ops-merchant-row" key={m.user_id}>
      <span className="ops-monogram">{m.name.slice(0,2).toUpperCase()}</span>
      <div><h2>{m.name}</h2><span className={`ops-status status-${m.status}`}>{tradeStatus(m.status)}</span><p>{m.bank_name} · {m.account_name}</p><small>Applied {new Date(m.created_at).toLocaleDateString('en-NG', { dateStyle: 'medium' })}</small></div>
      <button className="secondary" onClick={() => setSelectedId(m.user_id)}>View application<Icon name="arrow" size={16}/></button>
      {m.status === 'approved' && <button className="secondary" disabled={busy} onClick={() => run('review-merchant', { user_id: m.user_id, status: 'suspended' })}>Suspend merchant</button>}
      {m.status === 'suspended' && <button className="primary" disabled={busy} onClick={() => run('review-merchant', { user_id: m.user_id, status: 'approved' })}>Restore merchant</button>}
    </article>)}</div> : <div className="ops-empty"><h2>No merchants to show.</h2><p>Applications will appear here when merchants register. Try another search or filter.</p></div>}
  </>;
}
