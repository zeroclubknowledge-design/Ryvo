"use client";

import { useEffect, useRef } from "react";
import type { Body, Constraint } from "matter-js";
import { loadImage, prefersCalm } from "@/lib/motion";

const ART = [1, 2, 3, 4, 5, 6].map((n) => `/hero-art/art-${n}.webp`);
const CUT = 3, STEP = 1000 / 60;

/**
 * Loose artwork pieces that fall into a tray and can be picked up and thrown.
 * Paper.js cuts them, Matter.js gives them weight. Loads only when the section
 * is near, rests when everything has settled, and holds still with reduced motion.
 */
export function PiecePit() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let live = true, stop = () => {};
    const near = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      near.disconnect();
      void start(el, () => live).then((end) => { if (live) stop = end; else end(); }).catch(() => {});
    }, { rootMargin: "10% 0px" });
    near.observe(el);
    return () => { live = false; near.disconnect(); stop(); };
  }, []);
  return (
    <section className="piece-pit" aria-labelledby="piece-pit-title">
      <div className="ryvo-section-title"><h2 id="piece-pit-title">YOUR ART.<br /><span className="section-keyword-pink">IN THEIR</span> <span className="section-keyword-green">HANDS.</span></h2><p>Every piece is part of a real artwork. Pick one up.</p></div>
      <canvas ref={canvas} aria-hidden="true" />
    </section>
  );
}

async function start(el: HTMLCanvasElement, live: () => boolean): Promise<() => void> {
  const [matter, { cutJigsaw, bakePiece }, images] = await Promise.all([import("matter-js"), import("@/lib/jigsaw"), Promise.all(ART.map(loadImage))]);
  if (!live()) return () => {};
  const { Bodies, Body: B, Composite, Constraint: Link, Engine, Query, Sleeping } = matter.default ?? matter;
  const calm = prefersCalm(), ratio = Math.min(2, window.devicePixelRatio), ctx = el.getContext("2d")!;
  let W = el.clientWidth, H = el.clientHeight;
  const small = W < 700, side = small ? 66 : 104, count = small ? 14 : 24, sheet = side * CUT;
  const cuts = cutJigsaw(CUT, CUT, sheet, sheet);
  const engine = Engine.create({ enableSleeping: true, gravity: { x: 0, y: 1.1 } });

  const pieces = Array.from({ length: count }, (_, i) => {
    const cut = cuts[(i * 4 + Math.floor(i / 6)) % cuts.length];
    const body = Bodies.rectangle(W * (0.08 + 0.84 * (((i * 7) % count) / count)), -side * (0.6 + i * 0.45), side * 1.06, side * 1.06, { restitution: 0.28, friction: 0.5, frictionAir: 0.012, angle: ((i * 5) % 9) / 3 - 1.4, chamfer: { radius: 10 } });
    // The drawing is centred on the square cell, so knobs overlap neighbours a little, like a real pile.
    return { body, art: bakePiece(cut, images[i % images.length], sheet, sheet, ratio), w: cut.w + 2, h: cut.h + 2, ox: cut.x - 1 - (cut.col + 0.5) * side, oy: cut.y - 1 - (cut.row + 0.5) * side };
  });
  const bodies = pieces.map((p) => p.body);
  let walls: Body[] = [];
  const fit = () => {
    W = el.clientWidth; H = el.clientHeight;
    el.width = W * ratio; el.height = H * ratio;
    if (walls.length) Composite.remove(engine.world, walls);
    const wall = { isStatic: true };
    walls = [Bodies.rectangle(W / 2, H + 50, W + 400, 100, wall), Bodies.rectangle(-50, H / 2 - 1500, 100, H + 4000, wall), Bodies.rectangle(W + 50, H / 2 - 1500, 100, H + 4000, wall)];
    Composite.add(engine.world, walls);
    bodies.forEach((b) => { if (b.position.x > W - side / 2) B.setPosition(b, { x: W - side, y: b.position.y }); Sleeping.set(b, false); });
  };
  const paint = () => {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, W, H);
    for (const p of pieces) {
      const { x, y } = p.body.position, c = Math.cos(p.body.angle) * ratio, s = Math.sin(p.body.angle) * ratio;
      ctx.setTransform(c, s, -s, c, x * ratio, y * ratio);
      ctx.drawImage(p.art, p.ox, p.oy, p.w, p.h);
    }
  };
  fit(); Composite.add(engine.world, bodies);

  if (calm) {
    const settle = () => { for (let i = 0; i < 420; i++) Engine.update(engine, STEP); paint(); };
    settle();
    const ro = new ResizeObserver(() => { if (el.clientWidth !== W) { fit(); settle(); } });
    ro.observe(el);
    return () => { ro.disconnect(); Engine.clear(engine); };
  }

  let frame = 0, last = 0, owed = 0, visible = true, held: Constraint | null = null;
  const tick = (now: number) => {
    frame = 0;
    owed = Math.min(owed + (now - (last || now)), STEP * 4); last = now;
    while (owed >= STEP) { Engine.update(engine, STEP); owed -= STEP; }
    paint();
    if (visible && (held || bodies.some((b) => !b.isSleeping))) frame = requestAnimationFrame(tick); else last = 0;
  };
  const wake = () => { if (visible && !frame) { last = 0; frame = requestAnimationFrame(tick); } };
  const at = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: PointerEvent) => {
    if (e.button) return;
    const point = at(e), body = Query.point(bodies, point).at(-1);
    if (!body) return;
    el.setPointerCapture(e.pointerId); el.classList.add("is-holding");
    bodies.forEach((b) => Sleeping.set(b, false));
    held = Link.create({ pointA: point, bodyB: body, pointB: { x: point.x - body.position.x, y: point.y - body.position.y }, length: 0, stiffness: 0.16, damping: 0.08 });
    Composite.add(engine.world, held); wake();
  };
  const move = (e: PointerEvent) => {
    const point = at(e);
    if (held) { held.pointA = { x: Math.min(W, Math.max(0, point.x)), y: Math.min(H, point.y) }; return; }
    if (e.pointerType === "mouse") el.style.cursor = Query.point(bodies, point).length ? "grab" : "";
  };
  const up = () => { if (!held) return; Composite.remove(engine.world, held); held = null; el.classList.remove("is-holding"); };
  el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); });
  seen.observe(el);
  const ro = new ResizeObserver(() => { if (el.clientWidth !== W || el.clientHeight !== H) { fit(); wake(); } });
  ro.observe(el);
  wake();
  return () => {
    cancelAnimationFrame(frame); seen.disconnect(); ro.disconnect(); Engine.clear(engine);
    el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
  };
}
