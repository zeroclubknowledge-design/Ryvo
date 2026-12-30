"use client";

import { Canvas, useFrame, type RootState } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RYVO_MARK } from "./ryvo-mark";

/** One piece of the mark: a pale rim with the coloured face set into it, like the logo's outline. */
function build(points: [number, number][]) {
  const at = points.map(([x, y]) => new THREE.Vector2((x - 50) / 50, (50 - y) / 50));
  const inset = at.map((p, i) => {
    // Move each corner inwards along both of its edges, so the rim is the same width all round.
    const a = at[(i - 1 + at.length) % at.length], b = at[(i + 1) % at.length], w = 0.034;
    const n1 = new THREE.Vector2(p.y - a.y, a.x - p.x).normalize(), n2 = new THREE.Vector2(b.y - p.y, p.x - b.x).normalize();
    const sign = THREE.ShapeUtils.area(at) > 0 ? -1 : 1, k = w / Math.max(0.35, 1 + n1.dot(n2));
    return new THREE.Vector2(p.x + (n1.x + n2.x) * k * sign, p.y + (n1.y + n2.y) * k * sign);
  });
  const solid = (list: THREE.Vector2[], depth: number) => new THREE.ExtrudeGeometry(new THREE.Shape(list), { depth, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.014, bevelSegments: 4 });
  return { rim: solid(at, 0.12), face: solid(inset, 0.15) };
}

/** Soft studio reflections, generated rather than downloaded. */
function lightStudio({ gl, scene }: RootState) {
  const generator = new THREE.PMREMGenerator(gl);
  scene.environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
  generator.dispose();
}

function Mark({ onReady }: { onReady: () => void }) {
  const group = useRef<THREE.Group>(null), pieces = useRef<(THREE.Group | null)[]>([]);
  const solids = useMemo(() => RYVO_MARK.map(({ points }) => build(points)), []);
  const pointer = useRef({ x: 0, y: 0 }), lean = useRef({ x: 0, y: 0 }), age = useRef(0);
  useEffect(() => () => solids.forEach(({ rim, face }) => { rim.dispose(); face.dispose(); }), [solids]);
  useEffect(() => {
    // The whole window, not just the canvas: the mark notices you coming.
    const onMove = (event: PointerEvent) => { pointer.current = { x: (event.clientX / innerWidth) * 2 - 1, y: (event.clientY / innerHeight) * 2 - 1 }; };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);
  useFrame((_, delta) => {
    if (!group.current) return;
    if (!age.current) onReady();
    age.current += Math.min(delta, 0.05);
    const t = age.current, ease = 1 - Math.exp(-delta * 5);
    lean.current.x += (pointer.current.y * 0.35 - lean.current.x) * ease;
    lean.current.y += (pointer.current.x * 0.6 - lean.current.y) * ease;
    group.current.rotation.set(lean.current.x + Math.sin(t * 0.8) * 0.05, lean.current.y + Math.sin(t * 0.55) * 0.26, 0);
    // The three pieces arrive one after another and settle on top of each other.
    pieces.current.forEach((piece, i) => {
      if (!piece) return;
      const p = 1 - Math.pow(1 - Math.min(1, Math.max(0, (t - i * 0.16) / 1.1)), 4);
      piece.position.set((i - 1) * 0.9 * (1 - p), (1 - i) * 0.5 * (1 - p), (i - 1) * 0.2 + (1 - p) * 1.4 + Math.sin(t * 0.9 + i) * 0.015);
      piece.rotation.z = (i - 1) * 0.7 * (1 - p);
      piece.scale.setScalar(0.5 + 0.5 * p);
    });
  });
  return (
    <group ref={group}>
      {RYVO_MARK.map(({ name, color }, i) => (
        <group key={name} ref={(el) => { pieces.current[i] = el; }}>
          <mesh geometry={solids[i].rim}><meshPhysicalMaterial color="#efe9ea" roughness={0.4} envMapIntensity={0.45} /></mesh>
          <mesh geometry={solids[i].face}><meshPhysicalMaterial color={color} metalness={0.2} roughness={0.26} clearcoat={0.5} clearcoatRoughness={0.3} envMapIntensity={0.32} /></mesh>
        </group>
      ))}
    </group>
  );
}

/** The RYVO mark as a solid object that turns towards the pointer. */
export default function MarkScene({ active, onReady }: { active: boolean; onReady: () => void }) {
  return (
    <Canvas flat onCreated={lightStudio} frameloop={active ? "always" : "never"} dpr={[1, 2]} camera={{ position: [0, 0, 4.3], fov: 34 }} gl={{ alpha: true, antialias: true, powerPreference: "low-power" }} style={{ pointerEvents: "none" }}>
      <directionalLight position={[1.5, 3, 4]} intensity={0.9} /><Mark onReady={onReady} />
    </Canvas>
  );
}
