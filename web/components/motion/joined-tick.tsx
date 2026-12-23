"use client";

import { useEffect, useRef } from "react";
import { prefersCalm } from "@/lib/motion";

const ease = { i: { x: [0.32], y: [1] }, o: { x: [0.23], y: [1] } };
const still = (k: unknown) => ({ a: 0, k });
const transform = { ty: "tr", p: still([0, 0]), a: still([0, 0]), s: still([100, 100]), r: still(0), o: still(100) };
/** A ring that closes, then a tick that draws itself: Ryvo's own Lottie animation. */
const TICK = {
  v: "5.7.0", fr: 60, ip: 0, op: 54, w: 64, h: 64, nm: "Joined", ddd: 0, assets: [],
  layers: [{
    ddd: 0, ind: 1, ty: 4, nm: "tick", sr: 1, ip: 0, op: 54, st: 0, bm: 0,
    ks: { o: still(100), r: still(0), p: still([32, 32, 0]), a: still([0, 0, 0]), s: still([100, 100, 100]) },
    shapes: [
      { ty: "gr", it: [
        { ty: "sh", ks: still({ c: false, v: [[-11, 1], [-3.5, 8.5], [12, -8]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }) },
        { ty: "tm", s: still(0), e: { a: 1, k: [{ t: 20, s: [0], ...ease }, { t: 44, s: [100] }] }, o: still(0), m: 1 },
        { ty: "st", c: still([0.66, 0.89, 0.42, 1]), o: still(100), w: still(5), lc: 2, lj: 2 }, transform] },
      { ty: "gr", it: [
        { ty: "el", p: still([0, 0]), s: still([52, 52]) },
        { ty: "tm", s: still(0), e: { a: 1, k: [{ t: 0, s: [0], ...ease }, { t: 32, s: [100] }] }, o: still(0), m: 1 },
        { ty: "st", c: still([0.66, 0.89, 0.42, 1]), o: still(45), w: still(4), lc: 2, lj: 2 }, transform] },
    ],
  }],
};

/** Plays once, right after a player gets their place. */
export function JoinedTick({ size = 56 }: { size?: number }) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let live = true, stop = () => {};
    void import("lottie-web/build/player/lottie_light").then(({ default: lottie }) => {
      if (!live || !host.current) return;
      const calm = prefersCalm();
      const run = lottie.loadAnimation({ container: host.current, renderer: "svg", loop: false, autoplay: !calm, animationData: structuredClone(TICK) });
      if (calm) run.goToAndStop(53, true);
      stop = () => run.destroy();
    }).catch(() => {});
    return () => { live = false; stop(); };
  }, []);
  return <span ref={host} className="joined-tick" style={{ width: size, height: size }} aria-hidden="true" />;
}
