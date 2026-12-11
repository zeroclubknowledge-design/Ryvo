"use client";
import type { ReactNode } from "react";
import { RyvyAvatar } from "@/components/ryvy-avatar";
import { lookOf, usePlayerLook } from "@/lib/ryvy";

/** A player's RYVY avatar if they chose one, otherwise their photo/initials (children). */
export function PlayerFace({ id, children, size = 40 }: { id?: string | null; children: ReactNode; size?: number }) {
  const look = lookOf(usePlayerLook(id));
  return look ? <RyvyAvatar look={look} size={size} /> : <>{children}</>;
}

/** Whether a player shows a RYVY avatar (so the frame drops its round crop). */
export function useHasRyvy(id?: string | null) { return !!lookOf(usePlayerLook(id)); }

/** The RYVO PRO badge, shown next to PRO members' names. */
export function ProBadge({ id, force = false }: { id?: string | null; force?: boolean }) {
  const look = usePlayerLook(force ? null : id);
  if (!force && !look?.pro) return null;
  return <span className="ryvo-pro-badge" title="RYVO PRO member" aria-label="RYVO PRO member">PRO</span>;
}
