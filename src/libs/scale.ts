/** The top of a load axis: the first round percentage that fits the highest value. */
export const loadScale = (highest: number): number =>
  [0.01, 0.02, 0.05, 0.1, 0.2, 0.5].find((step) => step >= highest) ?? Math.max(1, highest);
