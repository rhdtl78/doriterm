/** A count with its word: "1 tab", "2 tabs". */
export const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
