"use client";

import Link from "next/link";
import { useState } from "react";

import { Icon } from "@/components/collection-art";
import { deleteCompetition, setUniversalMultiplier } from "@/lib/competition-pay";
import { useCompetitionRules } from "@/lib/competition-edit";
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
  const [savedAt, setSavedAt] = useState("");
  const rules = useCompetitionRules(savedAt);
  const [multText, setMultText] = useState<string | null>(null);
  const mult = multText ?? String(rules.universalMultiplier ?? 2);
  const multValue = Number(mult);
  const multOk = /^\d{1,2}(\.\d{1,2})?$/.test(mult) && multValue >= 1 && multValue <= 10;
  const [multBusy, setMultBusy] = useState(false);

  async function saveMultiplier() {
    if (!multOk) return;
    setMultBusy(true); setError(""); setDone("");
    try { await setUniversalMultiplier(multValue); setMultText(null); setSavedAt(String(Date.now())); setDone(`Sealed Universal pieces now cost the entry credit ÷ pieces × ${multValue}.`); }
    catch (e) { setError(e instanceof Error ? e.message : "The price wasn’t saved."); }
    finally { setMultBusy(false); }
  }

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
      <section className="ops-panel ops-universal-price" aria-labelledby="ops-up-title">
        <div>
          <h2 id="ops-up-title">Universal pieces for RYVO Credit</h2>
          <p className="ops-context">In paid competitions, players can buy a sealed piece that opens as a random copy from what’s left. Price = the entry’s RYVO Credit ÷ pieces × this multiplier. Example: a $10 entry with 20 pieces gives 10,000 r/ ÷ 20 = 500 r/, × {multOk ? multValue : "?"} = {multOk ? Math.ceil(500 * multValue).toLocaleString() : "—"} r/.</p>
        </div>
        <div className="ops-form ops-inline-form">
          <label>Multiplier · 1 to 10<input inputMode="decimal" maxLength={5} value={mult} onChange={(e) => setMultText(e.target.value.replace(/[^\d.]/g, ""))} aria-invalid={!multOk} /></label>
          <button className="primary" disabled={!multOk || multBusy || multValue === rules.universalMultiplier} onClick={() => void saveMultiplier()}>{multBusy ? "Saving…" : "Save price"}</button>
        </div>
      </section>
      {done && <div className="ops-success" role="status"><Icon name="check" size={18} />{done}<button aria-label="Dismiss update" onClick={() => setDone("")}><Icon name="close" size={16} /></button></div>}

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
