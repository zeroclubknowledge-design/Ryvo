/* eslint-disable @next/next/no-html-link-for-pages -- Recovery links must bypass a stalled client router with a full page request. */
"use client";
export default function Error({retry}:{error:unknown;retry:()=>void}) {
 return <main className="route-recovery"><h1>Let’s get you back in.</h1><p>This page couldn’t finish loading. Check your connection and try again.</p><button className="primary" onClick={retry}>Try again</button><a className="secondary" href="/explore">Open Explore</a></main>;
}
