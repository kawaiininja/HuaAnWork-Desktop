export const SETTINGS_PANEL_SAFE_MARGIN = 12;

export type PanelRect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

export type PanelOffset = {
  readonly x: number;
  readonly y: number;
};

export type ClampSettingsPanelInput = {
  readonly bounds: PanelRect;
  readonly panelAtZero: PanelRect;
  readonly requested: PanelOffset;
  readonly safeMargin?: number;
};

function normalizeNumber(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return value;
}

function clampAxis(
  boundsStart: number,
  boundsEnd: number,
  panelStart: number,
  panelEnd: number,
  requested: number,
  safeMargin: number,
  overflowPin: "start" | "end",
): number {
  const bStart = normalizeNumber(boundsStart);
  const bEnd = normalizeNumber(boundsEnd);
  const pStart = normalizeNumber(panelStart);
  const pEnd = normalizeNumber(panelEnd);
  const req = normalizeNumber(requested);
  const free = (bEnd - bStart) - (pEnd - pStart);
  if (free < 0) {
    return normalizeNumber(overflowPin === "end" ? bEnd - pEnd : bStart - pStart);
  }
  const margin = Math.min(safeMargin, Math.max(0, free / 2));
  const lo = bStart + margin - pStart;
  const hi = bEnd - margin - pEnd;
  // Guard against IEEE-754 1-ULP inversion (lo > hi by ~1e-15) on subpixel DOMRects when margin === free / 2.
  const min = Math.min(lo, hi);
  const max = Math.max(lo, hi);
  return normalizeNumber(Math.min(max, Math.max(min, req)));
}

export function panelRectAtZero(currentRect: PanelRect, currentOffset: PanelOffset): PanelRect {
  const dx = normalizeNumber(currentOffset.x);
  const dy = normalizeNumber(currentOffset.y);
  return {
    left: normalizeNumber(normalizeNumber(currentRect.left) - dx),
    top: normalizeNumber(normalizeNumber(currentRect.top) - dy),
    right: normalizeNumber(normalizeNumber(currentRect.right) - dx),
    bottom: normalizeNumber(normalizeNumber(currentRect.bottom) - dy),
  };
}

export function clampSettingsPanelOffset({
  bounds,
  panelAtZero,
  requested,
  safeMargin = SETTINGS_PANEL_SAFE_MARGIN,
}: ClampSettingsPanelInput): PanelOffset {
  const margin = Math.max(0, normalizeNumber(safeMargin));
  return {
    x: clampAxis(bounds.left, bounds.right, panelAtZero.left, panelAtZero.right, requested.x, margin, "end"),
    y: clampAxis(bounds.top, bounds.bottom, panelAtZero.top, panelAtZero.bottom, requested.y, margin, "start"),
  };
}
