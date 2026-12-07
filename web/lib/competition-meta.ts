import type { Metadata } from "next";
import { cacheLife } from "next/cache";

import { money, type Competition } from "@/lib/demo";
import { lockedPrizePool } from "@/lib/prize-pool";

/* Link previews (WhatsApp, X, Telegram, iMessage, Discord...) for shared
   competition links. Those apps don't run the page's JavaScript, so the
   title, seats, prize and artwork are read on the server and put in the
   page's Open Graph tags. */

export const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://ryvoplayers.com").replace(/\/$/, "");

type Found = Competition & { slug?: string };

/** A published competition, by id or by its short name. Cached for seconds only,
    so a preview shows the seats left right now. */
export async function findCompetition(by: "id" | "slug", value: string): Promise<Found | null> {
  "use cache";
  cacheLife("seconds");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  const filter = by === "id" ? `id=eq.${encodeURIComponent(value)}` : `definition->>slug=eq.${encodeURIComponent(value)}`;
  try {
    const res = await fetch(`${url}/rest/v1/competitions?select=definition&published=eq.true&${filter}&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as { definition: Found }[];
    return rows[0]?.definition ?? null;
  } catch {
    return null;
  }
}

/** The artwork as an 828px-wide JPEG copy from the image optimizer (about
    170KB): sharp in a large preview card, and under the ~300KB where WhatsApp
    starts dropping preview images. */
function artworkImage(c: Found) {
  const path = c.theme?.startsWith("art:") ? c.theme.slice(4) : "";
  if (!/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(path) || !process.env.NEXT_PUBLIC_SUPABASE_URL) return `${SITE}/icon-512.png`;
  const original = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/competition-art/${path.split("/").map(encodeURIComponent).join("/")}`;
  return `${SITE}/_next/image?url=${encodeURIComponent(original)}&w=828&q=75`;
}

export function competitionMetadata(c: Found | null, link: string, sharer?: string): Metadata {
  if (!c) return { title: "RYVO competition", openGraph: { title: "RYVO competition", url: link, siteName: "RYVO", images: [`${SITE}/icon-512.png`] } };
  const left = Math.max(0, c.capacity - c.joined);
  const extra = c as Found & { sponsorMicro?: number; fundedWinnerMicro?: number };
  const sponsor = Math.floor(Number(extra.sponsorMicro ?? 0) / 10000);
  // Before the first join the stored pool has no sponsored prize yet; after that,
  // free joins can leave it stale, so never show less than paid-in plus sponsored.
  const prize = c.joined === 0 ? c.prize + sponsor : lockedPrizePool({ ...extra, prize: c.prize });
  // The seats left go in the title too: it's the line every app shows in full.
  const title = left > 0 ? `${c.title} · ${left.toLocaleString("en-US")} of ${c.capacity.toLocaleString("en-US")} seats left` : `${c.title} · RYVO`;
  const description = `${left > 0 ? `${left.toLocaleString("en-US")} of ${c.capacity.toLocaleString("en-US")} seats left` : "Every seat is filled"} · ${money(prize)} prize pool. Collect every piece, complete the board and win USDC.${sharer ? ` Join @${sharer} on RYVO.` : ""}`;
  const image = { url: artworkImage(c), width: 828, alt: `${c.title}, the artwork for this RYVO competition` };
  return {
    title, description,
    openGraph: { type: "website", siteName: "RYVO", url: link, title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
