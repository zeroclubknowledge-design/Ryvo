/** Free draws per player: one third of the board (rounded up) for free
 *  competitions created since the rule changed; older free competitions
 *  carry no `freeDraws` and keep their full set. Paid competitions have none. */
export function freeDrawsOf(c: { fee: number; total: number; freeDraws?: number }) {
  if (c.fee) return 0;
  return typeof c.freeDraws === "number" ? Math.max(0, c.freeDraws) : c.total;
}

/** Free draws a new free competition with `total` pieces will give. */
export const freeThird = (total: number) => Math.ceil(Math.max(0, total) / 3);
