import {Suspense} from 'react';
import {notFound} from 'next/navigation';
import {RyvoApp} from '@/components/ryvo-app';
async function Player({params}:{params:Promise<{id:string}>}){const {id}=await params;if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))notFound();return <RyvoApp initialView="players" playerId={id}/>}
export default function Page(props:{params:Promise<{id:string}>}){return <Suspense fallback={<p>Opening player profile…</p>}><Player {...props}/></Suspense>}
