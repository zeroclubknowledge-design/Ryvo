import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | undefined;
export function supabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Account access is temporarily unavailable. Please try again shortly.");
  return client ??= createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}

/** Checks an email and password without signing this browser in: the session
 *  only starts once the player enters the 6-digit code we email them. */
export async function passwordMatches(email: string, password: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Account access is temporarily unavailable. Please try again shortly.");
  const check = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "ryvo-password-check" },
  });
  const { error } = await check.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await check.auth.signOut({ scope: "local" }).catch(() => {});
}
