"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { storedArtworkUrl } from "@/components/collection-art";
import { competitionEdit, competitionRules, type EditFields, type EditQuote } from "@/lib/competition-edit";
import { money, type Competition } from "@/lib/demo";
import { supabase } from "@/lib/supabase";

export const ART_MAX_BYTES = 8 * 1024 * 1024;
export const ART_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export type ArtImage = { path: string; preview: string };

/** Puts an image in the creator's own folder of the competition-art bucket. */
async function uploadArt(file: File): Promise<ArtImage> {
  const ext = ART_TYPES[file.type];
  if (!ext) throw Error("Use a JPG, PNG or WebP image.");
  if (file.size > ART_MAX_BYTES) throw Error("Images can be up to 8 MB.");
  const { data } = await supabase().auth.getUser();
  if (!data.user) throw Error("Sign in again to upload artwork.");
  const path = `${data.user.id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase().storage.from("competition-art").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw Error("That image could not be uploaded. Check your connection and try again.");
  return { path, preview: URL.createObjectURL(file) };
}

const storedPath = (key?: string) => key && /^[0-9a-f-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key) ? { path: key, preview: storedArtworkUrl(key) } : null;

const usd = (micro: number) => `$${(Math.abs(micro) / 1e6).toFixed(2)}`;
const credit = (n: number) => `${n.toLocaleString()} r/`;

/**
 * Edit a competition you created. Until the first player joins, everything can
 * change. After that the entry fee, players and winner slots are locked so
 * everyone plays by the same rules; the title, story and artwork stay editable
 * (the artwork until the draws start).
 */
export function CompetitionEditSheet({ id, competition: c, feeOptions, onClose, onSaved }: {
  id: string; competition: Competition & { description?: string }; feeOptions: number[]; onClose: () => void; onSaved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(c.title);
  const [story, setStory] = useState(c.description ?? "");
  const [feePick, setFee] = useState(c.fee);
  const [custom, setCustom] = useState(false);
  const [customText, setCustomText] = useState("");
  const customCents = /^\d{1,4}(\.\d{0,2})?$/.test(customText.trim()) ? Math.round(Number(customText.trim()) * 100) : 0;
  const fee = custom ? customCents : feePick;
  const [capacityText, setCapacityText] = useState(String(c.capacity));
  const [winnersText, setWinnersText] = useState(String(c.winners));
  const [result, setResult] = useState<{ key: string; quote?: EditQuote; error?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState<EditQuote | null>(null);
  const [artwork, setArtwork] = useState<ArtImage | null>(null);
  const [cover, setCover] = useState<ArtImage | null>(null);
  const [uploading, setUploading] = useState<"" | "artwork" | "cover">("");
  const [uploadError, setUploadError] = useState("");
  const currentArt = storedPath(c.artworkKey);
  const currentCover = storedPath(c.coverKey) ?? currentArt;

  const capacity = Number(capacityText) || 0;
  const winners = Number(winnersText) || 0;
  // The server is the judge; these only decide which fields to show before the first quote.
  const locked = result?.quote?.locked ?? (c.status !== "open" || c.joined > 0);
  const artLocked = result?.quote?.artLocked ?? c.status !== "open";
  const fields: EditFields = {
    title: title.trim(), description: story.trim(),
    ...(locked ? {} : { fee, capacity, winners }),
    ...(artwork ? { artworkPath: artwork.path } : {}),
    ...(cover ? { coverPath: cover.path } : {}),
  };
  const key = JSON.stringify(fields);
  const fees = Array.from(new Set([0, ...feeOptions, c.fee])).sort((a, b) => a - b);
  const localError =
    fields.title.length < 3 ? "Use a title of at least 3 characters." :
    fields.description.length < 20 ? "Use a story of at least 20 characters." :
    locked ? "" :
    custom && (customCents < 100 || customCents > 100_000) ? "Type an entry fee from $1 to $1,000, or pick Free." :
    capacity < 2 || capacity > 10000 ? "Enter 2 to 10,000 players." :
    winners < 1 || winners > capacity ? `Enter 1 to ${capacity.toLocaleString()} winner slots.` : "";

  // Close on unmount or when Next hides this page in the background: an open modal
  // dialog would otherwise keep the next page from taking any taps.
  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);

  // Price the edit as the creator types (after a short pause).
  useEffect(() => {
    if (localError) return;
    let active = true;
    const timer = setTimeout(() => {
      competitionEdit("quote", { competitionId: id, ...fields })
        .then((quote) => { if (active) setResult({ key, quote }); })
        .catch((e) => { if (active) setResult({ key, error: e instanceof Error ? e.message : "Couldn’t price this edit." }); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key captures every field.
  }, [id, key, localError]);

  const current = result?.key === key ? result : null;
  const q = current?.quote;
  const short = q && q.allowed && q.changed && (q.creditFee > q.credits ? "credits" : q.deltaMicro > q.walletMicro ? "wallet" : "");
  const canSave = !localError && !!q && q.allowed && q.changed && !short && !saving && !uploading;

  async function pick(file: File | undefined, kind: "artwork" | "cover") {
    if (!file) return;
    setUploadError(""); setUploading(kind);
    try { const image = await uploadArt(file); if (kind === "artwork") setArtwork(image); else setCover(image); }
    catch (e) { setUploadError(e instanceof Error ? e.message : "That image could not be uploaded."); }
    finally { setUploading(""); }
  }

  async function save() {
    if (!q || !canSave) return;
    setSaving(true); setSaveError("");
    try {
      const r = await competitionEdit("apply", { competitionId: id, ...fields, expectedCredits: q.creditFee, expectedDeltaMicro: q.deltaMicro });
      setSaved(r); onSaved();
    } catch (e) { setSaveError(e instanceof Error ? e.message : "Your edit wasn’t saved."); }
    finally { setSaving(false); }
  }

  return (
    <dialog ref={ref} className="wl-sheet ce-sheet" aria-labelledby="ce-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="wl-sheet-body ce-body">
        <h2 id="ce-title">{saved ? "Competition updated" : "Edit competition"}</h2>
        {saved ? (
          <>
            <p className="ce-intro">Players now see the new details. {saved.creditFee > 0 ? `${credit(saved.creditFee)} was taken from your RYVO Credit.` : saved.pro ? "This edit was free with RYVO PRO." : ""}
              {saved.deltaMicro < 0 ? ` ${usd(saved.deltaMicro)} of your launch fee went back to your RYVO Wallet.` : saved.deltaMicro > 0 ? ` ${usd(saved.deltaMicro)} extra launch fee was taken from your RYVO Wallet.` : ""}</p>
            <form method="dialog"><button className="wl-sheet-primary">Done</button></form>
          </>
        ) : (
          <>
            <p className="ce-intro">{!locked ? "You can change everything until the first player joins. After that, the entry fee, players and winner slots are locked so everyone plays by the same rules."
              : artLocked ? "The draws have started, so only the title and story can change."
              : "Players have joined, so the entry fee, players and winner slots are locked. You can still change the title, story and artwork."}</p>
            <label className="lc-field">Title<input maxLength={70} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label className="lc-field">Story<textarea maxLength={1200} value={story} onChange={(e) => setStory(e.target.value)} /></label>
            {!artLocked && (
              <div className="lc-uploads">
                <UploadTile label="Artwork" note="Split into the pieces players collect" image={artwork ?? currentArt} busy={uploading === "artwork"} onFile={(f) => void pick(f, "artwork")} disabled={!!uploading || saving} />
                <UploadTile label="Cover · optional" note="Shown on competition cards. Defaults to your artwork." image={cover ?? artwork ?? currentCover} busy={uploading === "cover"} onFile={(f) => void pick(f, "cover")} disabled={!!uploading || saving} />
              </div>
            )}
            {uploadError && <p className="lc-error" role="alert">{uploadError}</p>}
            {locked ? (
              <div className="ce-locked" aria-label="Locked rules">
                <span><small>Entry</small>{c.fee ? money(c.fee) : "Free"}</span>
                <span><small>Players</small>{c.capacity.toLocaleString()}</span>
                <span><small>Winner slots</small>{c.winners.toLocaleString()}</span>
              </div>
            ) : (<>
            <fieldset className="lc-choice ce-fees">
              <legend>Entry fee</legend>
              {fees.map((v) => (
                <label key={v} className={!custom && fee === v ? "is-on" : ""}><input type="radio" name="ce-fee" checked={!custom && fee === v} onChange={() => { setCustom(false); setFee(v); }} /><b>{v ? money(v) : "Free"}</b><span>{v ? `${(v * 10).toLocaleString()} r/` : "No entry fee"}</span></label>
              ))}
              <label className={custom ? "is-on" : ""}><input type="radio" name="ce-fee" checked={custom} onChange={() => setCustom(true)} /><b>Custom</b><span>Your price</span></label>
            </fieldset>
            {custom && (
              <label className="lc-field">Your entry fee
                <span className="lc-money-input"><i aria-hidden="true">$</i><input type="text" inputMode="decimal" autoComplete="off" maxLength={7} autoFocus placeholder="1.00 – 1,000" value={customText}
                  onChange={(e) => setCustomText(e.target.value.replace(/[^\d.]/g, ""))} /><small>USDC</small></span>
              </label>
            )}
            <div className="lc-pair">
              <label className="lc-field">Players<input inputMode="numeric" maxLength={5} value={capacityText} onChange={(e) => setCapacityText(e.target.value.replace(/\D/g, ""))} /></label>
              <label className="lc-field">Winner slots<input inputMode="numeric" maxLength={5} value={winnersText} onChange={(e) => setWinnersText(e.target.value.replace(/\D/g, ""))} /></label>
            </div>
            </>)}

            <div className="ce-cost" aria-live="polite">
              {localError ? <p className="ce-warn">{localError}</p>
                : current?.error ? <p className="lc-error" role="alert">{current.error}</p>
                : !q ? <p className="ce-muted">Working out the cost…</p>
                : !q.allowed ? <p className="ce-warn">{q.reason}</p>
                : (
                  <>
                    <div><span>Edit fee</span><b>{q.creditFee === 0 ? "Free" : credit(q.creditFee)}</b></div>
                    <small>{q.pro ? (q.creditFee === 0 ? `RYVO PRO · ${q.freeLeft} of ${q.proFreeEdits} free edits left on this competition` : `You’ve used your ${q.proFreeEdits} free RYVO PRO edits here`) : `You have ${credit(q.credits)}`}</small>
                    {q.deltaMicro !== 0 && (
                      <>
                        <div><span>Launch fee</span><b>{usd(q.oldLaunchMicro)} → {usd(q.newLaunchMicro)}</b></div>
                        <small>{q.deltaMicro < 0 ? `${usd(q.deltaMicro)} goes back to your RYVO Wallet` : `${usd(q.deltaMicro)} more from your RYVO Wallet · you have ${usd(q.walletMicro)}`}</small>
                      </>
                    )}
                    {!locked && <div><span>New prize pool</span><b>{money(q.prize)}</b></div>}
                    {short === "credits" && <p className="ce-warn">You need {credit(q.creditFee - q.credits)} more RYVO Credit. <Link href="/wallet">Swap USDC for credit</Link></p>}
                    {short === "wallet" && <p className="ce-warn">Add {usd(q.deltaMicro - q.walletMicro)} to your RYVO Wallet first. <Link href="/wallet">Open wallet</Link></p>}
                    {!q.pro && !q.official && <p className="ce-muted">Edits are free with <Link href="/pro">RYVO PRO</Link>.</p>}
                  </>
                )}
            </div>
            {saveError && <p className="lc-error" role="alert">{saveError}</p>}
            <button className="wl-sheet-primary" disabled={!canSave} onClick={() => void save()}>
              {saving ? "Saving…" : q && !q.changed ? "No changes yet" : q && q.creditFee > 0 ? `Save for ${credit(q.creditFee)}` : "Save changes"}
            </button>
            <form method="dialog"><button className="wl-sheet-secondary">Cancel</button></form>
          </>
        )}
      </div>
    </dialog>
  );
}

export function UploadTile({ label, note, image, busy, disabled, onFile }: { label: string; note: string; image: ArtImage | null; busy: boolean; disabled: boolean; onFile: (f: File | undefined) => void }) {
  return (
    <label className={`lc-upload${image ? " has-image" : ""}${busy ? " is-busy" : ""}`}>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image.preview} alt="" />
      ) : (
        <span className="lc-upload-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M12 16V5m0 0-4 4m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
      )}
      <span className="lc-upload-copy"><b>{busy ? "Uploading…" : image ? `Change ${label.split(" ")[0].toLowerCase()}` : label}</b><small>{note}</small></span>
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} aria-label={`Upload ${label}`} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
    </label>
  );
}

const PRESET_FEES = [100, 200, 300, 500, 1000, 2000, 5000];

/** Admin: which entry fees creators can pick, the edit fee and free RYVO PRO edits. */
export function CompetitionRulesPanel() {
  const [rules, setRules] = useState<{ feeOptions: number[]; editFeeCredits: number; proFreeEdits: number } | null>(null);
  const [fees, setFees] = useState<number[] | null>(null);
  const [editFee, setEditFee] = useState("");
  const [free, setFree] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    competitionRules()
      .then((r) => { if (active) setRules(r); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Couldn’t load the competition rules."); });
    return () => { active = false; };
  }, []);

  if (!rules) return <section className="ops-panel"><h2>Competition rules</h2><p className="ops-context">{error || "Loading…"}</p></section>;
  const picked = fees ?? rules.feeOptions;
  const editValue = editFee === "" ? String(rules.editFeeCredits) : editFee;
  const freeValue = free === "" ? String(rules.proFreeEdits) : free;
  const choices = Array.from(new Set([...PRESET_FEES, ...rules.feeOptions])).sort((a, b) => a - b);
  const valid = picked.length >= 1 && picked.length <= 8 && /^\d{1,7}$/.test(editValue) && /^\d{1,2}$/.test(freeValue) && Number(freeValue) <= 20 && Number(editValue) <= 1_000_000;
  const toggle = (v: number) => { setStatus(""); setFees(picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v].sort((a, b) => a - b)); };

  async function save() {
    setSaving(true); setError(""); setStatus("");
    try {
      const r = await competitionEdit<typeof rules>("settings", { feeOptions: picked, editFeeCredits: Number(editValue), proFreeEdits: Number(freeValue) });
      setRules(r); setFees(null); setEditFee(""); setFree(""); setStatus("Saved");
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t save the rules."); }
    finally { setSaving(false); }
  }

  return (
    <section className="ops-panel ce-rules" aria-labelledby="ce-rules-title">
      <h2 id="ce-rules-title">Competition rules</h2>
      <p className="ops-context">Entry fees creators can choose when they launch or edit. Competitions keep their current fee if you remove it here.</p>
      <form className="econ-settings" onSubmit={(e) => { e.preventDefault(); if (valid) void save(); }}>
        <fieldset className="lc-choice ce-fees">
          <legend>Entry fees on offer</legend>
          {choices.map((v) => (
            <label key={v} className={picked.includes(v) ? "is-on" : ""}><input type="checkbox" checked={picked.includes(v)} onChange={() => toggle(v)} /><b>{v ? money(v) : "Free"}</b><span>{v ? `${(v * 10).toLocaleString()} r/` : "No entry fee"}</span></label>
          ))}
        </fieldset>
        <label className="lc-field">Edit fee (RYVO Credit)
          <input inputMode="numeric" value={editValue} onChange={(e) => { setStatus(""); setEditFee(e.target.value.replace(/\D/g, "")); }} />
          <small>What creators without RYVO PRO pay for each edit.</small>
        </label>
        <label className="lc-field">Free edits for RYVO PRO (per competition)
          <input inputMode="numeric" value={freeValue} onChange={(e) => { setStatus(""); setFree(e.target.value.replace(/\D/g, "")); }} />
          <small>After these, PRO creators pay the normal edit fee.</small>
        </label>
        {picked.length === 0 && <p className="ce-warn">Offer at least one entry fee.</p>}
        {error && <p className="lc-error" role="alert">{error}</p>}
        <button className="primary" disabled={!valid || saving}>{saving ? "Saving…" : status || "Save rules"}</button>
      </form>
    </section>
  );
}
