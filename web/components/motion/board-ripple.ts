import { prefersCalm } from "@/lib/motion";

/** A small wave through the board, starting at the piece that just landed (Anime.js). */
export async function rippleFrom(grid: HTMLElement, cell: number) {
  if (prefersCalm()) return;
  const { animate } = await import("animejs");
  const cells = [...grid.querySelectorAll<HTMLElement>(":scope > button")], origin = cells[cell];
  if (!origin) return;
  const at = (e: HTMLElement) => [e.offsetLeft + e.offsetWidth / 2, e.offsetTop + e.offsetHeight / 2];
  const [ox, oy] = at(origin), span = Math.hypot(grid.clientWidth, grid.clientHeight) || 1;
  const others = cells.filter((c) => c !== origin);
  animate(others, {
    scale: [1, 0.94, 1], duration: 360, ease: "outQuad",
    delay: (target: unknown) => { const [x, y] = at(target as HTMLElement); return 90 + (Math.hypot(x - ox, y - oy) / span) * 260; },
    onComplete: () => others.forEach((c) => { c.style.transform = ""; }),
  });
}
