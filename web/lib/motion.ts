/** The person asked their device for less movement. */
export const prefersCalm = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** An artwork's picture at screen size, through Next's image optimizer (same origin, so canvases can read it). */
export function artworkImage(theme: string, width: 640 | 828 | 1080 = 828): string | null {
  if (theme === "explorer") return "/other-side-puzzle.webp";
  if (!theme.startsWith("art:")) return null;
  const path = theme.slice(4).split("/").map(encodeURIComponent).join("/");
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/competition-art/${path}`;
  return `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=75`;
}

export function loadImage(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}
