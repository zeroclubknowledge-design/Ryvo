"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { Artwork, Icon } from "@/components/collection-art";
import type { Competition } from "@/lib/demo";
import {
  MAX_ENTRY_TASKS, TASK_KINDS, X_USERNAME, checkTask, cleanXUsername, entryTaskCount, entryTaskQueue, joinWithTasks, kindOf,
  reviewEntryTasks, taskListError, updateEntryTasks, type EntryTask, type EntryTaskInput, type QueueItem, type RecentItem,
} from "@/lib/entry-tasks";

/* Entry tasks for free competitions: the creator's optional X tasks, the
   player's checklist, the creator's resubmit sheet and the admin queue. */

export function XMark({ size = 14 }: { size?: number }) {
  return (
    <svg className="et-xmark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78L17.75 3Zm-1.08 16.2h1.7L7.4 4.72H5.57L16.67 19.2Z" />
    </svg>
  );
}

/* ---------- Creator: the optional box that drops out under Free ---------- */

export function EntryTasksEditor({ enabled, onEnabled, tasks, onChange, admin }: {
  enabled: boolean; onEnabled: (on: boolean) => void; tasks: EntryTaskInput[]; onChange: (tasks: EntryTaskInput[]) => void; admin: boolean;
}) {
  const id = useId();
  const set = (i: number, patch: Partial<EntryTaskInput>) => onChange(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <section className={`et-box${enabled ? " is-on" : ""}`} aria-labelledby={`${id}-title`}>
      <div className="et-box-head">
        <span className="et-box-badge" aria-hidden="true"><XMark size={18} /></span>
        <div>
          <b id={`${id}-title`}>Entry tasks <small>Optional</small></b>
          <p>Ask players to follow, like, repost or reply on X before they join free.</p>
        </div>
        <button type="button" role="switch" aria-checked={enabled} aria-labelledby={`${id}-title`} className="et-switch"
          onClick={() => { onEnabled(!enabled); if (!enabled && !tasks.length) onChange([{ kind: "follow", url: "" }]); }}><i /></button>
      </div>
      <div className="et-box-reveal" aria-hidden={!enabled}>
        <div className="et-box-inner">
          {enabled && <>
            <ol className="et-edit-list">
              {tasks.map((t, i) => {
                const r = checkTask(t);
                const showError = t.url.trim() !== "" && "error" in r;
                return (
                  <li key={i} className="et-edit-row" style={{ animationDelay: `${i * 40}ms` }}>
                    <div className="et-edit-top">
                      <span className="et-edit-no">{i + 1}</span>
                      <div className="et-kinds" role="radiogroup" aria-label={`Task ${i + 1} type`}>
                        {TASK_KINDS.map((k) => (
                          <button key={k.kind} type="button" role="radio" aria-checked={t.kind === k.kind} className={t.kind === k.kind ? "is-on" : ""}
                            onClick={() => set(i, { kind: k.kind })}><Icon name={k.icon} size={15} />{k.name}</button>
                        ))}
                      </div>
                      <button type="button" className="et-remove" aria-label={`Remove task ${i + 1}`} onClick={() => onChange(tasks.filter((_, j) => j !== i))}><Icon name="close" size={16} /></button>
                    </div>
                    <label className="et-input">
                      <span className="sr-only">{kindOf(t.kind).needs} for task {i + 1}</span>
                      <XMark />
                      <input type="url" inputMode="url" autoComplete="off" spellCheck={false} value={t.url} aria-invalid={showError}
                        placeholder={t.kind === "follow" ? "x.com/yourhandle" : "x.com/yourhandle/status/…"} onChange={(e) => set(i, { url: e.target.value })} />
                    </label>
                    {"url" in r
                      ? <p className="et-preview"><Icon name="check" size={14} />Players will see: <b>{t.label?.trim() || r.label}</b></p>
                      : showError && <p className="et-field-error">{r.error}</p>}
                    <label className="et-input is-plain">
                      <span className="sr-only">Description for task {i + 1} (optional)</span>
                      <input maxLength={80} value={t.label ?? ""} placeholder="Description · optional" onChange={(e) => set(i, { label: e.target.value })} />
                    </label>
                  </li>
                );
              })}
            </ol>
            {tasks.length < MAX_ENTRY_TASKS && (
              <button type="button" className="et-add" onClick={() => onChange([...tasks, { kind: tasks.length ? "repost" : "follow", url: "" }])}>
                <span aria-hidden="true">+</span> Add a task <small>{tasks.length} / {MAX_ENTRY_TASKS}</small>
              </button>
            )}
            <p className="et-box-foot"><Icon name={admin ? "check" : "eye"} size={16} />
              {admin ? "Your tasks are approved at launch. Players confirm with their X username and join instantly."
                : "RYVO checks your tasks before players can join. Once approved, players confirm with their X username and join instantly."}</p>
          </>}
        </div>
      </div>
    </section>
  );
}

/* ---------- Player: the checklist on a free competition ---------- */

const doneKey = (cid: string, uid: string) => `ryvo-entry-tasks:${cid}:${uid}`;

export function EntryTasksJoin({ competition: c, user, onJoined }: { competition: Competition; user: User; onJoined: (xHandle: string) => void }) {
  const tasks = c.entryTasks ?? [];
  const [done, setDone] = useState<string[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(doneKey(c.id, user.id)) || "[]") as string[]; } catch { return []; }
  });
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clean = cleanXUsername(handle);
  const handleOk = X_USERNAME.test(clean);
  const finished = tasks.filter((t) => done.includes(t.id)).length;
  const all = finished === tasks.length;

  function mark(t: EntryTask) {
    setDone((d) => {
      const next = d.includes(t.id) ? d : [...d, t.id];
      try { sessionStorage.setItem(doneKey(c.id, user.id), JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  }

  async function join() {
    setBusy(true); setError("");
    try {
      const r = await joinWithTasks(c.id, clean, tasks.map((t) => t.id));
      if (r.status === "paid") { try { sessionStorage.removeItem(doneKey(c.id, user.id)); } catch { /* blocked */ } onJoined(r.xHandle ?? clean); }
    } catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through. Try again."); }
    finally { setBusy(false); }
  }

  if (c.tasksStatus !== "approved") {
    return (
      <div className="et-gate" role="status">
        <span className="et-gate-icon" aria-hidden="true"><Icon name="time" size={22} /></span>
        <div><b>{c.tasksStatus === "rejected" ? "The creator is updating the entry tasks." : "Opening soon."}</b>
          <p>{c.tasksStatus === "rejected" ? "Joining opens once RYVO approves the new tasks." : "RYVO is checking this competition’s X tasks. You can join the moment they’re approved."}</p></div>
      </div>
    );
  }

  return (
    <div className="et-join">
      <div className="et-join-head">
        <div><b>Unlock your free entry</b><p>{tasks.length} quick {tasks.length === 1 ? "task" : "tasks"} on X, then confirm with your X username.</p></div>
        <span className={`et-count${all ? " is-done" : ""}`} aria-live="polite">{finished}<small>/{tasks.length}</small></span>
      </div>
      <div className="et-progress" role="progressbar" aria-label="Tasks done" aria-valuemin={0} aria-valuemax={tasks.length} aria-valuenow={finished}>
        <i style={{ width: `${(finished / Math.max(1, tasks.length)) * 100}%` }} />
      </div>
      <ol className="et-tasks">
        {tasks.map((t, i) => {
          const isDone = done.includes(t.id);
          return (
            <li key={t.id} className={`et-task${isDone ? " is-done" : ""}`}>
              <span className="et-task-check" aria-hidden="true">{isDone ? <Icon name="check" size={16} /> : i + 1}</span>
              <span className="et-task-copy"><b>{t.label}</b><small><Icon name={kindOf(t.kind).icon} size={13} />{kindOf(t.kind).name} · @{t.handle}</small></span>
              <a className={`et-task-go${isDone ? " is-done" : ""}`} href={t.url} target="_blank" rel="noopener noreferrer" onClick={() => mark(t)}
                aria-label={`${isDone ? "Done. Open again" : "Open"}: ${t.label} (opens X in a new tab)`}>
                {isDone ? "Done" : <>Open <XMark size={12} /></>}
              </a>
            </li>
          );
        })}
      </ol>
      <label className={`et-handle${all ? " is-ready" : ""}`}>
        <span>Your X username</span>
        <span className="et-handle-field"><XMark size={16} /><i aria-hidden="true">@</i>
          <input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={16} placeholder="yourname" value={handle}
            onChange={(e) => setHandle(e.target.value.replace(/\s/g, "").replace(/^@+/, ""))} aria-invalid={handle !== "" && !handleOk} disabled={!all || busy} />
          {handleOk && all && <Icon name="check" size={16} />}</span>
        <small>{!all ? "Open every task first." : handle && !handleOk ? "Up to 15 letters, numbers or underscores." : "The account you did the tasks with. One X account per competition."}</small>
      </label>
      <button type="button" className="primary jc-cta et-cta" disabled={!all || !handleOk || busy} onClick={() => void join()}>
        {busy ? "Confirming…" : <>Confirm &amp; join free <Icon name="arrow" /></>}
      </button>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </div>
  );
}

/* ---------- Creator: fix and resubmit tasks (before anyone joins) ---------- */

export function EntryTasksStatus({ c }: { c: Competition }) {
  if (!c.entryTasks?.length || !c.tasksStatus) return null;
  const text = c.tasksStatus === "approved" ? "Tasks approved" : c.tasksStatus === "pending" ? "Tasks in review" : "Tasks need changes";
  return <span className={`et-status is-${c.tasksStatus}`}><XMark size={11} />{text}</span>;
}

export function EntryTasksSheet({ competitionId, competition: c, admin, onClose, onSaved }: { competitionId: string; competition: Competition; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  const [tasks, setTasks] = useState<EntryTaskInput[]>(() => (c.entryTasks ?? []).map((t) => ({ kind: t.kind, url: t.url, label: t.label })));
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const list = on ? tasks : [];

  async function save() {
    const problem = taskListError(list);
    if (problem) return setError(problem);
    setBusy(true); setError("");
    try {
      const r = await updateEntryTasks(competitionId, list);
      setSaved(r.status === "pending" ? "Sent to RYVO for review. You’ll get a notification when they’re approved." : r.status === "approved" ? "Saved and approved. Players can join now." : "Entry tasks removed. Players can join straight away.");
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Your tasks weren’t saved."); }
    finally { setBusy(false); }
  }

  return (
    <dialog ref={ref} className="wl-sheet ce-sheet et-sheet" aria-labelledby="et-sheet-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="wl-sheet-body ce-body">
        <h2 id="et-sheet-title">{saved ? "Tasks saved" : "Entry tasks"}</h2>
        {saved ? <>
          <p className="ce-intro">{saved}</p>
          <form method="dialog"><button className="wl-sheet-primary">Done</button></form>
        </> : <>
          {c.tasksStatus === "rejected" && c.tasksNote && <p className="et-note"><b>RYVO asked for a change</b>{c.tasksNote}</p>}
          <p className="ce-intro">You can change the tasks until the first player joins.</p>
          <EntryTasksEditor enabled={on} onEnabled={setOn} tasks={tasks} onChange={setTasks} admin={admin} />
          {error && <p className="lc-error" role="alert">{error}</p>}
          <button className="wl-sheet-primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : admin || !list.length ? "Save tasks" : "Send for review"}</button>
          <form method="dialog"><button className="wl-sheet-secondary">Cancel</button></form>
        </>}
      </div>
    </dialog>
  );
}

/* ---------- Admin: check creators' tasks before players can join ---------- */

export function useEntryTaskCount(enabled: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () => { if (document.visibilityState === "visible") entryTaskCount().then((r) => { if (active) setN(r.pending); }).catch(() => {}); };
    load();
    const t = setInterval(load, 60000);
    return () => { active = false; clearInterval(t); };
  }, [enabled]);
  return n;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });

export function EntryTasksAdmin() {
  const [data, setData] = useState<{ pending: QueueItem[]; recent: RecentItem[] } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const load = () => entryTaskQueue().then((d) => { if (active) setData(d); }).catch((e: Error) => { if (active) setError(e.message); });
    void load();
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30000);
    return () => { active = false; clearInterval(t); };
  }, [revision]);

  async function decide(item: QueueItem, decision: "approve" | "reject") {
    const note = (notes[item.id] ?? "").trim();
    if (decision === "reject" && !note) return setError(`Tell the creator of ${item.title} what to change.`);
    setBusy(item.id); setError(""); setDone("");
    try {
      await reviewEntryTasks(item.id, decision, note, item.version);
      setDone(decision === "approve" ? `${item.title} is open: players can join by doing its tasks.` : `Sent back to @${item.creator} with your note.`);
      setRevision((r) => r + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "That didn’t work."); setRevision((r) => r + 1); }
    finally { setBusy(""); }
  }

  return (
    <section className="ops-panel et-admin" aria-labelledby="et-admin-title">
      <div className="et-admin-head">
        <div><h2 id="et-admin-title">Free competition entry tasks</h2>
          <p className="ops-context">Creators’ X tasks wait here. Open each link and check it’s a real, appropriate account or post. Players can join only after you approve.</p></div>
        <span className={`et-admin-count${data?.pending.length ? " is-alert" : ""}`}><b>{data?.pending.length ?? "…"}</b><small>to check</small></span>
      </div>
      {error && <p className="lc-error" role="alert">{error}</p>}
      {done && <p className="up-done" role="status">{done}</p>}
      {!data ? <p className="ops-context">Loading…</p> : data.pending.length === 0 ? (
        <div className="et-admin-empty"><Icon name="check" size={22} /><div><b>All caught up.</b><p>New entry tasks from creators will appear here, and you’ll get a notification.</p></div></div>
      ) : (
        <ul className="et-queue">
          {data.pending.map((item) => (
            <li key={`${item.id}:${item.version}`} className="et-queue-card">
              <div className="et-queue-top">
                <span className="et-queue-art"><Artwork theme={item.theme} /></span>
                <div><Link href={`/collection/${item.id}`} target="_blank"><b>{item.title}</b></Link>
                  <small>by @{item.creator} · {item.capacity.toLocaleString()} players · sent {when(item.submittedAt)}{item.version && item.version !== "1" ? ` · resubmitted (v${item.version})` : ""}</small></div>
              </div>
              <ol className="et-queue-tasks">
                {item.tasks.map((t) => (
                  <li key={t.id}><span className="et-queue-kind"><Icon name={kindOf(t.kind).icon} size={14} />{kindOf(t.kind).name}</span>
                    <span className="et-queue-label">{t.label}</span>
                    <a href={t.url} target="_blank" rel="noopener noreferrer">Check on <XMark size={11} /></a></li>
                ))}
              </ol>
              <label className="et-queue-note"><span className="sr-only">Note to the creator</span>
                <input maxLength={200} placeholder="Note to the creator (needed to send back)" value={notes[item.id] ?? ""} onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })} /></label>
              <div className="et-queue-actions">
                <button type="button" className="secondary" disabled={!!busy} onClick={() => void decide(item, "reject")}>Send back</button>
                <button type="button" className="primary" disabled={!!busy} onClick={() => void decide(item, "approve")}>{busy === item.id ? "Saving…" : "Approve tasks"}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!data?.recent.length && (
        <details className="et-recent"><summary>Recent decisions</summary>
          <ul>{data.recent.map((r) => (
            <li key={`${r.id}:${r.reviewedAt}`}><span className={`et-status is-${r.status}`}>{r.status === "approved" ? "Approved" : "Sent back"}</span>
              <b>{r.title}</b><small>{r.tasks} {r.tasks === 1 ? "task" : "tasks"} · {r.players.toLocaleString()} joined with X{r.note ? ` · “${r.note}”` : ""}</small></li>
          ))}</ul>
        </details>
      )}
    </section>
  );
}
