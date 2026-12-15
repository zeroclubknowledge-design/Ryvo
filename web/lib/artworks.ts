/**
 * Competitions hold 1 to 3 artworks, each split into the same number of pieces.
 * `total` is every piece in play; `artPieces` the pieces in one artwork; piece
 * p belongs to artwork floor(p / artPieces). Completing any one artwork wins a
 * slot. Each piece has copies for half the players (rounded up), so not every
 * player can finish. The database (migration 44) applies the same rules.
 */
export const MAX_ARTWORKS = 3;

export type ArtworkGame = { total: number; artPieces?: number; theme: string; extraArtworks?: string[]; capacity: number };

/** Copies of each piece: half the players, rounded up. */
export const pieceCopies = (players: number) => Math.max(1, Math.ceil(Math.max(0, players) / 2));

export const piecesPerArtwork = (c: Pick<ArtworkGame, "total" | "artPieces">) =>
  c.artPieces && c.artPieces > 0 && c.artPieces <= c.total ? c.artPieces : c.total;

export const artworkCount = (c: Pick<ArtworkGame, "total" | "artPieces">) =>
  Math.max(1, Math.floor(c.total / piecesPerArtwork(c)));

/** Artwork themes in order: artwork 1, then the extra uploads. */
export const artworkThemes = (c: Pick<ArtworkGame, "theme" | "extraArtworks" | "total" | "artPieces">) =>
  [c.theme, ...(c.extraArtworks ?? []).map((path) => `art:${path}`)].slice(0, artworkCount(c));

/** Every copy in the game: copies per piece × every piece across all artworks. */
export const supplyOf = (c: Pick<ArtworkGame, "total" | "capacity">) => pieceCopies(c.capacity) * c.total;

/** "#05", or "Artwork 2 · #05" ("A2 #05" when short) with more than one artwork. */
export function pieceLabel(c: Pick<ArtworkGame, "total" | "artPieces">, piece: number, short = false) {
  const per = piecesPerArtwork(c);
  const no = `#${String((piece % per) + 1).padStart(2, "0")}`;
  if (artworkCount(c) < 2) return no;
  const art = Math.floor(piece / per) + 1;
  return short ? `A${art} ${no}` : `Artwork ${art} · ${no}`;
}

/** Where piece p sits: its artwork's theme and its slot within that artwork. */
export function piecePlace(c: Pick<ArtworkGame, "total" | "artPieces" | "theme" | "extraArtworks">, piece: number) {
  const per = piecesPerArtwork(c);
  return { theme: artworkThemes(c)[Math.floor(piece / per)] ?? c.theme, slot: piece % per, per };
}

/** Different pieces collected per artwork, given copies held of every piece. */
export function progressByArtwork(c: Pick<ArtworkGame, "total" | "artPieces">, counts: number[]) {
  const per = piecesPerArtwork(c);
  return Array.from({ length: artworkCount(c) }, (_, a) => counts.slice(a * per, a * per + per).filter((n) => n > 0).length);
}
