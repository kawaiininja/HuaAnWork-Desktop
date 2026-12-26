/** 内外层跟随滚动的唯一判定（规格 §4.4）：粘底由 onScroll 维护，跟随只由内容修订递增触发。 */
export const INNER_PIN_THRESHOLD_PX = 24;
export const OUTER_PIN_THRESHOLD_PX = 48;

export function isPinnedToBottom(
  metrics: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx: number,
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= thresholdPx;
}

export function shouldFollowContent(previousRevision: number, revision: number, pinned: boolean): boolean {
  return revision > previousRevision && pinned;
}
