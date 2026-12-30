/** The RYVO mark as outlines, back to front, in a 100 × 100 box. Traced from public/ryvo-logo.png. */
type Piece = { name: "pink" | "charcoal" | "green"; color: string; points: [number, number][] };

const raw: [Piece["name"], string, [number, number][]][] = [
  ["pink", "#f828f8", [[262, 412], [935, 290], [950, 400], [1338, 326], [1345, 690], [880, 772], [866, 678], [262, 795]]],
  ["charcoal", "#26262a", [[295, 965], [922, 696], [952, 798], [1318, 638], [1407, 985], [958, 1190], [925, 1096], [387, 1332]]],
  ["green", "#60b800", [[650, 996], [1294, 1215], [1240, 1312], [1622, 1440], [1442, 1776], [986, 1610], [1040, 1512], [466, 1322]]],
];
// The three pieces together span 262–1622 by 290–1776 in the traced image.
const SPAN = 1486, LEFT = (262 + 1622 - SPAN) / 2, TOP = 290;
export const RYVO_MARK: Piece[] = raw.map(([name, color, points]) => ({
  name, color, points: points.map(([x, y]) => [((x - LEFT) / SPAN) * 100, ((y - TOP) / SPAN) * 100]),
}));
