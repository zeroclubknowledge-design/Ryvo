import { supabase } from "@/lib/supabase";

/* Tasks and RYVO Credit airdrops. Social tasks (follow RYVO on X, repost the
   pinned post): the player says they've done it and an admin checks and releases
   the reward. Automatic tasks (refer friends, join competitions, open pieces,
   complete a board): RYVO counts the activity. Referral tasks pay automatically after confirmed joins; other automatic tasks pay when claimed.
   Admins can also send credit straight to any player. */

export type TaskKind = "social" | "refer" | "join" | "draw" | "complete";
export const TASK_KINDS: { kind: TaskKind; label: string; unit: [string, string]; href: string | null; button: string }[] = [
  { kind: "social", label: "Social task on X · checked by an admin", unit: ["", ""], href: null, button: "Open on X" },
  { kind: "refer", label: "Refer friends to RYVO", unit: ["friend", "friends"], href: "/referrals", button: "Get your invite link" },
  { kind: "join", label: "Join competitions", unit: ["competition", "competitions"], href: "/explore", button: "Find a competition" },
  { kind: "draw", label: "Open pieces (draws or unlocks)", unit: ["piece", "pieces"], href: "/boards", button: "Open a board" },
  { kind: "complete", label: "Complete boards", unit: ["board", "boards"], href: "/boards", button: "Open a board" },
];
export const kindInfo = (k: TaskKind | undefined) => TASK_KINDS.find((t) => t.kind === (k ?? "social")) ?? TASK_KINDS[0];

export type TaskClaim = { status: "pending" | "approved" | "rejected"; note: string | null; xUsername: string | null; reward: number };
export type Task = { id: string; title: string; description: string; actionLabel: string; actionUrl: string | null; reward: number; kind?: TaskKind; target?: number; progress?: number | null; claim: TaskClaim | null; repeatable?: boolean; qualifying?: number; rewarded?: number; earned?: number };
export type TaskList = { tasks: Task[]; xUsername: string | null };

export type AdminTask = Omit<Task, "claim" | "actionUrl"> & { actionUrl: string | null; active: boolean; sort: number; done: number };
export type AdminClaim = {
  id: string; task: string; kind?: TaskKind; xUsername: string | null; proofUrl: string | null; reward: number; status: TaskClaim["status"];
  note: string | null; createdAt: string; ryvoUsername: string | null; email: string | null;
};
export type Airdrop = { id: string; credits: number; note: string; createdAt: string; ryvoUsername: string | null; email: string | null };
export type TasksAdmin = { pending: number; tasks: AdminTask[]; claims: AdminClaim[]; airdrops: Airdrop[] };

function friendly(error: { code?: string; message: string }) {
  return Error(error.code === "PGRST202" ? "Tasks need the latest database update (202612030024_tasks_airdrops.sql)." : error.message);
}

export async function tasks<T = TaskList>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase().rpc("ryvo_tasks", { action, payload });
  if (error) throw friendly(error);
  return data as T;
}

export const credits = (n: number) => n.toLocaleString("en-US");
