import { supabase } from "@/lib/supabase";

/**
 * Entry tasks for free competitions (migrations 45 and 46). A creator or admin
 * can add up to 5 X tasks; a creator's list is checked by a RYVO admin before
 * anyone can join. Players do the tasks, then send proof: their X username
 * (follow and like) and the link to their own repost or reply. A RYVO admin
 * checks it on X and approves them into the competition.
 * Links are checked the same way in the database.
 */
export const MAX_ENTRY_TASKS = 5;
export type EntryTaskKind = "follow" | "like" | "repost" | "reply";
export type EntryTaskInput = { kind: EntryTaskKind; url: string; label?: string };
export type EntryTask = { id: string; kind: EntryTaskKind; url: string; handle: string; label: string };
export type TasksStatus = "pending" | "approved" | "rejected" | null;

export const TASK_KINDS: { kind: EntryTaskKind; name: string; verb: string; icon: string; needs: string }[] = [
  { kind: "follow", name: "Follow", verb: "Follow", icon: "profile", needs: "X profile link" },
  { kind: "like", name: "Like", verb: "Like", icon: "heart", needs: "X post link" },
  { kind: "repost", name: "Repost", verb: "Repost", icon: "refresh", needs: "X post link" },
  { kind: "reply", name: "Reply", verb: "Reply to", icon: "pen", needs: "X post link" },
];
export const kindOf = (kind: EntryTaskKind) => TASK_KINDS.find((k) => k.kind === kind) ?? TASK_KINDS[0];

const RESERVED = new Set(["home", "i", "search", "explore", "settings", "messages", "notifications", "intent", "share"]);

/** Check one task like the database does: the cleaned link and @handle, or what to fix. */
export function checkTask(t: EntryTaskInput): { url: string; handle: string; label: string } | { error: string } {
  let url = t.url.trim().replace(/^(https?:\/\/)?(www\.|mobile\.)?(x|twitter)\.com\//i, "https://x.com/");
  url = url.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const follow = t.kind === "follow";
  const ok = follow ? /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}$/.test(url) : /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{1,25}$/.test(url);
  if (!t.url.trim()) return { error: `Paste the ${kindOf(t.kind).needs}.` };
  if (!ok) return { error: follow ? "Use an X profile link, like x.com/username." : "Use a link to a post on X, like x.com/username/status/123." };
  const handle = url.split("/")[3];
  if (RESERVED.has(handle.toLowerCase())) return { error: "Use a link to an X account or post." };
  const label = (t.label ?? "").trim().replace(/\s+/g, " ");
  if (label && (label.length < 3 || label.length > 80)) return { error: "Keep the description between 3 and 80 characters." };
  return { url, handle, label: label || defaultLabel(t.kind, handle) };
}

export function defaultLabel(kind: EntryTaskKind, handle: string) {
  return kind === "follow" ? `Follow @${handle} on X` : `${kindOf(kind).verb} @${handle}’s post on X`;
}

/** The first problem in a task list, or "". */
export function taskListError(list: EntryTaskInput[]) {
  for (let i = 0; i < list.length; i++) {
    const r = checkTask(list[i]);
    if ("error" in r) return `Task ${i + 1}: ${r.error}`;
  }
  const keys = list.map((t) => { const r = checkTask(t); return "url" in r ? `${t.kind} ${r.url.toLowerCase()}` : ""; });
  return new Set(keys).size !== keys.length ? "Each entry task must be different." : "";
}

export const X_USERNAME = /^[a-z0-9_]{1,15}$/;
export const cleanXUsername = (v: string) => v.trim().replace(/^@/, "").toLowerCase();

async function call<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_entry_tasks", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "Entry tasks need the latest Ryvo database update (202612160046_entry_task_proofs.sql)." : error.message);
  return data as T;
}

/** Tasks a player proves with a link to their own post. */
export const needsLink = (kind: EntryTaskKind) => kind === "repost" || kind === "reply";

/** Check a player's proof link like the database does: a post from their own X account. */
export function checkProofLink(link: string, handle: string, task: EntryTask): { url: string } | { error: string } {
  let url = link.trim().replace(/^(https?:\/\/)?(www\.|mobile\.)?(x|twitter)\.com\//i, "https://x.com/");
  url = url.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\/(photo|video)\/\d+$/, "");
  if (!link.trim()) return { error: `Paste the link to your ${task.kind}.` };
  if (!/^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{1,25}$/.test(url)) return { error: "Use a link to a post on X, like x.com/you/status/123." };
  if (handle && url.split("/")[3].toLowerCase() !== handle) return { error: `The link must be a post from @${handle}.` };
  if (url.toLowerCase() === task.url.toLowerCase()) return { error: `Paste the link to your own ${task.kind}, not the original post.` };
  return { url };
}

export type ClaimStatus = "pending" | "approved" | "rejected" | null;
export type MyClaim = { status: ClaimStatus; xHandle: string | null; proofs?: Record<string, string>; note?: string | null; updatedAt?: string };
export const submitEntryProof = (competitionId: string, xHandle: string, proofs: Record<string, string>) =>
  call<{ status: "pending"; xHandle: string; proofs: Record<string, string> }>("submit", { competitionId, xHandle, proofs });
export const myEntryClaim = (competitionId: string) => call<MyClaim>("mine", { competitionId });
export const updateEntryTasks = (competitionId: string, tasks: EntryTaskInput[]) =>
  call<{ status: TasksStatus; entryTasks: EntryTask[] }>("update", { competitionId, tasks });

export type QueueItem = { id: string; title: string; theme: string; creator: string; official: boolean; capacity: number; tasks: EntryTask[]; submittedAt: string; version: string | null };
export type RecentItem = { id: string; title: string; status: TasksStatus; note: string | null; reviewedAt: string; tasks: number; players: number };
export type ClaimItem = { competitionId: string; userId: string; title: string; theme: string; player: string; xHandle: string; proofs: Record<string, string>; tasks: EntryTask[]; version: number; submittedAt: string; resubmitted: boolean; placesLeft: number };
export type RecentClaim = { competitionId: string; title: string; xHandle: string; status: ClaimStatus; note: string | null; reviewedAt: string };
export type TaskQueue = { pending: QueueItem[]; claims: ClaimItem[]; recent: RecentItem[]; recentClaims: RecentClaim[] };
export const entryTaskQueue = () => call<TaskQueue>("queue");
export const entryTaskCount = () => call<{ pending: number }>("count");
export const reviewEntryTasks = (competitionId: string, decision: "approve" | "reject", note: string, version: string | null) =>
  call<{ status: TasksStatus }>("review", { competitionId, decision, note, ...(version ? { version } : {}) });
export const reviewEntryClaim = (competitionId: string, userId: string, decision: "approve" | "reject", note: string, version: number) =>
  call<{ status: ClaimStatus }>("review-claim", { competitionId, userId, decision, note, version: String(version) });
