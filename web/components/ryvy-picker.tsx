"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/collection-art";
import { RYVY_FREE, RYVY_SHAPES, RYVY_VARIANTS, RyvyAvatar, ryvyColors, type RyvyColors, type RyvyLook, type RyvyShape } from "@/components/ryvy-avatar";
import { clearRyvy, lookOf, saveRyvy, usePlayerLook } from "@/lib/ryvy";

/* Pick a RYVY avatar. Looks 1-3 are free; 4-10, recolouring and frame shapes
   are for RYVO PRO members. The database enforces the same rules. */

const PARTS: { key: keyof RyvyColors; label: string; swatches: string[] }[] = [
  { key: "bg", label: "Background", swatches: ["#7c3aed", "#a3e635", "#f9a8d4", "#0ea5e9", "#f97316", "#111827", "#facc15", "#e9d5ff"] },
  { key: "hair", label: "Hair", swatches: ["#1c1410", "#4a2c1a", "#7c3aed", "#f472b6", "#facc15", "#38bdf8", "#f5f5f3", "#a3e635"] },
  { key: "skin", label: "Skin", swatches: ["#5c3317", "#8a4f2a", "#9a5a30", "#b06a3b", "#c27c4a", "#d9a066", "#e8b98a", "#f3d1b0"] },
  { key: "shirt", label: "Tee", swatches: ["#f5f5f3", "#1f1f1f", "#7c3aed", "#a3e635", "#ef4444", "#0ea5e9", "#f9a8d4", "#facc15"] },
  { key: "accent", label: "Coin lenses", swatches: ["#38bdf8", "#f472b6", "#a3e635", "#facc15", "#ef4444", "#7c3aed", "#f97316", "#f5f5f3"] },
];

export function RyvyPicker({ userId }: { userId: string }) {
  const me = usePlayerLook(userId);
  const current = lookOf(me);
  const pro = !!me?.pro;
  const [draft, setDraft] = useState<RyvyLook | null>(null);
  const [part, setPart] = useState<keyof RyvyColors>("bg");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const look: RyvyLook = draft ?? current ?? { variant: 1, colors: null, shape: "circle" };
  const locked = (v: number) => v > RYVY_FREE && !pro;
  const colors = ryvyColors(look);
  const custom = !!look.colors && Object.keys(look.colors).length > 0;
  const changed = !current || current.variant !== look.variant || JSON.stringify(current.colors ?? null) !== JSON.stringify(look.colors ?? null) || (current.shape ?? "circle") !== (look.shape ?? "circle");

  async function run(task: () => Promise<void>, done: string) {
    setBusy(true); setError(""); setNotice("");
    try { await task(); setDraft(null); setNotice(done); } catch (e) { setError(e instanceof Error ? e.message : "That didn’t save."); } finally { setBusy(false); }
  }

  return (
    <section className="ryvy-picker" aria-labelledby="ryvy-picker-title">
      <div className="ryvy-picker-head">
        <div><h2 id="ryvy-picker-title">RYVY avatars</h2><p>Use the RYVO mascot as your profile picture. {pro ? "As a PRO member, every look and colour is yours." : `${RYVY_FREE} looks are free; 7 more come with RYVO PRO.`}</p></div>
        <span className="ryvy-picker-preview"><RyvyAvatar look={look} size={96} title={`RYVY ${RYVY_VARIANTS[look.variant - 1].name}`} /></span>
      </div>

      <div className="ryvy-grid" role="radiogroup" aria-label="RYVY looks">
        {RYVY_VARIANTS.map((v, i) => {
          const n = i + 1, on = look.variant === n;
          return (
            <button type="button" key={v.name} role="radio" aria-checked={on} className={`ryvy-tile${on ? " is-on" : ""}${locked(n) ? " is-locked" : ""}`}
              onClick={() => { setError(""); setNotice(""); if (locked(n)) { setError("That look comes with RYVO PRO."); return; } setDraft({ variant: n, colors: pro ? look.colors : null, shape: pro ? look.shape : "circle" }); }}>
              <RyvyAvatar look={{ variant: n, colors: pro && on ? look.colors : null, shape: pro && on ? look.shape : "circle" }} size={58} />
              <span>{v.name}</span>
              {n > RYVY_FREE && <i className="ryvy-tile-pro">PRO</i>}
            </button>
          );
        })}
      </div>

      {pro ? (
        <div className="ryvy-editor">
          <div className="ryvy-editor-row" role="radiogroup" aria-label="Frame shape">
            <b>Shape</b>
            <div className="ryvy-chips">{RYVY_SHAPES.map((s) => (
              <button type="button" key={s.id} role="radio" aria-checked={(look.shape ?? "circle") === s.id} className={(look.shape ?? "circle") === s.id ? "is-on" : ""}
                onClick={() => setDraft({ ...look, shape: s.id as RyvyShape })}>{s.label}</button>))}</div>
          </div>
          <div className="ryvy-editor-row">
            <b>Colour</b>
            <div className="ryvy-chips" role="tablist" aria-label="Part to colour">{PARTS.map((p) => (
              <button type="button" role="tab" key={p.key} aria-selected={part === p.key} className={part === p.key ? "is-on" : ""} onClick={() => setPart(p.key)}>
                <i style={{ background: colors[p.key] }} aria-hidden />{p.label}</button>))}</div>
            <div className="ryvy-swatches">
              {PARTS.find((p) => p.key === part)!.swatches.map((hex) => (
                <button type="button" key={hex} className={`ryvy-swatch${colors[part] === hex ? " is-on" : ""}`} style={{ background: hex }} aria-label={`${PARTS.find((p) => p.key === part)!.label} ${hex}`}
                  onClick={() => setDraft({ ...look, colors: { ...(look.colors ?? {}), [part]: hex } })} />))}
              <label className="ryvy-swatch is-custom" title="Any colour"><input type="color" value={colors[part]} aria-label="Pick any colour"
                onChange={(e) => setDraft({ ...look, colors: { ...(look.colors ?? {}), [part]: e.target.value } })} /><Icon name="pen" size={14} /></label>
            </div>
            {custom && <button type="button" className="ryvy-reset" onClick={() => setDraft({ ...look, colors: null })}>Reset colours</button>}
          </div>
        </div>
      ) : (
        <p className="ryvy-upsell"><span className="ryvo-pro-badge">PRO</span>Unlock 7 more looks, your own colours and frame shapes. <Link className="ryvy-upsell-link" href="/pro">Get RYVO PRO</Link></p>
      )}

      <div className="ryvy-actions">
        <button type="button" className="primary" disabled={busy || !changed || locked(look.variant)} onClick={() => void run(() => saveRyvy(userId, look), "Your RYVY avatar is on your profile.")}>
          {busy ? "Saving…" : current && !changed ? "In use" : "Use this avatar"}
        </button>
        {current && <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => clearRyvy(userId), "Your photo is back on your profile.")}>Use my photo instead</button>}
      </div>
      {notice && <p className="ryvy-notice" role="status">{notice}</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}
