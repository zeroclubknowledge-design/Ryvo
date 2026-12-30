"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether this browser holds a Ryvo (Supabase) session. It's a fast hint for
 * routing — sending signed-in players past onboarding — not an access check;
 * every protected action still verifies the session on the server.
 */
export function hasSessionHint() {
  try {
    return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/** False on the server and first render, then the real answer. */
export const useSignedInHint = () => useSyncExternalStore(subscribe, hasSessionHint, () => false);

/** Where "Start playing" should go: new players onboard, signed-in players play. */
export const useStartHref = () => (useSignedInHint() ? "/explore" : "/onboarding");

/** Where "Start creating" should go: signed-in creators straight to Create. */
export const useCreatorHref = () => (useSignedInHint() ? "/create" : "/onboarding");
