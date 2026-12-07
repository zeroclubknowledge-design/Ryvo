"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/collection-art";
import { RyvoSelect } from "@/components/ryvo-select";
import { X_HANDLE, cleanHandle } from "@/lib/influencers";
import { TASK_KINDS, credits, kindInfo, tasks, type AdminClaim, type AdminTask, type Task, type TaskKind, type TaskList, type TasksAdmin } from "@/lib/tasks";

/* Earn RYVO Credit. Social tasks: do it on X, say you've done it, and the RYVO
   team releases the reward once they've checked. Referral tasks credit rewards
   automatically on confirmed joins. Other automatic tasks track progress and
   let players claim when complete. */

const unitText = (kind: TaskKind | undefined, n: number) => { const u = kindInfo(kind).unit; return `${n.toLocaleString()} ${n === 1 ? u[0] : u[1]}`; };

function AutoTaskCard({ task, busy, signedIn, onClaim }: { task: Task; busy: boolean; signedIn: boolean; onClaim: (task: Task) => void }) {
  const info = kindInfo(task.kind);
  const target = task.target ?? 1;
  const progress = Math.min(target, task.progress ?? 0);
  const ready = signedIn && progress >= target;
  const paid = task.claim?.status === "approved";
  const automaticReferral = task.kind === "refer";
  if(automaticReferral && task.repeatable) return <li className="tk-card tk-auto">
    <div className="tk-head"><span className="tk-icon"><Icon name="referrals" size={18}/></span><div><b>{task.title}</b>{task.description&&<p>{task.description}</p>}</div><span className="tk-reward">+{credits(task.reward)}<small> r/ per {target===1?"friend":`${target} friends`}</small></span></div>
    <p className="tk-status">{(task.qualifying??0).toLocaleString()} qualifying friends · {credits(task.earned??0)} r/ earned</p>
    <div className="tk-actions"><Link className="primary" href={signedIn?"/referrals":"/signin?next=/tasks"}>{signedIn?"Invite more friends":"Sign in to earn"}</Link></div>
    <p className="tk-auto-note">Earlier referrals count too. Each friend qualifies once after joining a competition. Rewards are added automatically for every {target===1?"qualifying friend":`${target} qualifying friends`}.</p>
  </li>;
  return (
    <li className={`tk-card tk-auto${paid ? " is-approved" : ""}`}>
      <div className="tk-head">
        <span className="tk-icon">{paid ? <Icon name="check" size={18} /> : <Icon name="spark" size={18} />}</span>
        <div><b>{task.title}</b>{task.description && <p>{task.description}</p>}</div>
        <span className="tk-reward">+{credits(task.claim?.reward ?? task.reward)}<small> r/</small></span>
      </div>
      {paid ? <p className="tk-status is-approved">Done · {credits(task.claim!.reward)} RYVO Credit added to your wallet.</p> : <>
        {signedIn && (
          <div className="tk-progress" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={progress} aria-label={`${task.title} progress`}>
            <span><i style={{ width: `${(progress / target) * 100}%` }} /></span>
            <small>{progress.toLocaleString()} of {unitText(task.kind, target)}</small>
          </div>
        )}
        <div className="tk-actions">
          {ready && automaticReferral ? <p className="tk-status">Your reward is added automatically after eligible friends join.</p> : ready ? <button type="button" className="primary" disabled={busy} onClick={() => onClaim(task)}>{busy ? "Claiming…" : `Claim ${credits(task.reward)} r/`}</button>
            : info.href && <Link className="primary" href={info.href}>{task.actionLabel || info.button}</Link>}
          {!signedIn && <Link className="secondary" href="/signin?next=/tasks">{automaticReferral?"Sign in to earn":"Sign in to claim"}</Link>}
        </div>
        <p className="tk-auto-note">{automaticReferral ? "Referral rewards are credited automatically when the required number of invited friends join a competition. Each friend counts once; signing up alone does not qualify." : signedIn ? "RYVO counts this by itself. Only what you do after the task was added counts." : "RYVO counts this by itself once you’re signed in."}</p>
      </>}
    </li>
  );
}

function TaskCard({ task, xUsername, busy, signedIn, onClaim }: { task: Task; xUsername: string; busy: boolean; signedIn: boolean; onClaim: (task: Task, handle: string, proof: string) => void }) {
  const [open, setOpen] = useState(false);
  const [handle, setHandle] = useState(xUsername);
  const [proof, setProof] = useState("");
  const status = task.claim?.status;
  const proofOk = (() => { try { const url=new URL(proof.trim()); return url.protocol==="https:" && Boolean(url.hostname) && !/\s/.test(proof.trim()); } catch { return false; } })();
  return (
    <li className={`tk-card${status ? ` is-${status}` : ""}`}>
      <div className="tk-head">
        <span className="tk-icon">{status === "approved" ? <Icon name="check" size={18} /> : <Icon name="spark" size={18} />}</span>
        <div><b>{task.title}</b>{task.description && <p>{task.description}</p>}</div>
        <span className="tk-reward">+{credits(task.claim?.reward ?? task.reward)}<small> r/</small></span>
      </div>
      {status === "approved" ? <p className="tk-status is-approved">Done · {credits(task.claim!.reward)} RYVO Credit added to your wallet.</p>
        : status === "pending" ? <p className="tk-status is-pending">Waiting for review. We’ll check @{task.claim!.xUsername} and release your credit.</p>
        : <>
          {status === "rejected" && <p className="tk-status is-rejected">Not approved yet{task.claim!.note ? `: ${task.claim!.note}` : "."} You can try again.</p>}
          <div className="tk-actions">
            <a className="primary" href={task.actionUrl ?? undefined} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(true)}>{task.actionLabel}</a>
            {signedIn ? <button type="button" className="secondary" onClick={() => setOpen(!open)} aria-expanded={open}>I’ve done it</button>
              : <Link className="secondary" href="/signin?next=/tasks">Sign in to claim</Link>}
          </div>
          {open && signedIn && (
            <form className="tk-form" onSubmit={(e) => { e.preventDefault(); if (X_HANDLE.test(handle) && proofOk) onClaim(task, handle, proof.trim()); }}>
              <label className="lc-field">Your X username
                <input autoCapitalize="none" spellCheck={false} value={handle ? `@${handle}` : ""} placeholder="@username" onChange={(e) => setHandle(cleanHandle(e.target.value))} />
              </label>
              <label className="lc-field">Task confirmation link
                <input type="url" required maxLength={2048} inputMode="url" autoCapitalize="none" spellCheck={false} value={proof} placeholder="https://x.com/…" onChange={(e) => setProof(e.target.value)} />
                <small>{!proof.trim() || proofOk ? "Required. Paste the link to your completed task, such as your post or X profile." : "Paste a valid full link that starts with https://"}</small>
              </label>
              <button className="primary" disabled={busy || !X_HANDLE.test(handle) || !proofOk}>{busy ? "Sending…" : "Send for review"}</button>
            </form>
          )}
        </>}
    </li>
  );
}

export function TasksPage({ user }: { user: User | null }) {
  const [list, setList] = useState<TaskList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    let lastPaid="";
    const load=()=>{
      if(document.visibilityState!=="visible")return;
      tasks("list").then(l=>{if(!active)return;setList(l);setError("");
        const paid=l.tasks.filter(t=>t.claim?.status==="approved").map(t=>t.id).sort().join(",");
        if(paid!==lastPaid){lastPaid=paid;window.dispatchEvent(new Event("ryvo-wallet-change"));}
      }).catch((e:Error)=>{if(active)setError(e.message)});
    };
    load();const timer=setInterval(load,30000);window.addEventListener("focus",load);
    return () => { active = false;clearInterval(timer);window.removeEventListener("focus",load); };
  }, [user?.id]);

  async function claim(task: Task, xUsername: string, proofUrl: string) {
    setBusy(true); setError("");
    try {
      const next=await tasks("claim", { taskId: task.id, xUsername, proofUrl });
      setList(next);
      if(next.tasks.find(t=>t.id===task.id)?.claim?.status==="approved")window.dispatchEvent(new Event("ryvo-wallet-change"));
    }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t work. Try again."); }
    finally { setBusy(false); }
  }

  const visibleTasks = list?.tasks.filter(t=>t.claim?.status!=="approved") ?? [];
  const open = visibleTasks.filter(t=>!t.claim || t.claim.status==="rejected");
  const waiting = open.reduce((sum, t) => sum + t.reward, 0);
  return (
    <div className="tk-page">
      <div className="page-heading"><div><p className="eyebrow">EARN RYVO CREDIT</p><h1>Tasks<span>.</span></h1>
        <p className="subheading">Invite friends, join competitions, play your boards and spread the word on X. Each task you finish adds RYVO Credit to your wallet.</p></div></div>
      {error && <p className="lc-error" role="alert">{error}</p>}
      {!list ? !error && <p className="pro-note">Loading…</p>
        : !visibleTasks.length ? <section className="tk-empty"><b>{list.tasks.length?"You’re all caught up":"No tasks right now"}</b><p>{list.tasks.length?"Your completed tasks have been rewarded. New tasks will appear here when available.":"New tasks show up here. Check back soon."}</p></section>
        : <>
          {waiting > 0 && <p className="tk-total"><b>{credits(waiting)} r/</b> waiting for you in {open.length} {open.length === 1 ? "task" : "tasks"}</p>}
          {!user ? <section className="tk-empty"><b>Sign in to earn</b><p>Your RYVO Credit goes to your RYVO Wallet, so you need an account.</p><Link className="primary" href="/signin?next=/tasks">Sign in</Link></section> : null}
          <ul className="tk-list">{visibleTasks.map((t) => (t.kind ?? "social") === "social"
            ? <TaskCard key={t.id} task={t} xUsername={list.xUsername ?? ""} busy={busy} signedIn={!!user} onClaim={claim} />
            : <AutoTaskCard key={t.id} task={t} busy={busy} signedIn={!!user} onClaim={(task) => void claim(task, "", "")} />)}</ul>
          <p className="jc-fine">We check social tasks by hand on X. Unfollowing or deleting a repost after you’re paid can lose you future rewards. A friend counts once they sign up with your link and join a competition.</p>
        </>}
    </div>
  );
}

/* Admin: review claims, edit tasks, airdrop credit. */

const blankTask = { id: "", title: "", description: "", actionLabel: "Open on X", actionUrl: "", reward: 500, active: false, kind: "social" as TaskKind, target: 1 };
type Draft = typeof blankTask;

function TaskEditor({ task, busy, onSave, onCancel }: { task: Draft; busy: boolean; onSave: (t: Draft) => void; onCancel?: () => void }) {
  const [t, setT] = useState(task);
  const social = t.kind === "social";
  const info = kindInfo(t.kind);
  const urlOk = !social || !t.actionUrl || /^https:\/\/\S+$/.test(t.actionUrl.trim());
  const targetOk = social || (t.target >= 1 && t.target <= 1000);
  const ok = t.title.trim().length >= 2 && urlOk && targetOk && t.reward >= 1 && t.reward <= 1_000_000 && (!social || !t.active || !!t.actionUrl.trim());
  function pickKind(kind: string) {
    const next = kindInfo(kind as TaskKind);
    const wasDefault = !t.actionLabel || TASK_KINDS.some((k) => k.button === t.actionLabel);
    setT({ ...t, kind: next.kind, target: next.kind === "social" ? 1 : Math.max(1, t.target), actionLabel: wasDefault ? next.button : t.actionLabel });
  }
  return (
    <form className="tk-editor" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ ...t, actionUrl: social ? t.actionUrl.trim() : "", target: social ? 1 : t.target }); }}>
      <label className="lc-field">The player has to<RyvoSelect label="What the player has to do" value={t.kind} onValueChange={pickKind} options={TASK_KINDS.map((k) => ({ value: k.kind, label: k.label }))} />
        <small>{social ? "You check these by hand before paying." : t.kind === "refer" ? "RYVO pays this reward automatically when invited friends join a competition. Each friend counts once." : "RYVO counts these by itself and pays when the player claims. Only activity after you add the task counts."}</small></label>
      <label className="lc-field">Title<input value={t.title} maxLength={80} placeholder={social ? "Follow RYVO on X" : `For example: ${info.kind === "refer" ? "Refer 3 friends" : info.kind === "join" ? "Join 2 competitions" : info.kind === "draw" ? "Open 10 pieces" : "Complete a board"}`} onChange={(e) => setT({ ...t, title: e.target.value })} /></label>
      <label className="lc-field">What to do<input value={t.description} maxLength={240} onChange={(e) => setT({ ...t, description: e.target.value })} /></label>
      <div className="tk-editor-row">
        {!social && <label className="lc-field">How many {info.unit[1]}<input inputMode="numeric" value={t.target || ""} aria-invalid={!targetOk} onChange={(e) => setT({ ...t, target: Number(e.target.value.replace(/\D/g, "").slice(0, 4)) })} />
          {!targetOk && <small>1 to 1,000.</small>}</label>}
        <label className="lc-field">Reward (r/)<input inputMode="numeric" value={t.reward || ""} onChange={(e) => setT({ ...t, reward: Number(e.target.value.replace(/\D/g, "").slice(0, 7)) })} />
          {!social && t.reward > 0 && targetOk && <small>Paid once per player, after {unitText(t.kind, t.target)}.</small>}</label>
        <label className="lc-field">Button<input value={t.actionLabel} maxLength={30} onChange={(e) => setT({ ...t, actionLabel: e.target.value })} /></label>
      </div>
      {social && <label className="lc-field">Link on X<input inputMode="url" autoCapitalize="none" spellCheck={false} value={t.actionUrl} placeholder="https://x.com/ryvo or the pinned post's link" onChange={(e) => setT({ ...t, actionUrl: e.target.value })} />
        {!urlOk && <small>Use a full link that starts with https://</small>}</label>}
      <label className="tk-switch"><input type="checkbox" checked={t.active} onChange={(e) => setT({ ...t, active: e.target.checked })} /> Show to players{social && t.active && !t.actionUrl.trim() ? " (add the link first)" : ""}</label>
      <div className="tk-actions">
        <button className="primary" disabled={busy || !ok}>Save task</button>
        {onCancel && <button type="button" className="secondary" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

export function TasksAdminPanel() {
  const [data, setData] = useState<TasksAdmin | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [drop, setDrop] = useState({ recipient: "", credits: "", note: "" });
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () => tasks<TasksAdmin>("admin").then((d) => { if (active) setData(d); }).catch((e: Error) => { if (active) setError(e.message); });
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  async function run(action: string, payload: Record<string, unknown>, message = "") {
    setBusy(true); setError(""); setDone("");
    try { setData(await tasks<TasksAdmin>(action, payload)); setDone(message); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t work."); return false; }
    finally { setBusy(false); }
  }

  if (!data) return <section className="ops-panel"><h2>Tasks & airdrops</h2><p className="ops-context">{error || "Loading…"}</p></section>;
  const pending = data.claims.filter((c) => c.status === "pending");
  const reviewed = data.claims.filter((c) => c.status !== "pending").reverse();
  const decide = (c: AdminClaim, decision: "approve" | "reject") =>
    void run("review", { claimId: c.id, decision, note: notes[c.id] ?? "" }, decision === "approve" ? `${credits(c.reward)} r/ sent to ${c.ryvoUsername ?? c.email ?? "the player"}.` : "Claim rejected. The player can try again.");
  const toDraft = (t: AdminTask): Draft => ({ id: t.id, title: t.title, description: t.description, actionLabel: t.actionLabel, actionUrl: t.actionUrl ?? "", reward: t.reward, active: t.active, kind: t.kind ?? "social", target: t.target ?? 1 });
  const amount = Number(drop.credits);
  const who = (c: { ryvoUsername: string | null; email: string | null }) => `${c.ryvoUsername ? `@${c.ryvoUsername}` : "No username"}${c.email ? ` · ${c.email}` : ""}`;

  const live = data.tasks.filter((t) => t.active && ((t.kind ?? "social") !== "social" || t.actionUrl)).length;
  const paid = data.tasks.reduce((sum, t) => sum + t.done * t.reward, 0);
  const dropped = data.airdrops.reduce((sum, a) => sum + a.credits, 0);
  return (
    <>
      <div className="ops-metrics tk-metrics">
        <article className={`ops-metric${pending.length ? " is-alert" : ""}`}><span>Waiting for you</span><strong>{pending.length}</strong><small>Task claims to check</small></article>
        <article className="ops-metric"><span>Live tasks</span><strong>{live} / {data.tasks.length}</strong><small>Shown to players</small></article>
        <article className="ops-metric"><span>Task rewards paid</span><strong>{credits(paid)} r/</strong><small>Approved claims, all time</small></article>
        <article className="ops-metric"><span>Recent airdrops</span><strong>{credits(dropped)} r/</strong><small>Last {data.airdrops.length || 0} sent</small></article>
      </div>
      {error && <p className="lc-error" role="alert">{error}</p>}
      {done && <div className="ops-success" role="status"><Icon name="check" size={18} />{done}</div>}
      <section className="ops-panel tk-admin" aria-labelledby="tk-claims-title">
        <h2 id="tk-claims-title">Tasks to check {pending.length > 0 && <span className="ops-notification-count">{pending.length}</span>}</h2>
        <p className="ops-context">Open the player’s X profile, check they follow RYVO or reposted the pinned post, then release their credit. Each player can be paid once per task.</p>
        {pending.length ? <ul className="inf-admin-list">{pending.map((c) => (
          <li key={c.id}>
            <div className="inf-admin-who">
              <a href={`https://x.com/${c.xUsername}`} target="_blank" rel="noopener noreferrer"><b>@{c.xUsername}</b></a>
              <small>{c.task} · <b>{credits(c.reward)} r/</b></small>
              <small>RYVO: {who(c)} · {new Date(c.createdAt).toLocaleString()}</small>
            </div>
            <span className="inf-status is-pending">pending</span>
            <div className="inf-admin-actions">
              {c.proofUrl && <a className="secondary" href={c.proofUrl} target="_blank" rel="noopener noreferrer">Open link</a>}
              <input aria-label={`Note for @${c.xUsername}`} placeholder="Note if you reject (optional)" value={notes[c.id] ?? ""} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} />
              <button className="primary" disabled={busy} onClick={() => decide(c, "approve")}>Release {credits(c.reward)} r/</button>
              <button className="secondary" disabled={busy} onClick={() => decide(c, "reject")}>Reject</button>
            </div>
          </li>))}</ul> : <p className="ops-context">Nothing waiting. New claims show up here and on the Tasks tab badge.</p>}
        {reviewed.length > 0 && <details className="tk-history"><summary>Checked in the last 3 days · {reviewed.length}</summary>
          <ul>{reviewed.map((c) => <li key={c.id}><span>{c.xUsername ? `@${c.xUsername}` : who(c)} · {c.task}{c.xUsername ? "" : " · automatic"}</span><span className={`inf-status is-${c.status}`}>{c.status}</span></li>)}</ul></details>}
      </section>

      <section className="ops-panel tk-admin" aria-labelledby="tk-tasks-title">
        <h2 id="tk-tasks-title">Tasks</h2>
        <p className="ops-context">Players see a task when “Show to players” is on (social tasks also need their X link). Automatic tasks pay as soon as the player has done it and claims.</p>
        <ul className="tk-admin-tasks">{data.tasks.map((t) => editing === t.id
          ? <li key={t.id}><TaskEditor task={toDraft(t)} busy={busy} onCancel={() => setEditing(null)} onSave={async (d) => { if (await run("save-task", d, "Task saved.")) setEditing(null); }} /></li>
          : <li key={t.id}>
            <div className="inf-admin-who"><b>{t.title}</b><small>{credits(t.reward)} r/ · {t.done} paid · {(t.kind ?? "social") === "social" ? (t.actionUrl ? t.actionUrl.replace(/^https:\/\//, "") : "no link yet") : `Automatic · ${unitText(t.kind, t.target ?? 1)}`}</small></div>
            <span className={`inf-status${t.active ? " is-active" : ""}`}>{t.active ? "live" : "hidden"}</span>
            <div className="inf-admin-actions"><button className="secondary" disabled={busy} onClick={() => setEditing(t.id)}>Edit</button></div>
          </li>)}
          {editing === "new" ? <li><TaskEditor task={blankTask} busy={busy} onCancel={() => setEditing(null)} onSave={async (d) => { if (await run("save-task", { ...d, id: undefined }, "Task added.")) setEditing(null); }} /></li>
            : <li className="tk-add"><button className="secondary" onClick={() => setEditing("new")}>Add a task</button></li>}
        </ul>
      </section>

      <section className="ops-panel tk-admin" aria-labelledby="tk-drop-title">
        <h2 id="tk-drop-title">Airdrop RYVO Credit</h2>
        <p className="ops-context">Send credit straight to a player’s RYVO Wallet. They see your note in their wallet history. This can’t be undone.</p>
        <form className="tk-editor" onSubmit={(e) => {
          e.preventDefault();
          const to = drop.recipient.trim();
          if (!to || !amount || !drop.note.trim()) return;
          if (!window.confirm(`Send ${credits(amount)} RYVO Credit to ${to}?`)) return;
          void run("airdrop", { recipient: to, credits: amount, note: drop.note.trim() }, `${credits(amount)} r/ sent to ${to}.`).then((ok) => { if (ok) setDrop({ recipient: "", credits: "", note: "" }); });
        }}>
          <div className="tk-editor-row">
            <label className="lc-field">Player<input autoCapitalize="none" spellCheck={false} placeholder="Username or email" value={drop.recipient} onChange={(e) => setDrop({ ...drop, recipient: e.target.value })} /></label>
            <label className="lc-field">Credit (r/)<input inputMode="numeric" value={drop.credits} onChange={(e) => setDrop({ ...drop, credits: e.target.value.replace(/\D/g, "").slice(0, 8) })} /></label>
          </div>
          <label className="lc-field">Note<input maxLength={120} placeholder="Welcome to RYVO" value={drop.note} onChange={(e) => setDrop({ ...drop, note: e.target.value })} /></label>
          <div className="tk-actions"><button className="primary" disabled={busy || !drop.recipient.trim() || !amount || !drop.note.trim()}>{amount ? `Send ${credits(amount)} r/` : "Send credit"}</button></div>
        </form>
        {data.airdrops.length > 0 && <details className="tk-history"><summary>Recent airdrops · {data.airdrops.length}</summary>
          <ul>{data.airdrops.map((a) => <li key={a.id}><span>{who(a)} · {a.note}</span><b>{credits(a.credits)} r/</b></li>)}</ul></details>}
      </section>
    </>
  );
}

/** The number of claims waiting, for the admin nav badge. */
export function usePendingTasks(enabled: boolean) {
  const [pending, setPending] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () => { if (document.visibilityState === "visible") tasks<{ pending: number }>("queue").then((q) => { if (active) setPending(q.pending); }).catch(() => {}); };
    load();
    const timer = setInterval(load, 60000);
    return () => { active = false; clearInterval(timer); };
  }, [enabled]);
  return pending;
}
