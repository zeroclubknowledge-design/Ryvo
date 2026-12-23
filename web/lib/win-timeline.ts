import { getProject, types, type IProjectConfig } from "@theatre/core";

/**
 * The winning moment as one Theatre.js sequence. Change a time here and the
 * canvas, the light and the card stay in step. Each row: [seconds, value];
 * the curve eases from one row to the next.
 */
export const WIN_SECONDS = 3.4;
const TRACKS = {
  assemble: [[0, 0], [1.5, 1]],
  glow: [[1.1, 0], [1.6, 1], [3.4, 0.45]],
  burst: [[1.45, 0], [3.4, 1]],
  card: [[1.55, 0], [2.05, 1]],
} as const;
export type WinValues = Record<keyof typeof TRACKS, number>;

const linear = new Set(["assemble", "burst"]); // these two are eased per piece on the canvas
const trackData: Record<string, unknown> = {}, trackIdByPropPath: Record<string, string> = {};
for (const [name, rows] of Object.entries(TRACKS)) {
  const [x1, y1, x2, y2] = linear.has(name) ? [0.33, 0.33, 0.67, 0.67] : [0.23, 1, 0.32, 1];
  trackIdByPropPath[JSON.stringify([name])] = name;
  trackData[name] = {
    type: "BasicKeyframedTrack", __debugName: name,
    keyframes: rows.map(([position, value], i) => ({ id: `${name}${i}`, position, value, connectedRight: i < rows.length - 1, handles: [x2, y2, x1, y1], type: "bezier" })),
  };
}
const state: IProjectConfig["state"] = {
  definitionVersion: "0.4.0", revisionHistory: ["ryvo-win-1"],
  sheetsById: { Win: { staticOverrides: { byObject: {} }, sequence: { type: "PositionalSequence", length: WIN_SECONDS, subUnitsPerUnit: 30, tracksByObject: { Scene: { trackData, trackIdByPropPath } } } } },
};

// Theatre allows one definition per scene, so replays share it.
function open() {
  const project = getProject("RYVO", { state }), sheet = project.sheet("Win");
  const number = () => types.number(0, { range: [0, 1] });
  return { project, sheet, scene: sheet.object("Scene", { assemble: number(), glow: number(), burst: number(), card: number() }) };
}
let opened: ReturnType<typeof open> | null = null;

/** Plays the sequence from the start; returns a function that stops it. */
export function playWin(onValues: (values: WinValues) => void) {
  const { project, sheet, scene } = (opened ??= open());
  let live = true;
  const off = scene.onValuesChange(onValues);
  void project.ready.then(() => { if (!live) return; sheet.sequence.position = 0; void sheet.sequence.play(); });
  return () => { live = false; off(); sheet.sequence.pause(); };
}
