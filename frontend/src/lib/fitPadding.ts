/* `fitView` padding, as shares of the pane. xyflow 13 reads a bare number as
   pixels; these percentages keep the framing the xyflow 12 ratios gave. */
const fromRatio = (ratio: number) => `${(50 * ratio) / (1 + ratio)}%` as const;

export const FIT_PADDING = {
  graph: fromRatio(0.16),
  proposal: fromRatio(0.2),
  dock: fromRatio(0.22),
};
