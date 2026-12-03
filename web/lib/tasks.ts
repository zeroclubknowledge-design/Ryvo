import { supabase } from "@/lib/supabase";

/* Tasks and RYVO Credit airdrops. A player does a task (follow RYVO on X,
   repost the pinned post), says so, an admin checks and releases the reward.
   Admins can also send credit straight to any player. */

export type TaskClaim = { status: "pending" | "approved" | "rejected"; note: string | null; xUsername: string; reward: number };
export type Task = { id: string; title: string; description: string; actionLabel: string; actionUrl: string; reward: number; claim: TaskClaim | null };
export type TaskList = { tasks: Task[]; xUsername: string | null };

export type AdminTask = Omit<Task, "claim" | "actionUrl"> & { actionUrl: string | null; active: boolean; sort: number; done: number };
export type AdminClaim = {
  id: string; task: string; xUsername: string; proofUrl: string | null; reward: number; status: TaskClaim["status"];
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
