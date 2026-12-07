/**
 * The prize pool a competition shows once its seats stop selling (active or ended):
 * the winners' share of entry money paid in, plus any prize the creator or admin
 * sponsored. Free joins only bump the seat count, so the stored `prize` can still
 * read 0 on a full free competition; the sponsored prize must still show.
 * Amounts use the app's money units (micro-USDC / 10,000).
 */
export function lockedPrizePool(c: { prize: number; fundedWinnerMicro?: number; sponsorMicro?: number }) {
  const funded = Math.floor(Number(c.fundedWinnerMicro ?? 0) / 10000);
  const sponsor = Math.floor(Number(c.sponsorMicro ?? 0) / 10000);
  return Math.max(Number(c.prize) || 0, funded + sponsor);
}
