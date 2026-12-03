import { RyvoLoadingScreen } from "@/components/ryvo-loading-screen";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { RyvoApp } from "@/components/ryvo-app";
import type { Metadata } from "next";
import { competitions } from "@/lib/demo";
import { SITE, competitionMetadata, findCompetition } from "@/lib/competition-meta";
export function generateStaticParams(){return competitions.map(c=>({id:c.id}));}
// The preview card shown when a competition link is pasted into WhatsApp, X, Telegram...
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^custom-[a-z0-9-]{10,80}$/.test(id)) return {};
  return competitionMetadata(await findCompetition("id", id), `${SITE}/collection/${id}`);
}
async function Collection({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!competitions.some(c=>c.id===id)&&!/^custom-[a-z0-9-]{10,80}$/.test(id))notFound();
  return <RyvoApp collectionId={id}/>;
}
export default function Page(props:{params:Promise<{id:string}>}){
  return <Suspense fallback={<RyvoLoadingScreen label="Opening the collection"/>}><Collection {...props}/></Suspense>;
}
