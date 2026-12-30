"use client";

import { useEffect, useRef } from "react";
import { SOLAR_ICONS } from "@/lib/solar-icons.generated";
import { prefersCalm } from "@/lib/motion";
import { useNear } from "./hooks";
import { RYVO_MARK } from "./ryvo-mark";

type Draw = (pen: CanvasRenderingContext2D, width: number, height: number, font: string) => void | Promise<void>;
type Dot = { x: number; y: number; fromX: number; fromY: number; wait: number; phase: number; size: number };

/**
 * Any drawing, redrawn as points of light. It is made once off screen, its
 * painted pixels become dots, and the dots fly in the first time it is seen,
 * then twinkle. A mouse or finger pushes them aside. `draw` must be stable.
 */
export function DottedDrawing({ draw, gap = 4, className = "" }: { draw: Draw; gap?: number; className?: string }) {
  const [ref, near] = useNear<HTMLCanvasElement>("0px");
  const wake = useRef<(on: boolean) => void>(() => {});

  useEffect(() => {
    const canvas = ref.current, context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const lively = !prefersCalm(), ratio = Math.min(2, window.devicePixelRatio || 1);
    let dots: Dot[] = [], width = 0, height = 0, frame = 0, on = false, began = 0, turn = 0, known = 0;
    const touch = { x: 0, y: 0, reach: 70, pressing: false, force: 0 };

    const paint = (now: number) => {
      frame = 0;
      if (on && !began) began = now;
      const age = lively ? (began ? (now - began) / 1000 : 0) : 99;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = "#fff";
      touch.force += ((touch.pressing ? 1 : 0) - touch.force) * (touch.pressing ? 0.22 : 0.06);
      if (touch.force < 0.004) touch.force = 0;
      // Measured each frame, because the page can scroll under a resting finger.
      const box = touch.force ? canvas.getBoundingClientRect() : null, { reach } = touch;
      for (const dot of dots) {
        const raw = Math.min(1, Math.max(0, (age - dot.wait) / 1.3));
        if (!raw) continue;
        const arrive = 1 - Math.pow(1 - raw, 4);
        let x = dot.fromX + (dot.x - dot.fromX) * arrive, y = dot.fromY + (dot.y - dot.fromY) * arrive;
        if (box) {
          const awayX = x - (touch.x - box.left), awayY = y - (touch.y - box.top), distance = Math.hypot(awayX, awayY);
          if (distance < reach && distance > 0) {
            const push = Math.pow(1 - distance / reach, 2) * reach * 0.42 * touch.force;
            x += (awayX / distance) * push;
            y += (awayY / distance) * push;
          }
        }
        const shine = lively ? 0.5 + 0.5 * Math.sin(now / 620 + dot.phase) : 0.7;
        context.globalAlpha = arrive * (0.35 + 0.65 * shine * shine);
        const size = dot.size * (0.8 + shine * 0.5);
        context.fillRect(x - size / 2, y - size / 2, size, size);
      }
      if (on && lively) frame = requestAnimationFrame(paint);
    };
    const request = () => { if (!frame) frame = requestAnimationFrame(paint); };
    wake.current = (next) => { on = next; if (on) request(); };

    const build = async () => {
      const mine = ++turn;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;
      const sheet = document.createElement("canvas");
      sheet.width = width;
      sheet.height = height;
      const pen = sheet.getContext("2d", { willReadFrequently: true })!;
      await draw(pen, width, height, getComputedStyle(canvas).fontFamily);
      if (mine !== turn) return;
      const { data } = pen.getImageData(0, 0, width, height);
      const next: Dot[] = [];
      // One dot per cell, wherever the drawing touches it: an even, beaded line.
      for (let cellY = 0; cellY < height; cellY += gap) for (let cellX = 0; cellX < width; cellX += gap) {
        let sumX = 0, sumY = 0, count = 0;
        for (let y = cellY; y < Math.min(height, cellY + gap); y++) for (let x = cellX; x < Math.min(width, cellX + gap); x++) {
          if (data[(y * width + x) * 4 + 3] < 90) continue;
          sumX += x; sumY += y; count++;
        }
        if (!count) continue;
        const x = sumX / count, y = sumY / count, angle = Math.random() * Math.PI * 2, far = 40 + Math.random() * 160;
        next.push({ x, y, fromX: x + Math.cos(angle) * far, fromY: y + Math.sin(angle) * far, wait: (x / width) * 0.5 + Math.random() * 0.5, phase: Math.random() * 6.28, size: Math.random() < 0.12 ? 2.1 : 1.25 });
      }
      dots = next;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      request();
    };

    const size = new ResizeObserver(() => {
      if (canvas.clientWidth === known) return;
      known = canvas.clientWidth;
      void build();
    });
    size.observe(canvas);
    const feel = (x: number, y: number, reach: number) => { Object.assign(touch, { x, y, reach, pressing: true }); };
    const release = () => { touch.pressing = false; };
    const onMouse = (event: PointerEvent) => { if (event.pointerType === "mouse") feel(event.clientX, event.clientY, 70); };
    // Touch events, not pointer events: the browser cancels a pointer once the finger starts scrolling.
    const onTouch = (event: TouchEvent) => { const finger = event.touches[0]; if (finger) feel(finger.clientX, finger.clientY, 84); };
    if (lively) {
      window.addEventListener("pointermove", onMouse, { passive: true });
      document.documentElement.addEventListener("mouseleave", release);
      window.addEventListener("touchstart", onTouch, { passive: true });
      window.addEventListener("touchmove", onTouch, { passive: true });
      window.addEventListener("touchend", release);
      window.addEventListener("touchcancel", release);
    }
    return () => {
      turn++;
      cancelAnimationFrame(frame);
      size.disconnect();
      window.removeEventListener("pointermove", onMouse);
      document.documentElement.removeEventListener("mouseleave", release);
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("touchend", release);
      window.removeEventListener("touchcancel", release);
      wake.current = () => {};
    };
  }, [draw, gap, ref]);

  useEffect(() => wake.current(near), [near]);
  return <canvas ref={ref} aria-hidden="true" className={`rs-dotted ${className}`} />;
}

const drawIcon = (name: string): Draw => async (pen, width, height) => {
  const size = Math.round(Math.min(width, height) * 0.86);
  const art = SOLAR_ICONS[name].replaceAll("currentColor", "#fff").replace(/stroke-width="[^"]*"/g, `stroke-width="${36 / size}"`).replace(/ opacity="[^"]*"/g, "");
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none">${art}</svg>`)}`;
  await image.decode().catch(() => undefined);
  if (image.naturalWidth) pen.drawImage(image, (width - size) / 2, (height - size) / 2);
};

/** The RYVO mark: each piece hides the outline of the one behind it, as in the logo. */
const drawMark: Draw = (pen, width, height) => {
  const size = Math.min(width, height) * 0.86;
  pen.translate((width - size) / 2, (height - size) / 2);
  pen.scale(size / 100, size / 100);
  pen.lineWidth = 110 / size;
  for (const { points } of RYVO_MARK) {
    pen.beginPath();
    points.forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
    pen.closePath();
    pen.globalCompositeOperation = "destination-out";
    pen.fill();
    pen.globalCompositeOperation = "source-over";
    pen.stroke();
  }
};

/** The Universal Piece, as on every board. */
const drawPiece: Draw = (pen, width, height) => {
  const size = Math.min(width, height);
  pen.translate((width - size) / 2, (height - size) / 2);
  pen.scale(size / 100, size / 100);
  pen.lineWidth = 110 / size;
  pen.stroke(new Path2D("M22 32H41a9.5 9.5 0 1 1 19 0H80v19a9.5 9.5 0 1 1 0 19v20H22ZM51 47v26M38 60h26M41.8 50.8l18.4 18.4M60.2 50.8 41.8 69.2"));
};

const drawName: Draw = async (pen, width, height, font) => {
  await document.fonts?.load(`650 100px ${font}`, "RYVO").catch(() => undefined);
  pen.font = `650 100px ${font}`;
  const size = (100 * width * 0.985) / pen.measureText("RYVO").width;
  pen.font = `650 ${size}px ${font}`;
  pen.textAlign = "center";
  pen.lineWidth = 2.6;
  const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = pen.measureText("RYVO");
  const at = (height + up - down) / 2;
  pen.strokeText("RYVO", width / 2, at);
  // The font's strokes overlap inside each letter; clearing the inside leaves only the outline.
  pen.globalCompositeOperation = "destination-out";
  pen.fillText("RYVO", width / 2, at);
};

const DRAWINGS: Record<string, Draw> = { mark: drawMark, piece: drawPiece, name: drawName };
/** `mark`, `piece`, `name`, or the name of any icon in RYVO's set. */
export function Dotted({ what }: { what: string }) {
  DRAWINGS[what] ??= drawIcon(what);
  return <DottedDrawing draw={DRAWINGS[what]} gap={what === "name" ? 5 : 3} className={what === "name" ? "rs-name" : ""} />;
}
