"use client";

import Link from "next/link";
import { useState } from "react";

import { Icon } from "@/components/collection-art";
import { deleteCompetition } from "@/lib/competition-pay";
import { entryLabel, money } from "@/lib/demo";
import type { OpsData } from "@/lib/operations";

type Row = OpsData["competitions"][number];
const usd = (micro: number) => `$${(micro / 1e6).toFixed(2)}`;

/* Admin Competitions: launch (free for admins), hide or publish, and delete any
   competition a player created. Deleting runs in ryvo_competition('delete'). */
export function AdminCompetitions({ rows, busy, run }: { rows: Row[]; busy: boolean; run: (action: string, payload: Record<string, unknown>) => Promise<boolean> }) {
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"all" | "players" | "official" | "deleted">("all");
  const [confirm, setConfirm] = useState<Row | null>(null);
  const [refund, setRefund] = useState(true);
  const [reason, setReason] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const deleted = (r: Row) => r.definition.status === "deleted";
  const visible = rows
    .filter((r) => (r.definition.title ?? r.id).toLowerCase().includes(query.trim().toLowerCase()))
    .filter((r) => show === "all" ? !deleted(r) : show === "deleted" ? deleted(r) : show === "official" ? !!r.definition.official && !deleted(r) : !r.definition.official && !deleted(r));
  const paidPlayers = (r: Row) => ((r.definition.fee ?? 0) > 0 ? r.definition.joined ?? 0 : 0);

  function ask(r: Row) { setConfirm(r); setRefund(true); setReason(""); setError(""); setDone(""); }

  async function remove() {
    if (!confirm) return;
    setWorking(true); setError("");
    try {
      const r = await deleteCompetition(confirm.id, refund, reason.trim());
      setDone(`${confirm.definition.title ?? "The competition"} was deleted.${r.players ? ` ${usd(r.refundedMicro)} went back to ${r.players} ${r.players === 1 ? "player" : "players"}' RYVO Wallets.` : ""}${r.sponsorRefundMicro ? ` The ${usd(r.sponsorRefundMicro)} sponsored prize went back to the creator.` : ""}`);
      setConfirm(null);
      await run("workspace", {});
    } catch (e) { setError(e instanceof Error ? e.message : "The competition wasn’t deleted."); }
    finally { setWorking(false); }
  }

  return (
    <>
      <div className="ops-toolbar">
        <label className="ops-search"><Icon name="search" size={18} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search competitions" aria-label="Search competitions" /></label>
        <Link className="primary" href="/create">Launch a competition <Icon name="arrow" /></Link>
      </div>
      <div className="ops-chip-row" role="group" aria-label="Show">
        {([["all", "All"], ["players", "By players"], ["official", "By RYVO"], ["deleted", "Deleted"]] as const).map(([key, label]) => (
          <button key={key} type="button" className={`ops-chip${show === key ? " is-on" : ""}`} aria-pressed={show === key} onClick={() => setShow(key)}>{label}</button>
        ))}
      </div>
      <p className="ops-context">Admins launch from the Create page without a launch fee, and can make entry free and reward the winners. Hiding a competition keeps it intact. Deleting removes it for good: open checkouts close, listings are cancelled, paid entries are refunded to players’ RYVO Wallets and any unwon sponsored prize goes back to the creator.</p>
      {done && <div className="ops-success" role="status"><Icon name="check" size={18} />{done}<button aria-label="Dismiss update" onClick={() => setDone("")}>×</button></div>}

      {confirm && (
        <section className="ops-panel ops-delete" role="alertdialog" aria-labelledby="ops-delete-title">
          <h2 id="ops-delete-title">Delete {confirm.definition.title ?? confirm.id}?</h2>
          <p className="ops-context">Players won’t see it again and it can’t be published again. {confirm.definition.joined ? `${confirm.definition.joined.toLocaleString()} ${confirm.definition.joined === 1 ? "player has" : "players have"} joined.` : "Nobody has joined yet."}</p>
          <div className="ops-form">
            <label>Reason · shown in the audit trail<input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: copied artwork" /></label>
            {paidPlayers(confirm) > 0 && (
              <label className="ops-checkbox"><input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} />
                <span>Refund the {paidPlayers(confirm).toLocaleString()} paid {paidPlayers(confirm) === 1 ? "entry" : "entries"} ({money((confirm.definition.fee ?? 0) * paidPlayers(confirm))}) to RYVO Wallets</span></label>
            )}
          </div>
          {error && <p className="lc-error" role="alert">{error}</p>}
          <div className="ops-review-actions">
            <button className="secondary" disabled={working} onClick={() => setConfirm(null)}>Keep it</button>
            <button className="primary ops-danger" disabled={working || busy} onClick={() => void remove()}>{working ? "Deleting…" : "Delete competition"}</button>
          </div>
        </section>
      )}

      <div className="ops-table-wrap">
        <table>
          <thead><tr><th>Competition</th><th>Entry</th><th>Registration</th><th>Prize pool</th><th>Visibility</th><th>Actions</th></tr></thead>
          <tbody>
            {visible.map((c) => (
              <tr key={c.id}>
                <td><b>{c.definition.title ?? c.id}</b><small>{c.definition.official ? "By RYVO" : "By a player"}{c.definition.slug ? ` · /${c.definition.slug}` : ""}</small></td>
                <td>{entryLabel(c.definition.fee ?? 0)}</td>
                <td>{c.definition.joined ?? 0} / {c.definition.capacity ?? 0}</td>
                <td>{money(c.definition.prize ?? 0)}{(c.definition.sponsorMicro ?? 0) > 0 && <small>{usd(c.definition.sponsorMicro ?? 0)} {c.definition.official ? "RYVO reward" : "sponsored"}</small>}</td>
                <td><span className={`ops-status status-${deleted(c) ? "rejected" : c.published ? "published" : "hidden"}`}>{deleted(c) ? "Deleted" : c.published ? "Published" : "Hidden"}</span></td>
                <td>{deleted(c) ? <small>{c.definition.deleteReason ?? "Deleted by an admin"}</small> : (
                  <div className="ops-row-actions">
                    <button className="secondary" disabled={busy} onClick={() => void run("moderate-competition", { id: c.id, published: !c.published })}>{c.published ? "Hide" : "Publish"}</button>
                    <button className="secondary ops-danger" disabled={busy || working} onClick={() => ask(c)} aria-label={`Delete ${c.definition.title ?? c.id}`}>Delete</button>
                  </div>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && <div className="ops-empty"><span><Icon name="boards" size={24} /></span><h2>{show === "deleted" ? "Nothing deleted." : "The next competition starts with a creator."}</h2><p>{show === "deleted" ? "Deleted competitions are listed here with the reason." : "Competitions will appear here for visibility management."}</p></div>}
    </>
  );
}
