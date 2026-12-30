"use client";

import { useEffect, useState, type FormEvent } from "react";

import { setTelegramGroup, telegramGroup, type TelegramGroupInfo } from "@/lib/telegram-group";

function TelegramMark({ size = 22 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.7 19.4c-.24 1.07-.88 1.33-1.78.83l-4.9-3.61-2.37 2.28c-.26.26-.48.48-.99.48l.35-5 9.1-8.22c.4-.35-.08-.55-.61-.2L6.25 13.05l-4.85-1.52c-1.05-.33-1.07-1.05.22-1.56L20.55 2.7c.88-.33 1.65.2 1.35 1.6Z" /></svg>;
}

type Props = { competitionId: string; userId?: string; joined?: boolean; ended?: boolean };

/** The round's Telegram group: a join button for its players, and the link box for its creator. */
export function TelegramGroup(props: Props) {
  return <GroupPanel key={`${props.competitionId}:${props.userId ?? "guest"}:${!!props.joined}`} {...props} />;
}

function GroupPanel({ competitionId, joined, ended }: Props) {
  const [info, setInfo] = useState<TelegramGroupInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [link, setLink] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Quiet when it can't load: the group is an extra, never in the way of playing.
  useEffect(() => {
    let active = true;
    telegramGroup(competitionId).then((r) => { if (active) setInfo(r); }).catch(() => {});
    return () => { active = false; };
  }, [competitionId]);

  if (!info || ended || (!info.hasGroup && !info.canManage)) return null;

  async function save(url: string) {
    setError(""); setSaving(true);
    try { setInfo(await setTelegramGroup(competitionId, url)); setEditing(false); setLink(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The link wasn’t saved. Try again."); }
    finally { setSaving(false); }
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void save(link); };
  const form = info.canManage && (editing || !info.hasGroup);

  return (
    <section className="tg-group" aria-labelledby={`tg-${competitionId}`}>
      <span className="tg-group-mark"><TelegramMark /></span>
      <div className="tg-group-copy">
        <h2 id={`tg-${competitionId}`}>{form ? "Add your players’ Telegram group" : "Players’ Telegram group"}</h2>
        <p>{form ? "Create a group in Telegram, copy its invite link and paste it here. Only players who join this round can see it."
          : info.url ? (joined ? "Meet the other players, swap pieces and hear when the round starts." : "Players who join see this link.")
          : "Join this round to get the link."}</p>
      </div>
      {!form && info.url && <a className="primary tg-group-join" href={info.url} target="_blank" rel="noopener noreferrer">{joined ? "Join the group" : "Open group"}</a>}
      {form && (
        <form className="tg-group-form" onSubmit={submit}>
          <input aria-label="Telegram invite link" placeholder="t.me/+AbCdEf…" value={link} onChange={(e) => setLink(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="url" maxLength={200} aria-invalid={!!error} />
          <button type="submit" className="primary" disabled={saving || !link.trim()}>{saving ? "Saving…" : "Save link"}</button>
        </form>
      )}
      {info.canManage && info.hasGroup && (
        <div className="tg-group-manage">
          {editing ? <button type="button" onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
            : <button type="button" onClick={() => { setLink(info.url ?? ""); setEditing(true); }}>Change link</button>}
          <button type="button" disabled={saving} onClick={() => void save("")}>Remove</button>
        </div>
      )}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}
