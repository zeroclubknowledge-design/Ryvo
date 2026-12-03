import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CompetitionLink } from "@/components/competition-link";
import { RyvoLoadingScreen } from "@/components/ryvo-loading-screen";

/* A player's competition link: ryvoplayers.com/<competition>/<username>,
   for example /thefisherman/verse. It opens the competition with the
   sharer's referral code. */
async function Resolve({ params }: { params: Promise<{ slug: string; username: string }> }) {
  const { slug, username } = await params;
  const name = decodeURIComponent(username).toLowerCase();
  if (!/^[a-z0-9]{2,50}$/.test(slug) || !/^[a-z0-9_.]{3,24}$/.test(name)) notFound();
  return <CompetitionLink slug={slug} username={name} />;
}

export default function Page(props: { params: Promise<{ slug: string; username: string }> }) {
  return <Suspense fallback={<RyvoLoadingScreen label="Opening the competition" />}><Resolve {...props} /></Suspense>;
}
