import paper from "paper/dist/paper-core";

/**
 * Interlocking jigsaw pieces, cut with Paper.js: each shared edge gets a knob
 * that is joined to one piece and cut out of its neighbour, so the pieces fit
 * together exactly. Client only.
 */
export type JigsawPiece = { col: number; row: number; path: string; /** Bounds including knobs. */ x: number; y: number; w: number; h: number };

export function cutJigsaw(cols: number, rows: number, width: number, height: number): JigsawPiece[] {
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  const cw = width / cols, ch = height / rows, r = Math.min(cw, ch) * 0.17;
  // out = the knob belongs to the left/top piece; otherwise to its neighbour.
  const vertical = (c: number, row: number) => (c * 7 + row * 5) % 3 !== 0;
  const horizontal = (c: number, row: number) => (c * 5 + row * 3) % 4 < 2;
  const knob = (x: number, y: number) => new scope.Path.Circle({ center: [x, y], radius: r, insert: false });
  const pieces: JigsawPiece[] = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const x = col * cw, y = row * ch, mx = x + cw / 2, my = y + ch / 2;
    let shape: paper.PathItem = new scope.Path.Rectangle({ point: [x, y], size: [cw, ch], insert: false });
    const edge = (own: boolean, kx: number, ky: number) => {
      shape = own ? shape.unite(knob(kx, ky), { insert: false }) : shape.subtract(knob(kx, ky), { insert: false });
    };
    if (col < cols - 1) { const out = vertical(col, row); edge(out, x + cw + (out ? 1 : -1) * r * 0.6, my); }
    if (col > 0) { const out = !vertical(col - 1, row); edge(out, x - (out ? 1 : -1) * r * 0.6, my); }
    if (row < rows - 1) { const out = horizontal(col, row); edge(out, mx, y + ch + (out ? 1 : -1) * r * 0.6); }
    if (row > 0) { const out = !horizontal(col, row - 1); edge(out, mx, y - (out ? 1 : -1) * r * 0.6); }
    const b = shape.bounds;
    pieces.push({ col, row, path: shape.pathData, x: b.x, y: b.y, w: b.width, h: b.height });
  }
  scope.project.remove();
  return pieces;
}

/** Bakes one piece of a picture (cropped to fill width × height) onto its own canvas. */
export function bakePiece(piece: JigsawPiece, image: HTMLImageElement | null, width: number, height: number, scale: number) {
  const canvas = document.createElement("canvas"), pad = 1;
  canvas.width = Math.ceil((piece.w + pad * 2) * scale); canvas.height = Math.ceil((piece.h + pad * 2) * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale); ctx.translate(pad - piece.x, pad - piece.y);
  const shape = new Path2D(piece.path);
  ctx.save(); ctx.clip(shape);
  if (image) {
    const fit = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * fit, h = image.naturalHeight * fit;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  } else {
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, "#f7a6ef"); g.addColorStop(0.5, "#8d5fe0"); g.addColorStop(1, "#a8e36a");
    ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
  ctx.strokeStyle = "#ffffff4d"; ctx.lineWidth = 1; ctx.stroke(shape);
  return canvas;
}
