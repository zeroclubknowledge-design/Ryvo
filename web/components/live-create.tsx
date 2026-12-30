"use client";

import { freeThird } from "@/lib/free-draws";
import { useWallet } from "@solana/wallet-adapter-react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Artwork, Icon, storedArtworkUrl } from "@/components/collection-art";
import { WalletConnectOptions } from "@/components/wallet-page";
import { MerchantPay, PayMethodTabs, type PayMethod } from "@/components/merchant-pay";
import { RyvoWalletPay } from "@/components/ryvo-wallet-pay";
import { adminLaunch, payCompetition, resumeCompetitionPayment, stageLabel, type LaunchDraft, type PayStage } from "@/lib/competition-pay";
import { entryLabel, fragmentLayout, money, type Competition } from "@/lib/demo";
import { MAX_ARTWORKS, pieceCopies } from "@/lib/artworks";
import { EntryTasksEditor, EntryTasksSheet, EntryTasksStatus } from "@/components/entry-tasks";
import { taskListError, type EntryTaskInput } from "@/lib/entry-tasks";
import { useEconomics } from "@/lib/use-economics";
import { entrySplit } from "@/lib/economics";
import { CREATOR_SHARE, launchFeeBreakdown } from "@/lib/launch-fee";
import { shortAddress } from "@/lib/solana-config";
import { TitleIdeas } from "@/components/motion/title-ideas";
import { TelegramGroup } from "@/components/telegram-group";
import { supabase } from "@/lib/supabase";
import { useCompetitionRules } from "@/lib/competition-edit";
import { ART_MAX_BYTES as MAX_BYTES, ART_TYPES as TYPES, CompetitionEditSheet, UploadTile, type ArtImage as Image } from "@/components/competition-edit";

type Mine = { id: string; definition: Competition; created_at: string };

/* An unfinished launch is saved per account, so leaving the app never loses it. */
type Draft = {
  step: number; title: string; story: string; total: number; capacity: number; winners: number; fee: number; prizePerWinner?: string;
  customFee?: string; joinCredits?: string; tasksOn?: boolean; entryTasks?: EntryTaskInput[];
  artworkPath: string | null; artworkPaths?: string[]; coverPath: string | null; competitionId: string; savedAt: number;
};
const DRAFT_TTL = 7 * 24 * 60 * 60 * 1000;
const draftKey = (uid: string) => `ryvo-create-draft:${uid}`;
function readDraft(uid: string | undefined): Draft | null {
  if (!uid || typeof window === "undefined") return null;
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey(uid)) || "null") as Draft | null;
    return draft && Date.now() - draft.savedAt < DRAFT_TTL && /^custom-[a-f0-9-]{36}$/.test(draft.competitionId) ? draft : null;
  } catch {
    return null;
  }
}
const clearDraft = (uid: string) => { try { localStorage.removeItem(draftKey(uid)); } catch { /* storage blocked */ } };
const restoredImage = (path: string | null | undefined): Image | null => (path ? { path, preview: storedArtworkUrl(path) } : null);

const noop = () => () => {};

export function LiveCreate({ user, artist, onLaunched }: { user: User | null; artist: string; onLaunched: () => void }) {
  // The draft lives in this browser, so restore it only after hydration; the
  // server and the first client render both start from a blank form.
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  return (
    <CreateFlow
      key={`${hydrated ? "restored" : "initial"}:${user?.id ?? "signed-out"}`}
      restore={hydrated} user={user} artist={artist} onLaunched={onLaunched}
    />
  );
}

function CreateFlow({ user, artist, onLaunched, restore }: { user: User | null; artist: string; onLaunched: () => void; restore: boolean }) {
  const {publicKey,signTransaction,sendTransaction, connected}=useWallet();
  const [method, setMethod] = useState<PayMethod>("ryvo");
  const [saved] = useState(() => (restore ? readDraft(user?.id) : null));
  const [step, setStep] = useState(() => Math.min(2, Math.max(0, saved?.step ?? 0)));
  // 1 to 3 artworks, each split into the same number of pieces. Finishing any one of them wins.
  const [artworks, setArtworks] = useState<Image[]>(() =>
    (saved?.artworkPaths?.length ? saved.artworkPaths : saved?.artworkPath ? [saved.artworkPath] : []).slice(0, MAX_ARTWORKS).map((path) => restoredImage(path)!));
  const artwork = artworks[0] ?? null;
  const [cover, setCover] = useState<Image | null>(() => restoredImage(saved?.coverPath));
  const [uploading, setUploading] = useState<"" | "cover" | `artwork-${number}`>("");
  const [title, setTitle] = useState(saved?.title ?? "");
  const titleField = useRef<HTMLInputElement>(null);
  const [story, setStory] = useState(saved?.story ?? "");
  const [total, setTotal] = useState(saved?.total ?? 12);
  // Number boxes hold what was typed (even empty) and are checked on Continue.
  const [capacityText, setCapacityText] = useState(String(saved?.capacity ?? 100));
  const [winnersText, setWinnersText] = useState(String(saved?.winners ?? 10));
  const capacity = Number(capacityText) || 0;
  const winners = Number(winnersText) || 0;
  const [feePick, setFee] = useState(saved?.fee ?? 1000);
  // Entry fees on offer are set by the admin; a saved pick that's no longer offered falls back to one that is.
  // Free entry (0) is always on offer.
  const rules = useCompetitionRules(user?.id);
  const admin = !!rules.admin;
  const FEES = rules.feeOptions;
  // Or type any fee from $1 to $1,000.
  const [customText, setCustomText] = useState(saved?.customFee ?? "");
  const [custom, setCustom] = useState(!!saved?.customFee);
  const minFee = rules.customFeeMin ?? 100, maxFee = rules.customFeeMax ?? 100_000;
  const customValid = /^\d{1,4}(\.\d{0,2})?$/.test(customText.trim());
  const customCents = customValid ? Math.round(Number(customText.trim()) * 100) : 0;
  const customOk = customCents >= minFee && customCents <= maxFee;
  const fee = custom ? customCents : feePick === 0 || FEES.includes(feePick) ? feePick : FEES[Math.floor((FEES.length - 1) / 2)];
  // RYVO's free competitions hand every player starting credit (1,000 r/ by default).
  const [joinText, setJoinText] = useState(saved?.joinCredits ?? String(rules.joinCredits ?? 1000));
  const joinCredits = Number(joinText) || 0;
  // The USDC prize per winner slot: a creator's free competition needs one (they sponsor it),
  // a paid one can add a bonus, and an admin can reward winners without paying anything.
  const [prizeText, setPrizeText] = useState(saved?.prizePerWinner ?? "");
  // Free competitions: optional X tasks players do to join.
  const [tasksOn, setTasksOn] = useState(!!saved?.tasksOn);
  const [entryTasks, setEntryTasks] = useState<EntryTaskInput[]>(saved?.entryTasks ?? []);
  const [fixing, setFixing] = useState<Mine | null>(null);
  const [editing, setEditing] = useState<Mine | null>(null);
  const [editedAt, setEditedAt] = useState(0);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<PayStage | null>(null);
  const [launched, setLaunched] = useState<string | null>(null);
  const [competitionId, setCompetitionId] = useState(() => saved?.competitionId ?? `custom-${crypto.randomUUID()}`);
  const [copied, setCopied] = useState(false);
  const mine = useMine(user, `${launched}:${editedAt}`);
  // A launch paid while the app was in the background shows as done on return.
  const done = launched ?? (mine.some((m) => m.id === competitionId) ? competitionId : null);

  // A launch fee the wallet already sent (e.g. while Ryvo was in the background)
  // is finished here as soon as the page opens again.
  useEffect(() => {
    if (!user || done) return;
    let active = true;
    resumeCompetitionPayment(competitionId)
      .then((r) => (r.status === "none" ? resumeCompetitionPayment() : r))
      .then((r) => { if (active && r.status === "paid") { setLaunched(r.competitionId ?? competitionId); onLaunched(); } })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per draft and account.
  }, [user?.id, competitionId]);

  useEffect(() => {
    if (!user) return;
    if (done) { clearDraft(user.id); return; }
    if (!artwork && !title && !story) return;
    const draft: Draft = { step, title, story, total, capacity, winners, fee, prizePerWinner: prizeText, customFee: custom ? customText : "", joinCredits: joinText, tasksOn, entryTasks, artworkPath: artwork?.path ?? null, artworkPaths: artworks.map((a) => a.path), coverPath: cover?.path ?? null, competitionId, savedAt: Date.now() };
    try { localStorage.setItem(draftKey(user.id), JSON.stringify(draft)); } catch { /* storage full or blocked */ }
  }, [user, done, step, title, story, total, capacity, winners, fee, prizeText, custom, customText, joinText, tasksOn, entryTasks, artwork, artworks, cover, competitionId]);

  const projected = fee * capacity;
  const artCount = Math.max(1, artworks.length);
  const piecesInPlay = total * artCount;
  const copies = pieceCopies(capacity);
  const feeParts = launchFeeBreakdown(capacity, winners, piecesInPlay);
  const launchFee = admin ? 0 : feeParts.total;
  const prizeValid = /^\d{0,5}(\.\d{0,2})?$/.test(prizeText.trim());
  const perWinner = prizeValid ? Math.round(Number(prizeText.trim() || 0) * 100) : 0; // cents
  const minPerWinner = Math.round((rules.minPrizePerWinnerMicro ?? 1_000_000) / 10000);
  const needsSponsor = !admin && fee === 0;
  const sponsorPool = perWinner * Math.max(0, winners); // cents
  const payToday = launchFee + sponsorPool; // cents
  const {current:economics,error:economicsError}=useEconomics();
  const split = entrySplit(economics?.users??0);
  const prize = Math.round((projected * split.winners) / 100) + sponsorPool;
  const creatorEarnings = Math.round((projected * CREATOR_SHARE) / 100);
  const withTasks = fee === 0 && tasksOn;
  const rulesValid = capacity >= 2 && capacity <= 10000 && winners >= 1 && winners <= capacity;
  const layout = useMemo(() => fragmentLayout(total), [total]);

  /** kind is "cover", or the artwork slot (0–2) to fill or replace. */
  async function upload(file: File | undefined, kind: "cover" | number) {
    if (!file || !user) return;
    setError("");
    const ext = TYPES[file.type];
    if (!ext) return setError("Use a JPG, PNG or WebP image.");
    if (file.size > MAX_BYTES) return setError("Images can be up to 8 MB.");
    setUploading(kind === "cover" ? "cover" : `artwork-${kind}`);
    try {
      const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase().storage.from("competition-art").upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      const image = { path, preview: URL.createObjectURL(file) };
      if (kind === "cover") setCover(image);
      else setArtworks((list) => { const next = [...list]; next[Math.min(kind, next.length)] = image; return next.slice(0, MAX_ARTWORKS); });
    } catch {
      setError("That image could not be uploaded. Check your connection and try again.");
    } finally {
      setUploading("");
    }
  }

  function next() {
    setError("");
    if (step === 0 && (!artwork || title.trim().length < 3 || story.trim().length < 20)) {
      return setError("Add at least one artwork, a title of at least 3 characters and a story of at least 20.");
    }
    if (step === 1 && !rulesValid) {
      return setError(capacity < 2 || capacity > 10000 ? "Enter 2 to 10,000 players." : `Enter 1 to ${capacity.toLocaleString()} winner slots.`);
    }
    if (step === 1 && custom && !customOk) return setError(`Type an entry fee from ${money(minFee)} to ${money(maxFee)}, or pick Free.`);
    if (step === 1 && admin && fee === 0 && joinCredits > 100_000) return setError("Give each player up to 100,000 r/.");
    if (step === 1 && !prizeValid) return setError("Enter the prize per winner in USDC, like 5 or 2.50.");
    if (step === 1 && withTasks && !entryTasks.length) return setError("Add at least one entry task, or turn entry tasks off.");
    if (step === 1 && withTasks && taskListError(entryTasks)) return setError(taskListError(entryTasks));
    if (step === 1 && needsSponsor && perWinner < minPerWinner) {
      return setError(`Free competitions need a prize you sponsor: at least ${money(minPerWinner)} for each winner slot.`);
    }
    setStep(step + 1);
  }

  const draft: LaunchDraft | null = artwork
    ? { title: title.trim(), description: story.trim(), artist, fee, capacity, winners, creatorShare: CREATOR_SHARE, total, artworkPath: artwork.path, artworkPaths: artworks.map((a) => a.path), coverPath: (cover ?? artwork).path, prizeMicro: sponsorPool * 10000, ...(admin && fee === 0 ? { joinCredits } : {}), ...(withTasks && entryTasks.length ? { entryTasks } : {}) }
    : null;

  async function launch() {
    if (!publicKey || !signTransaction || !draft) return;
    setError("");
    try {
      const result = await payCompetition(
        { kind: "launch", competitionId, expectedMicro: payToday * 10000, draft },
        { publicKey, signTransaction, sendTransaction },
        setStage,
      );
      if (result.status === "paid") { setLaunched(result.competitionId); onLaunched(); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The launch could not be completed.");
    } finally {
      setStage(null);
    }
  }

  // Admins launch straight away: no launch fee and no payment.
  async function launchAsAdmin() {
    if (!draft) return;
    setError(""); setStage("confirming");
    try {
      const result = await adminLaunch(competitionId, draft);
      if (result.status === "paid") { setLaunched(result.competitionId); onLaunched(); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The launch could not be completed.");
    } finally {
      setStage(null);
    }
  }

  function reset() {
    if (user) clearDraft(user.id);
    setLaunched(null); setStep(0); setArtworks([]); setCover(null); setTitle(""); setStory(""); setCopied(false);
    setCompetitionId(`custom-${crypto.randomUUID()}`);
  }

  if (!user) {
    return (
      <section className="lc-gate">
        <span className="lc-gate-icon" aria-hidden="true"><Icon name="spark" size={26} /></span>
        <h2>Turn your art into the next challenge.</h2>
        <p>Sign in to upload artwork, set the rules and launch a competition players can join with USDC.</p>
        <Link className="primary" href="/signin?next=/create">Sign in to create <Icon name="arrow" /></Link>
      </section>
    );
  }

  if (done) {
    const launchedDef = mine.find((m) => m.id === done)?.definition;
    const link = `${typeof window === "undefined" ? "" : window.location.origin}/collection/${done}`;
    return (
      <section className="lc-success" aria-live="polite">
        <span className="lc-success-icon" aria-hidden="true"><Icon name="check" size={30} /></span>
        <p className="eyebrow">{admin ? "LAUNCHED" : "LAUNCH FEE PAID"}</p>
        <h2>{launchedDef?.title ?? title} is open to join.</h2>
        <p>Share it with your community. The one-month round starts when all {(launchedDef?.capacity ?? capacity).toLocaleString()} places are filled.</p>
        <TelegramGroup competitionId={done} userId={user?.id} />
        <div className="lc-success-actions">
          <Link className="primary" href={`/collection/${done}`}>View competition <Icon name="arrow" /></Link>
          <button className="lc-ghost" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* blocked */ } }}>{copied ? "Link copied" : "Copy link"}</button>
          <button className="lc-ghost" onClick={reset}>Create another</button>
        </div>
      </section>
    );
  }

  return (
    <>
      <div className="lc-layout">
        <section className="lc-editor" aria-labelledby="lc-step-title">
          <ol className="lc-steps" aria-label="Launch progress">
            {["Artwork", "Rules", "Review"].map((label, i) => (
              <li key={label} className={step === i ? "is-current" : step > i ? "is-done" : ""} aria-current={step === i ? "step" : undefined}>
                <span>{step > i ? <Icon name="check" size={14} /> : i + 1}</span>{label}
              </li>
            ))}
          </ol>

          {step === 0 && (
            <div className="lc-form">
              <h2 id="lc-step-title">Start with your artwork.</h2>
              <p className="lc-hint">Upload 1 to {MAX_ARTWORKS} artworks. Each becomes a board, and the first players to complete any one of them win.</p>
              <div className="lc-uploads">
                {Array.from({ length: Math.min(MAX_ARTWORKS, artworks.length + 1) }, (_, i) => (
                  <div key={i} className="lc-upload-slot">
                    <UploadTile label={i === 0 ? "Artwork 1" : `Artwork ${i + 1} · optional`}
                      note={i === 0 ? "Split into the pieces players collect" : artworks[i] ? "Players can win by completing this one too" : "Add another board to race for"}
                      image={artworks[i] ?? null} busy={uploading === `artwork-${i}`} onFile={(f) => void upload(f, i)} disabled={!!uploading} />
                    {i > 0 && artworks[i] && <button type="button" className="lc-upload-remove" disabled={!!uploading}
                      onClick={() => setArtworks((list) => list.filter((_, j) => j !== i))} aria-label={`Remove artwork ${i + 1}`}>Remove</button>}
                  </div>
                ))}
                <UploadTile label="Cover · optional" note="Shown on competition cards. Defaults to your first artwork." image={cover} busy={uploading === "cover"} onFile={(f) => void upload(f, "cover")} disabled={!!uploading} />
              </div>
              <TitleIdeas field={titleField} active={!title} /><label className="lc-field">Title<input ref={titleField} maxLength={70} placeholder="Give your challenge a name" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
              <label className="lc-field">The story<textarea maxLength={1200} rows={4} placeholder="Introduce the artwork and what makes this challenge worth playing…" value={story} onChange={(e) => setStory(e.target.value)} /><small>{story.trim().length < 20 ? `${20 - story.trim().length} more characters needed` : `${story.length} / 1,200`}</small></label>
            </div>
          )}

          {step === 1 && (
            <div className="lc-form">
              <h2 id="lc-step-title">Set the rules.</h2>
              <p className="lc-hint">You can’t change these after launch.</p>
              <label className="lc-field">
                <span className="lc-field-row">{artCount > 1 ? "Pieces per artwork" : "Pieces"}<b>{total}</b></span>
                <input type="range" min={10} max={50} step={1} value={total} onChange={(e) => setTotal(Number(e.target.value))} aria-label={artCount > 1 ? "Pieces per artwork" : "Number of pieces"} />
                <small>{artCount > 1 ? `${artCount} artworks × ${total} pieces = ${piecesInPlay} pieces. ` : "More pieces make a longer race. "}Each piece has {capacity >= 2 ? copies.toLocaleString() : "—"} {copies === 1 ? "copy" : "copies"}, enough for half the players, so not everyone can finish.</small>
              </label>
              <div className="lc-pair">
                <label className="lc-field">Players<input type="text" inputMode="numeric" autoComplete="off" placeholder="2–10,000" maxLength={5} value={capacityText} onChange={(e) => setCapacityText(e.target.value.replace(/\D/g, ""))} aria-invalid={capacityText !== "" && (capacity < 2 || capacity > 10000)} /></label>
                <label className="lc-field">Winner slots<input type="text" inputMode="numeric" autoComplete="off" placeholder={capacity >= 1 ? `1–${capacity.toLocaleString()}` : "1 or more"} maxLength={5} value={winnersText} onChange={(e) => setWinnersText(e.target.value.replace(/\D/g, ""))} aria-invalid={winnersText !== "" && (winners < 1 || winners > capacity)} /></label>
              </div>
              <fieldset className="lc-choice">
                <legend>Entry fee</legend>
                {[0, ...FEES].map((v) => (
                  <label key={v} className={!custom && fee === v ? "is-on" : ""}><input type="radio" name="fee" checked={!custom && fee === v} onChange={() => { setCustom(false); setFee(v); }} /><b>{v ? money(v) : "Free"}</b><span>{v ? `${(v * 10).toLocaleString()} r/` : "No entry fee"}</span></label>
                ))}
                <label className={custom ? "is-on" : ""}><input type="radio" name="fee" checked={custom} onChange={() => setCustom(true)} /><b>Custom</b><span>{custom && customOk ? `${(customCents * 10).toLocaleString()} r/` : "Your price"}</span></label>
              </fieldset>
              {custom && (
                <label className="lc-field">Your entry fee
                  <span className="lc-money-input"><i aria-hidden="true">$</i><input type="text" inputMode="decimal" autoComplete="off" maxLength={7} autoFocus
                    placeholder={`${(minFee / 100).toFixed(2)} – ${(maxFee / 100).toLocaleString()}`} value={customText}
                    onChange={(e) => setCustomText(e.target.value.replace(/[^\d.]/g, ""))} aria-invalid={customText !== "" && !customOk} /><small>USDC</small></span>
                  <small>{customOk ? `Players pay ${money(customCents)} and get ${(customCents * 10).toLocaleString()} r/ to collect pieces.` : `Any amount from ${money(minFee)} to ${money(maxFee)}.`}</small>
                </label>
              )}
              {fee === 0 && <EntryTasksEditor enabled={tasksOn} onEnabled={setTasksOn} tasks={entryTasks} onChange={setEntryTasks} admin={admin} />}
              {admin && fee === 0 && (
                <label className="lc-field">Starting credit for each player
                  <span className="lc-money-input"><input type="text" inputMode="numeric" autoComplete="off" maxLength={6} value={joinText}
                    onChange={(e) => setJoinText(e.target.value.replace(/\D/g, ""))} aria-invalid={joinCredits > 100_000} style={{ paddingLeft: 16 }} /><small>r/</small></span>
                  <small>{joinCredits > 0 ? `Every player who joins gets ${joinCredits.toLocaleString()} r/ to buy the pieces they need${capacity > 0 ? ` · up to ${(joinCredits * capacity).toLocaleString()} r/ for ${capacity.toLocaleString()} players` : ""}.` : "Players get no starting credit."}</small>
                </label>
              )}
              <label className="lc-field">
                {admin ? "Reward per winner · optional" : needsSponsor ? "Prize per winner · you sponsor it" : "Bonus prize per winner · optional"}
                <span className="lc-money-input"><i aria-hidden="true">$</i><input type="text" inputMode="decimal" autoComplete="off" maxLength={8}
                  placeholder={needsSponsor ? `${(minPerWinner / 100).toFixed(2)} or more` : "0.00"} value={prizeText}
                  onChange={(e) => setPrizeText(e.target.value.replace(/[^\d.]/g, ""))}
                  aria-invalid={!prizeValid || (needsSponsor && prizeText !== "" && perWinner < minPerWinner)} /><small>USDC</small></span>
                <small>{admin
                  ? sponsorPool > 0 ? `${money(sponsorPool)} in total for ${winners.toLocaleString()} winners, paid by RYVO.` : "Leave empty for no USDC reward."
                  : needsSponsor
                    ? `Players join free, so you fund the prize: ${sponsorPool > 0 ? `${money(sponsorPool)} for ${winners.toLocaleString()} winners` : `at least ${money(minPerWinner)} per winner`}, paid with the launch fee.`
                    : sponsorPool > 0 ? `Adds ${money(sponsorPool)} on top of the entry share, paid with the launch fee.` : "Add USDC on top of what entries pay into the prize pool."}</small>
              </label>
              <div className="lc-fee-live" aria-live="polite">
                <span>{admin ? "Launch fee" : sponsorPool > 0 ? "You pay today" : "Launch fee"}</span>
                <b>{admin ? "Free" : rulesValid ? money(payToday) : "—"}</b>
                <small>{admin
                  ? "Admins launch without a launch fee."
                  : `${sponsorPool > 0 && rulesValid ? `${money(launchFee)} launch fee + ${money(sponsorPool)} prize. ` : ""}The launch fee is set by players, winner slots and pieces.${fee ? ` Winners share ${rulesValid ? split.winners : "30–40"}% of entries; you earn ${CREATOR_SHARE}%.` : ""}`}</small>
              </div>
              <p className="lc-note"><Icon name="time" size={18} /> The one-month round starts only when every place is filled.</p>
              {artCount > 1 && <p className="lc-note"><Icon name="check" size={18} /> The first {winners >= 1 ? winners.toLocaleString() : ""} players to complete any one of your {artCount} artworks take the winner slots.</p>}
            </div>
          )}

          {step === 2 && (
            <div className="lc-form">
              <h2 id="lc-step-title">Review and launch.</h2>
              <p className="lc-hint">{admin ? "As an admin you launch without a launch fee. Players can join straight away." : withTasks && entryTasks.length ? "Players can join once your payment is confirmed and RYVO approves your entry tasks." : "Players can join as soon as your payment is confirmed."}</p>
              <dl className="lc-summary">
                <div><dt>Entry fee</dt><dd>{fee ? <>{money(fee)} <small>· {(fee * 10).toLocaleString()} r/ issued</small></> : <>Free <small>· first {freeThird(piecesInPlay)} of {piecesInPlay} draws free · rest 100 r/ each</small></>}</dd></div>
                <div><dt>{artCount > 1 ? "Artworks · pieces" : "Pieces"}</dt><dd>{artCount > 1 ? <>{artCount} × {total} <small>· {piecesInPlay} in play · finish any one to win</small></> : total}</dd></div>
                <div><dt>Copies of each piece</dt><dd>{copies.toLocaleString()} <small>· half of {capacity.toLocaleString()} players · {(copies * piecesInPlay).toLocaleString()} in the game</small></dd></div>
                {withTasks && entryTasks.length > 0 && <div><dt>Entry tasks</dt><dd>{entryTasks.length} X {entryTasks.length === 1 ? "task" : "tasks"} <small>· {admin ? "approved at launch" : "RYVO checks them before players can join"}</small></dd></div>}
                {admin && fee === 0 && <div><dt>Starting credit</dt><dd>{joinCredits.toLocaleString()} r/ <small>· each player</small></dd></div>}
                <div><dt>Players · winners</dt><dd>{capacity.toLocaleString()} · {winners.toLocaleString()}</dd></div>
                {fee > 0 && <div><dt>Projected entries</dt><dd>{money(projected)}</dd></div>}
                <div><dt>Prize pool{fee > 0 ? ` · ${split.winners}% of entries` : ""}{sponsorPool > 0 ? (fee > 0 ? " + bonus" : admin ? " · RYVO reward" : " · sponsored") : ""}</dt><dd>{money(prize)}{winners > 0 && prize > 0 && <small> · {money(Math.floor(prize / winners))} each</small>}</dd></div>
                {fee > 0 && <div><dt>Creator marketing fee · {CREATOR_SHARE}%</dt><dd>{money(creatorEarnings)}</dd></div>}
              </dl>
              {fee > 0 && <div className="lc-split" aria-label="Where every entry goes">
                <p className="lc-split-title">Where every entry goes · {economics?`Phase ${economics.phase}`:'phase loading'}</p>
                <div className="lc-split-bar" aria-hidden="true">
                  <i className="is-winners" style={{ flexGrow: split.winners }} /><i className="is-creator" style={{ flexGrow: split.creator }} />
                  <i className="is-ryvo" style={{ flexGrow: split.ryvo }} /><i className="is-pool" style={{ flexGrow: split.referrals }} />
                </div>
                <ul className="lc-split-legend">
                  <li><i className="is-winners" />Winners {split.winners}%</li>
                  <li><i className="is-creator" />You {split.creator}%</li>
                  <li><i className="is-ryvo" />Ryvo {split.ryvo}%</li>
                  <li><i className="is-pool" />Referrals {split.referrals}%</li>
                </ul>
                <small>{economicsError||(!economics?'Loading the current economic phase. These figures are a phase 1 preview. ':'')}Phase {split.phase}: allocations depend on Ryvo’s platform player count. Winners share {split.winners}% of entry payments; the creator marketing fee stays at 10%. New payments follow the user-count phase, and any unassigned referral share goes to RYVO.</small>
              </div>}
              {admin ? (
                <dl className="lc-summary lc-fee-breakdown" aria-label="What this launch costs">
                  <div><dt>Launch fee</dt><dd>Free for admins</dd></div>
                  {sponsorPool > 0 && <div><dt>Winner reward · {winners.toLocaleString()} × {money(perWinner)}</dt><dd>{money(sponsorPool)} <small>from RYVO</small></dd></div>}
                  <div className="is-total"><dt>You pay today</dt><dd>Nothing</dd></div>
                </dl>
              ) : (
                <dl className="lc-summary lc-fee-breakdown" aria-label="How the launch fee is worked out">
                  <div><dt>Base</dt><dd>{money(feeParts.base)}</dd></div>
                  <div><dt>{capacity.toLocaleString()} players × $0.01</dt><dd>{money(feeParts.playerCost)}</dd></div>
                  <div><dt>{winners.toLocaleString()} winner slots × $0.10</dt><dd>{money(feeParts.winnerCost)}</dd></div>
                  <div><dt>{feeParts.piecesInPlay.toLocaleString()} piece copies × $0.0005</dt><dd>{money(feeParts.supplyCost)}</dd></div>
                  {sponsorPool > 0 && <div><dt>{fee ? "Bonus prize" : "Sponsored prize"} · {winners.toLocaleString()} × {money(perWinner)}</dt><dd>{money(sponsorPool)}</dd></div>}
                  <div className="is-total"><dt>{sponsorPool > 0 ? "You pay today" : "Launch fee today"}</dt><dd>{money(payToday)} <small>USDC</small></dd></div>
                </dl>
              )}
              {!admin && <div className="lc-pay">
                <PayMethodTabs value={method} onChange={(m) => { setError(""); setMethod(m); }} />
                {method === "ryvo" ? (
                  draft && economics && !economicsError && <RyvoWalletPay kind="launch" competitionId={competitionId} draft={draft} amountMicro={payToday * 10000} label={`Pay ${money(payToday)} & launch`}
                    onPaid={(r) => { if (r.status === "paid") { setLaunched(r.competitionId); onLaunched(); } }} />
                ) : method === "merchant" ? (
                  draft && economics && !economicsError && <MerchantPay kind="launch" competitionId={competitionId} draft={draft} amountMicro={payToday * 10000}
                    onPaid={(r) => { if (r.status === "paid") { setLaunched(r.competitionId); onLaunched(); } }} />
                ) : connected && publicKey ? (
                  <p className="lc-pay-wallet"><span aria-hidden="true" className="lc-dot" />Paying from {shortAddress(publicKey.toBase58())}</p>
                ) : (
                  <>
                    <p className="lc-pay-title">Connect the wallet you’ll pay from</p>
                    <WalletConnectOptions />
                  </>
                )}
              </div>}
            </div>
          )}

          {error && <p className="lc-error" role="alert">{error}</p>}
          <div className="lc-actions">
            {step > 0 && <button className="lc-ghost" onClick={() => { setError(""); setStep(step - 1); }} disabled={!!stage}>Back</button>}
            {step < 2 ? (
              <button className="primary" onClick={next} disabled={!!uploading}>Continue <Icon name="arrow" /></button>
            ) : admin ? (
              <button className="primary" onClick={() => void launchAsAdmin()} disabled={!!stage || !draft}>
                {stage ? "Launching…" : "Launch competition"} {!stage && <Icon name="arrow" />}
              </button>
            ) : method === "wallet" && (
              <button className="primary" onClick={() => void launch()} disabled={!connected || !signTransaction || !!stage || !economics || !!economicsError}>
                {stage ? stageLabel(stage) : `Pay ${money(payToday)} & launch`} {!stage && <Icon name="arrow" />}
              </button>
            )}
          </div>
        </section>

        <aside className="lc-preview" aria-label="Board preview">
          <div className="lc-board">
            {artwork ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={artwork.preview} alt="" />
            ) : (
              <Artwork theme="explorer" />
            )}
            <div className="lc-grid" aria-hidden="true">
              {layout.map((f, i) => (
                <span key={i} style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.width * 100}%`, height: `${f.height * 100}%` }} />
              ))}
            </div>
          </div>
          {artworks.length > 1 && <div className="lc-preview-strip" aria-label="Your other artworks">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {artworks.slice(1).map((a, i) => <img key={a.path} src={a.preview} alt={`Artwork ${i + 2}`} />)}
          </div>}
          <div className="lc-preview-copy">
            <b>{title.trim() || "Your next challenge"}</b>
            <span>by {artist} · {artCount > 1 ? `${artCount} artworks · ${total} pieces each` : `${total} pieces`}</span>
          </div>
          <div className="lc-preview-facts">
            <span><small>Entry</small>{entryLabel(fee)}</span>
            <span><small>Players</small>{capacity.toLocaleString()}</span>
            <span><small>Prize pool</small>{money(prize)}</span>
          </div>
        </aside>
      </div>

      {mine.length > 0 && (
        <section className="lc-mine" aria-labelledby="lc-mine-title">
          <h2 id="lc-mine-title">Your competitions</h2>
          <div className="lc-mine-rows">
            {mine.map((row) => {
              const { id, definition: c } = row;
              const editable = c.status === "open" || c.status === "active";
              return (
                <div key={id} className="lc-mine-item">
                  <Link className="lc-mine-row" href={`/collection/${id}`}>
                    <span className="lc-mine-art"><Artwork theme={c.theme} /></span>
                    <span className="lc-mine-copy"><b>{c.title}</b><span>{c.joined.toLocaleString()} / {c.capacity.toLocaleString()} joined · {c.fee ? `${money(c.fee)} entry` : "Free entry"}</span></span>
                    <span className={`lc-status is-${c.status}`}>{c.status === "open" ? "Open" : c.status === "active" ? "Live" : "Ended"}</span>
                  </Link>
                  {editable && <button type="button" className="lc-mine-edit" onClick={() => setEditing(row)} aria-label={`Edit ${c.title}`}>
                    <Icon name="pen" size={16} />Edit
                  </button>}
                  {c.fee === 0 && c.status === "open" && c.joined === 0 && (c.entryTasks?.length || c.tasksStatus) ? (
                    <div className="lc-mine-tasks"><EntryTasksStatus c={c} />
                      {c.tasksStatus === "rejected" && c.tasksNote && <small>“{c.tasksNote}”</small>}
                      <button type="button" onClick={() => setFixing(row)}>{c.tasksStatus === "rejected" ? "Fix tasks" : "Change tasks"}</button></div>
                  ) : c.entryTasks?.length ? <div className="lc-mine-tasks"><EntryTasksStatus c={c} /></div> : null}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {fixing && (
        <EntryTasksSheet key={fixing.id} competitionId={fixing.id} competition={fixing.definition} admin={admin}
          onClose={() => setFixing(null)} onSaved={() => setEditedAt(Date.now())} />
      )}
      {editing && (
        <CompetitionEditSheet
          key={editing.id} id={editing.id} competition={editing.definition} feeOptions={FEES}
          onClose={() => setEditing(null)} onSaved={() => setEditedAt(Date.now())}
        />
      )}
    </>
  );
}

/** The signed-in creator's own competitions, newest first. */
function useMine(user: User | null, refreshKey: string | null) {
  const [rows, setRows] = useState<Mine[]>([]);
  useEffect(() => {
    if (!user) return;
    let active = true;
    supabase().from("competitions").select("id,definition,created_at").eq("creator_id", user.id).order("created_at", { ascending: false }).limit(20)
      .then(({ data }) => { if (active && data) setRows(data as Mine[]); });
    return () => { active = false; };
  }, [user, refreshKey]);
  return rows;
}
