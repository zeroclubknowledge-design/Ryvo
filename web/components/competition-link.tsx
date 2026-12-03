"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { RyvoLoadingScreen } from "@/components/ryvo-loading-screen";
import type { Competition } from "@/lib/demo";
import { readStoredCatalog } from "@/lib/live-cache";
import { rememberReferral } from "@/lib/referral";
import { supabase } from "@/lib/supabase";

/** Finds the competition by its short name, remembers who shared it, and opens it. */
export function CompetitionLink({ slug, username }: { slug: string; username: string }) {
  const router = useRouter();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    const open = (id: string) => {
      const ref = `?ref=${encodeURIComponent(username)}`;
      rememberReferral(ref);
      router.replace(`/collection/${encodeURIComponent(id)}${ref}`);
    };
    // The catalog remembered on this device answers instantly; otherwise ask the database.
    const known = (readStoredCatalog() as (Competition & { slug?: string })[] | null)?.find((c) => c.slug === slug);
    if (known) { open(known.id); return; }
    void supabase().from("competitions").select("id").eq("published", true).eq("definition->>slug", slug).maybeSingle()
      .then(({ data }) => { if (!active) return; if (data?.id) open(data.id); else setMissing(true); });
    return () => { active = false; };
  }, [router, slug, username]);

  if (!missing) return <RyvoLoadingScreen label="Opening the competition" />;
  return (
    <main className="competition-link-missing">
      <h1>We couldn’t find that competition.</h1>
      <p>The link may be mistyped, or the competition is no longer listed.</p>
      <Link className="primary" href="/explore">Explore competitions</Link>
    </main>
  );
}
