/** "1 needs you", "2 need you": the one wording for a page's own count of inbox rows. */
export function needsYouWords(n: number): string {
  return `${n} ${n === 1 ? "needs" : "need"} you`;
}
