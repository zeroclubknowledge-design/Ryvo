"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/collection-art";
import type { JigsawPiece } from "@/lib/jigsaw";
import { loadImage, prefersCalm } from "@/lib/motion";

const COLS = 5, ROWS = 5, BITS = 90;
const TINTS = [0xa8e36a, 0xf7a6ef, 0x9a6cf0, 0xf5f5f3];
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const easeOut = (n: number) => 1 - (1 - n) ** 4;

/** One small jigsaw piece in white, tinted per piece of confetti. */
function whitePiece(piece: JigsawPiece) {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!;
  canvas.width = Math.ceil(piece.w); canvas.height = Math.ceil(piece.h);
  ctx.translate(-piece.x, -piece.y); ctx.fillStyle = "#fff"; ctx.fill(new Path2D(piece.path));
  return canvas;
}

/**
 * Shown once, when a player takes a winner slot: the pieces fly in and lock
 * together (Paper.js cuts them, PixiJS draws them), brand-coloured bits burst
 * out, then the result card arrives. Theatre.js holds the timing. With reduced
 * motion, or without WebGL, the finished artwork and card simply appear.
 */
export default function WinMoment({ image, title, place, onClose }: { image: string | null; title: string; place: number; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), slot = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLButtonElement>(null), close = useRef(onClose);
  const [still, setStill] = useState(prefersCalm);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    done.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key === "Tab") { e.preventDefault(); done.current?.focus(); } // one control in the dialog
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; before?.focus?.({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    if (still) return;
    let live = true, cleanup = () => {};
    void (async () => {
      const [{ Application, Container, Sprite, Texture }, { cutJigsaw, bakePiece }, { playWin }, picture] = await Promise.all([
        import("pixi.js"), import("@/lib/jigsaw"), import("@/lib/win-timeline"), loadImage(image),
      ]);
      if (!live || !stage.current || !slot.current) return;
      const app = new Application();
      await app.init({ resizeTo: stage.current, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio), preference: "webgl" });
      if (!live || !stage.current || !slot.current) { app.destroy(true, { children: true, texture: true }); return; }
      stage.current.appendChild(app.canvas);
      cleanup = () => app.destroy({ removeView: true }, { children: true, texture: true });

      const size = slot.current.offsetWidth, cell = size / COLS;
      const art = new Container(), bits = new Container();
      app.stage.addChild(bits, art);
      const pieces = cutJigsaw(COLS, ROWS, size, size).map((piece, i) => {
        const sprite = new Sprite(Texture.from(bakePiece(piece, picture, size, size, 2)));
        sprite.scale.set(0.5); sprite.anchor.set(0.5);
        const x = piece.x + piece.w / 2 - size / 2, y = piece.y + piece.h / 2 - size / 2, angle = i * 2.4;
        const reach = size * (0.9 + ((i * 37) % 10) / 16);
        art.addChild(sprite);
        return { sprite, x, y, fromX: x + Math.cos(angle) * reach, fromY: y + Math.sin(angle) * reach, turn: ((i * 53) % 10) / 5 - 1, order: Math.hypot(piece.col - 2, piece.row - 2) / 2.9 };
      });
      const bitTexture = Texture.from(whitePiece(cutJigsaw(3, 3, 120, 120)[4]));
      const confetti = Array.from({ length: BITS }, (_, i) => {
        const sprite = new Sprite(bitTexture), angle = Math.random() * Math.PI * 2, speed = cell * (3 + Math.random() * 7);
        sprite.anchor.set(0.5); sprite.tint = TINTS[i % TINTS.length]; sprite.alpha = 0;
        bits.addChild(sprite);
        return { sprite, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - cell * 3, spin: Math.random() * 10 - 5, size: 0.5 + Math.random() * 0.8 };
      });
      slot.current.classList.add("is-drawn");

      const stop = playWin(({ assemble, glow, burst, card: shown }) => {
        const host = stage.current, frame = slot.current;
        if (!host || !frame || !card.current || !root.current) return;
        const a = host.getBoundingClientRect(), b = frame.getBoundingClientRect();
        const cx = b.left - a.left + b.width / 2, cy = b.top - a.top + b.height / 2;
        art.position.set(cx, cy); bits.position.set(cx, cy);
        art.scale.set((b.width / size) * (1 + 0.05 * Math.sin(Math.PI * clamp(burst * 5))));
        for (const p of pieces) {
          const t = easeOut(clamp(assemble * 1.45 - p.order * 0.45));
          p.sprite.position.set(p.fromX + (p.x - p.fromX) * t, p.fromY + (p.y - p.fromY) * t);
          p.sprite.rotation = p.turn * (1 - t); p.sprite.alpha = clamp(t * 2.5);
        }
        const out = easeOut(burst);
        for (const c of confetti) {
          c.sprite.position.set(c.vx * out, c.vy * out + cell * 5 * burst * burst);
          c.sprite.rotation = c.spin * burst; c.sprite.scale.set(c.size * 0.32);
          c.sprite.alpha = burst > 0 ? clamp((1 - burst) * 2.2) : 0;
        }
        root.current.style.setProperty("--win-glow", String(glow));
        card.current.style.opacity = String(shown);
        card.current.style.transform = `translateY(${(1 - shown) * 18}px)`;
      });
      const clear = cleanup;
      cleanup = () => { stop(); clear(); };
    })().catch((error) => { console.warn("Ryvo: the win animation could not run.", error); if (live) setStill(true); });
    return () => { live = false; cleanup(); };
  }, [image, still]);

  return createPortal(
    <div ref={root} className={`win-moment${still ? " is-still" : ""}`} role="dialog" aria-modal="true" aria-labelledby="win-moment-title" onClick={onClose}>
      <span className="win-light" aria-hidden="true" />
      <div ref={stage} className="win-stage" aria-hidden="true" />
      <div className="win-column">
        <div ref={slot} className="win-art" style={image ? { backgroundImage: `url("${image}")` } : undefined} aria-hidden="true" />
        <div ref={card} className="win-card">
          <span className="win-badge"><Icon name="trophy" size={18} /> Winner slot #{place}</span>
          <h2 id="win-moment-title">Board complete.</h2>
          <p>You finished {title} and took a winner slot.</p>
        </div>
        <button ref={done} type="button" className="primary" onClick={onClose}>Back to my board</button>
      </div>
    </div>, document.body);
}
