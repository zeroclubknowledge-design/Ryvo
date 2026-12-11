"use client";

import { useId } from "react";

/* RYVY, the RYVO mascot, as a profile avatar: big curly afro, warm brown skin,
   coin-lens eyes and the RYVO tee. Ten looks; 1-3 are free, 4-10 are PRO.
   PRO members can recolour any look and change the frame shape. */

export type RyvyColors = { bg: string; hair: string; skin: string; shirt: string; accent: string };
export type RyvyShape = "circle" | "squircle" | "hexagon" | "blob" | "diamond";
export type RyvyLook = { variant: number; colors?: Partial<RyvyColors> | null; shape?: RyvyShape | null };

export const RYVY_FREE = 3;
export const RYVY_VARIANTS: { name: string; colors: RyvyColors }[] = [
  { name: "Classic", colors: { bg: "#7c3aed", hair: "#1c1410", skin: "#b06a3b", shirt: "#f5f5f3", accent: "#38bdf8" } },
  { name: "Wink", colors: { bg: "#a3e635", hair: "#1c1410", skin: "#9a5a30", shirt: "#f5f5f3", accent: "#f472b6" } },
  { name: "Chill", colors: { bg: "#f9a8d4", hair: "#2a1a12", skin: "#c27c4a", shirt: "#1f1f1f", accent: "#a3e635" } },
  { name: "Beats", colors: { bg: "#0ea5e9", hair: "#1c1410", skin: "#b06a3b", shirt: "#111827", accent: "#a3e635" } },
  { name: "King", colors: { bg: "#4c1d95", hair: "#1c1410", skin: "#9a5a30", shirt: "#f5f5f3", accent: "#facc15" } },
  { name: "Shades", colors: { bg: "#f97316", hair: "#1c1410", skin: "#b06a3b", shirt: "#f5f5f3", accent: "#7c3aed" } },
  { name: "Cap", colors: { bg: "#22c55e", hair: "#1c1410", skin: "#8a4f2a", shirt: "#7c3aed", accent: "#f5f5f3" } },
  { name: "Drip", colors: { bg: "#111827", hair: "#1c1410", skin: "#b06a3b", shirt: "#7c3aed", accent: "#facc15" } },
  { name: "Laser", colors: { bg: "#18181b", hair: "#1c1410", skin: "#9a5a30", shirt: "#f5f5f3", accent: "#ef4444" } },
  { name: "Legend", colors: { bg: "#e9d5ff", hair: "#1c1410", skin: "#c27c4a", shirt: "#7c3aed", accent: "#facc15" } },
];
export const RYVY_SHAPES: { id: RyvyShape; label: string }[] = [
  { id: "circle", label: "Circle" }, { id: "squircle", label: "Rounded" }, { id: "hexagon", label: "Hexagon" }, { id: "blob", label: "Blob" }, { id: "diamond", label: "Diamond" },
];

const FRAMES: Record<RyvyShape, string> = {
  circle: "M60 0a60 60 0 1 1 0 120A60 60 0 0 1 60 0Z",
  squircle: "M60 0c44 0 60 16 60 60s-16 60-60 60S0 104 0 60 16 0 60 0Z",
  hexagon: "M60 2 112 31v58L60 118 8 89V31Z",
  blob: "M62 3c27 2 52 18 55 46 3 27-12 55-41 64-28 9-60-3-71-30C-6 56 8 25 30 11 39 5 50 2 62 3Z",
  diamond: "M60 0c6 0 9 3 14 8l38 38c5 5 8 8 8 14s-3 9-8 14l-38 38c-5 5-8 8-14 8s-9-3-14-8L8 74c-5-5-8-8-8-14s3-9 8-14L46 8c5-5 8-8 14-8Z",
};

/** A darker or lighter version of a hex colour (amount −1…1). */
function tone(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount);
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, "0")).join("")}`;
}

const dark = (hex: string) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) & 255) * .299 + ((n >> 8) & 255) * .587 + (n & 255) * .114 < 140; };

export function ryvyColors(look: RyvyLook): RyvyColors {
  const base = RYVY_VARIANTS[Math.min(9, Math.max(0, look.variant - 1))].colors;
  return { ...base, ...(look.colors ?? {}) };
}

function Lens({ x, accent }: { x: number; accent: string }) {
  return <g><circle cx={x} cy="64" r="8.5" fill="#101010" /><circle cx={x} cy="64" r="6.6" fill={accent} /><path d={`M${x + 2.3} 60.8h-3.2a1.8 1.8 0 0 0 0 3.6h2a1.8 1.8 0 0 1 0 3.6h-3.4`} fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" /><circle cx={x - 3.4} cy="60.6" r="1.4" fill="#fff" opacity=".8" /></g>;
}

export function RyvyAvatar({ look, size = 40, title }: { look: RyvyLook; size?: number; title?: string }) {
  const id = useId().replace(/:/g, "");
  const v = Math.min(10, Math.max(1, Math.round(look.variant || 1)));
  const c = ryvyColors({ ...look, variant: v });
  const frame = FRAMES[look.shape ?? "circle"] ?? FRAMES.circle;
  const skinShade = tone(c.skin, -0.22), hairLight = tone(c.hair, 0.18);
  const puffs: [number, number, number][] = [[34, 40, 15], [46, 28, 16], [60, 23, 17], [74, 28, 16], [86, 40, 15], [30, 54, 12], [90, 54, 12], [40, 34, 12], [80, 34, 12]];
  return (
    <svg className="ryvy-avatar" width={size} height={size} viewBox="0 0 120 120" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs><clipPath id={`f${id}`}><path d={frame} /></clipPath>
        <radialGradient id={`g${id}`} cx=".5" cy=".35" r=".75"><stop offset="0" stopColor={tone(c.bg, 0.25)} /><stop offset="1" stopColor={c.bg} /></radialGradient></defs>
      <g clipPath={`url(#f${id})`}>
        <rect width="120" height="120" fill={`url(#g${id})`} />
        {v === 10 && <g fill={c.accent} opacity=".9"><path d="M18 22l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" /><path d="M100 18l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z" /><path d="M104 70l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z" /></g>}
        {v === 9 && <g stroke={c.accent} strokeWidth="5" strokeLinecap="round" opacity=".55"><path d="M47 64 4 84M73 64l43 20" /></g>}
        {/* shirt and neck */}
        <path d="M14 120c2-20 18-30 46-30s44 10 46 30Z" fill={c.shirt} />
        <path d="M51 82h18v12c0 4-4 6-9 6s-9-2-9-6Z" fill={skinShade} />
        <path d="M54 104l5-5 2 2 4-4M57 108h7" fill="none" stroke={tone(c.shirt, dark(c.shirt) ? 0.6 : -0.7)} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        {v === 8 && <path d="M40 92c6 10 34 10 40 0" fill="none" stroke={c.accent} strokeWidth="3.4" strokeDasharray="3.5 2" />}
        {v === 3 && <path d="M24 120c0-14 8-26 16-30l6 8c-6 4-9 12-9 22ZM96 120c0-14-8-26-16-30l-6 8c6 4 9 12 9 22Z" fill={tone(c.shirt, 0.18)} />}
        {/* afro behind the head */}
        {v !== 7 && <g fill={c.hair}>{puffs.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}</g>}
        {/* ears and face */}
        <ellipse cx="33" cy="64" rx="5" ry="7" fill={skinShade} /><ellipse cx="87" cy="64" rx="5" ry="7" fill={skinShade} />
        <ellipse cx="60" cy="62" rx="26" ry="27" fill={c.skin} />
        {v !== 7 && <g fill={c.hair}><circle cx="44" cy="40" r="9" /><circle cx="56" cy="36" r="10" /><circle cx="68" cy="36" r="10" /><circle cx="78" cy="41" r="8" /></g>}
        {v !== 7 && <g fill={hairLight} opacity=".55"><circle cx="50" cy="24" r="3" /><circle cx="70" cy="22" r="3.4" /><circle cx="84" cy="34" r="2.6" /><circle cx="36" cy="36" r="2.6" /></g>}
        {/* cap (look 7) */}
        {v === 7 && <g><path d="M30 52c0-18 13-28 30-28s30 10 30 28Z" fill={c.shirt} /><path d="M28 52h64c0 3-2 5-5 5H33c-3 0-5-2-5-5Z" fill={tone(c.shirt, -0.3)} /><circle cx="60" cy="25" r="3" fill={c.accent} /><g fill={c.hair}><circle cx="33" cy="58" r="4" /><circle cx="87" cy="58" r="4" /></g></g>}
        {/* eyes */}
        {v === 6 ? <g><path d="M38 59h44v4c0 6-4 10-10 10h-3c-4 0-6-3-9-3s-5 3-9 3h-3c-6 0-10-4-10-10Z" fill="#0b0b0b" /><path d="M43 62l6-1M66 62l6-1" stroke={c.accent} strokeWidth="2" strokeLinecap="round" opacity=".9" /></g>
          : v === 3 ? <g fill="none" stroke="#1a0f0a" strokeWidth="2.6" strokeLinecap="round"><path d="M44 65q5-5 10 0M66 65q5-5 10 0" /></g>
          : v === 2 ? <g><Lens x={49} accent={c.accent} /><path d="M65 65q6-4 11 0" fill="none" stroke="#1a0f0a" strokeWidth="2.6" strokeLinecap="round" /></g>
          : <g><Lens x={49} accent={c.accent} /><Lens x={71} accent={c.accent} /><path d="M57.5 64h5" stroke="#101010" strokeWidth="2" /></g>}
        {/* mouth */}
        {v === 8 ? <path d="M50 76h20c0 6-4 9-10 9s-10-3-10-9Z" fill="#fff" stroke="#1a0f0a" strokeWidth="1.6" strokeLinejoin="round" />
          : v === 2 || v === 10 ? <path d="M50 76q10 10 20 0Z" fill="#5a1f12" stroke="#1a0f0a" strokeWidth="1.4" strokeLinejoin="round" />
          : <path d="M51 77q9 7 18 0" fill="none" stroke="#1a0f0a" strokeWidth="2.4" strokeLinecap="round" />}
        <ellipse cx="42" cy="74" rx="4" ry="2.4" fill="#ff7a7a" opacity=".25" /><ellipse cx="78" cy="74" rx="4" ry="2.4" fill="#ff7a7a" opacity=".25" />
        {/* headphones (look 4) */}
        {v === 4 && <g><path d="M28 62c0-24 14-38 32-38s32 14 32 38" fill="none" stroke={c.shirt} strokeWidth="6" strokeLinecap="round" /><rect x="22" y="56" width="12" height="20" rx="6" fill={c.accent} /><rect x="86" y="56" width="12" height="20" rx="6" fill={c.accent} /></g>}
        {/* crown (look 5) and halo (look 10) */}
        {v === 5 && <g><path d="M42 26l6 8 6-12 6 12 6-12 6 12 6-8-3 16H45Z" fill={c.accent} stroke={tone(c.accent, -0.35)} strokeWidth="1.5" strokeLinejoin="round" /><circle cx="60" cy="34" r="2.2" fill="#ef4444" /></g>}
        {v === 10 && <ellipse cx="60" cy="10" rx="20" ry="5" fill="none" stroke={c.accent} strokeWidth="3.4" />}
        {v === 9 && <g fill={c.accent}><circle cx="49" cy="64" r="3" /><circle cx="71" cy="64" r="3" /></g>}
      </g>
    </svg>
  );
}
