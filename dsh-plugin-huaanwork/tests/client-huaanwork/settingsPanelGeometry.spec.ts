import { describe, expect, test } from "vitest";
import {
  SETTINGS_PANEL_SAFE_MARGIN,
  clampSettingsPanelOffset,
  panelRectAtZero,
  type PanelOffset,
  type PanelRect,
} from "../../src/client-huaanwork/logic/settingsPanelGeometry.ts";

const STANDARD_BOUNDS: PanelRect = { left: 0, top: 0, right: 1200, bottom: 800 };
const CENTERED_PANEL: PanelRect = { left: 280, top: 100, right: 920, bottom: 700 };

function shiftRect(rect: PanelRect, offset: PanelOffset): PanelRect {
  return {
    left: rect.left + offset.x,
    top: rect.top + offset.y,
    right: rect.right + offset.x,
    bottom: rect.bottom + offset.y,
  };
}

describe("settingsPanelGeometry", () => {
  test("exports the 12px safe margin constant", () => {
    expect(SETTINGS_PANEL_SAFE_MARGIN).toBe(12);
  });

  test("clamps normal center, all 4 edges, and all 4 diagonals independently per axis", () => {
    // panelAtZero: 640x600 inside 1200x800 => x in [-268, 268], y in [-88, 88]
    const minX = STANDARD_BOUNDS.left + SETTINGS_PANEL_SAFE_MARGIN - CENTERED_PANEL.left;
    const maxX = STANDARD_BOUNDS.right - SETTINGS_PANEL_SAFE_MARGIN - CENTERED_PANEL.right;
    const minY = STANDARD_BOUNDS.top + SETTINGS_PANEL_SAFE_MARGIN - CENTERED_PANEL.top;
    const maxY = STANDARD_BOUNDS.bottom - SETTINGS_PANEL_SAFE_MARGIN - CENTERED_PANEL.bottom;

    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: 40, y: -25 },
      }),
    ).toEqual({ x: 40, y: -25 });

    // Edges
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: 40, y: -500 },
      }),
    ).toEqual({ x: 40, y: minY });
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: -30, y: 500 },
      }),
    ).toEqual({ x: -30, y: maxY });
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: -900, y: 20 },
      }),
    ).toEqual({ x: minX, y: 20 });
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: 900, y: -15 },
      }),
    ).toEqual({ x: maxX, y: -15 });

    // Diagonals
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: -900, y: -500 },
      }),
    ).toEqual({ x: minX, y: minY });
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: 900, y: -500 },
      }),
    ).toEqual({ x: maxX, y: minY });
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: -900, y: 500 },
      }),
    ).toEqual({ x: minX, y: maxY });
    expect(
      clampSettingsPanelOffset({
        bounds: STANDARD_BOUNDS,
        panelAtZero: CENTERED_PANEL,
        requested: { x: 900, y: 500 },
      }),
    ).toEqual({ x: maxX, y: maxY });
  });

  test("preserves zero offset iff lo <= 0 <= hi, matching advanced-mode bounds.top = 32 thresholds", () => {
    const viewportW = 1000;
    const centeredPanelFor = (height: number, viewportH: number): PanelRect => ({
      left: 180,
      right: 820,
      top: (viewportH - height) / 2,
      bottom: (viewportH + height) / 2,
    });

    // freeY = 56: bounds [32, 600] (568), panel height 512 centered in [0, 600] => top 44, bottom 556
    const boundsAt56: PanelRect = { left: 0, top: 32, right: viewportW, bottom: 600 };
    const panelAt56 = centeredPanelFor(512, 600);
    expect(
      clampSettingsPanelOffset({
        bounds: boundsAt56,
        panelAtZero: panelAt56,
        requested: { x: 0, y: 0 },
      }),
    ).toEqual({ x: 0, y: 0 });

    // 24 <= freeY < 56: bounds [32, 600] (568), panel height 520 => freeY = 48, top 40 => lo = 4
    const panelAt48 = centeredPanelFor(520, 600);
    const shifted = clampSettingsPanelOffset({
      bounds: boundsAt56,
      panelAtZero: panelAt48,
      requested: { x: 0, y: 0 },
    });
    expect(shifted).toEqual({ x: 0, y: 4 });
    expect(panelAt48.top + shifted.y).toBe(boundsAt56.top + SETTINGS_PANEL_SAFE_MARGIN);

    // X preserves 0 when freeX === 24 (bounds width 664, panel width 640 centered)
    const boundsFreeX24: PanelRect = { left: 0, top: 0, right: 664, bottom: 600 };
    const panelFreeX24: PanelRect = { left: 12, top: 100, right: 652, bottom: 500 };
    expect(
      clampSettingsPanelOffset({
        bounds: boundsFreeX24,
        panelAtZero: panelFreeX24,
        requested: { x: 0, y: 0 },
      }),
    ).toEqual({ x: 0, y: 0 });
  });

  test("shrinks margin smoothly for free = 24, 0 < free < 24, and free = 0", () => {
    // free = 24 => margin = 12, panel starts offset left by 20 => lo = 20, hi = 20
    const bounds24: PanelRect = { left: 100, top: 50, right: 424, bottom: 374 };
    const panel24: PanelRect = { left: 92, top: 42, right: 392, bottom: 342 };
    expect(
      clampSettingsPanelOffset({
        bounds: bounds24,
        panelAtZero: panel24,
        requested: { x: -50, y: 50 },
      }),
    ).toEqual({ x: 20, y: 20 });

    // free = 10 (0 < free < 24) => margin = 5, centers panel in bounds regardless of requested
    const bounds10: PanelRect = { left: 0, top: 0, right: 310, bottom: 210 };
    const panel10: PanelRect = { left: 0, top: 0, right: 300, bottom: 200 };
    expect(
      clampSettingsPanelOffset({
        bounds: bounds10,
        panelAtZero: panel10,
        requested: { x: 100, y: -100 },
      }),
    ).toEqual({ x: 5, y: 5 });

    // free = 0 => margin = 0, exact flush fit
    const bounds0: PanelRect = { left: 20, top: 32, right: 320, bottom: 232 };
    const panel0: PanelRect = { left: 0, top: 12, right: 300, bottom: 212 };
    expect(
      clampSettingsPanelOffset({
        bounds: bounds0,
        panelAtZero: panel0,
        requested: { x: -999, y: 999 },
      }),
    ).toEqual({ x: 20, y: 20 });
  });

  test("pins overflowing X to right edge and overflowing Y to top edge while clamping the other axis", () => {
    // X overflows (panel width 640 > bounds width 500), Y fits (panel height 300 < bounds height 600)
    const boundsWideFail: PanelRect = { left: 10, top: 32, right: 510, bottom: 632 };
    const panelWideFail: PanelRect = { left: -70, top: 182, right: 570, bottom: 482 };
    const pinnedX = boundsWideFail.right - panelWideFail.right; // -60
    const minY = boundsWideFail.top + SETTINGS_PANEL_SAFE_MARGIN - panelWideFail.top; // -138
    const maxY = boundsWideFail.bottom - SETTINGS_PANEL_SAFE_MARGIN - panelWideFail.bottom; // 138

    expect(
      clampSettingsPanelOffset({
        bounds: boundsWideFail,
        panelAtZero: panelWideFail,
        requested: { x: -500, y: -500 },
      }),
    ).toEqual({ x: pinnedX, y: minY });
    expect(
      clampSettingsPanelOffset({
        bounds: boundsWideFail,
        panelAtZero: panelWideFail,
        requested: { x: 500, y: 500 },
      }),
    ).toEqual({ x: pinnedX, y: maxY });

    // Y overflows (panel height 600 > bounds height 448), X fits (panel width 400 < bounds width 900)
    const boundsTallFail: PanelRect = { left: 0, top: 32, right: 900, bottom: 480 };
    const panelTallFail: PanelRect = { left: 250, top: -60, right: 650, bottom: 540 };
    const pinnedY = boundsTallFail.top - panelTallFail.top; // 92
    const minX = boundsTallFail.left + SETTINGS_PANEL_SAFE_MARGIN - panelTallFail.left; // -238
    const maxX = boundsTallFail.right - SETTINGS_PANEL_SAFE_MARGIN - panelTallFail.right; // 238

    expect(
      clampSettingsPanelOffset({
        bounds: boundsTallFail,
        panelAtZero: panelTallFail,
        requested: { x: -900, y: 900 },
      }),
    ).toEqual({ x: minX, y: pinnedY });
    expect(
      clampSettingsPanelOffset({
        bounds: boundsTallFail,
        panelAtZero: panelTallFail,
        requested: { x: 900, y: -900 },
      }),
    ).toEqual({ x: maxX, y: pinnedY });
  });

  test("matches the 480px advanced-mode viewport formula (top gap 12px, bottom gap > 12px)", () => {
    const bounds: PanelRect = { left: 0, top: 32, right: 900, bottom: 480 };
    const panelAtZero: PanelRect = { left: 130, top: 35, right: 770, bottom: 445 };

    const result = clampSettingsPanelOffset({
      bounds,
      panelAtZero,
      requested: { x: 0, y: 0 },
    });
    const placed = shiftRect(panelAtZero, result);

    expect(result).toEqual({ x: 0, y: 9 });
    expect(placed.top - bounds.top).toBe(SETTINGS_PANEL_SAFE_MARGIN);
    expect(bounds.bottom - placed.bottom).toBe(26);
    expect(bounds.bottom - placed.bottom).toBeGreaterThan(placed.top - bounds.top);
  });

  test("handles tiny bounds, panel-only resize, floating-point near-boundary free space, non-finite inputs, and -0", () => {
    // Tiny bounds smaller than panel
    const tiny = clampSettingsPanelOffset({
      bounds: { left: 0, top: 32, right: 120, bottom: 100 },
      panelAtZero: { left: -260, top: -150, right: 380, bottom: 350 },
      requested: { x: -999, y: 999 },
    });
    expect(tiny).toEqual({ x: -260, y: 182 });

    // Panel-only resize (same bounds, taller panel)
    const bounds: PanelRect = { left: 0, top: 32, right: 1000, bottom: 600 };
    const shorter: PanelRect = { left: 180, top: 100, right: 820, bottom: 400 };
    const taller: PanelRect = { left: 180, top: 40, right: 820, bottom: 560 };
    const offsetShort = clampSettingsPanelOffset({
      bounds,
      panelAtZero: shorter,
      requested: { x: 0, y: 180 },
    });
    const offsetTall = clampSettingsPanelOffset({
      bounds,
      panelAtZero: taller,
      requested: { x: 0, y: offsetShort.y },
    });
    expect(offsetShort.y).toBe(180);
    expect(offsetTall.y).toBe(28);
    expect(taller.bottom + offsetTall.y).toBe(bounds.bottom - SETTINGS_PANEL_SAFE_MARGIN);

    // Floating-point near-boundary (0 < free < 24) never produces NaN/inverted jitter
    const fpBounds: PanelRect = { left: 0.1, top: 32.3, right: 310.4, bottom: 256.6 };
    const fpPanel: PanelRect = { left: 0.2, top: 32.1, right: 300.2, bottom: 242.1 };
    const fpResult = clampSettingsPanelOffset({
      bounds: fpBounds,
      panelAtZero: fpPanel,
      requested: { x: 5, y: 5 },
    });
    expect(Number.isFinite(fpResult.x)).toBe(true);
    expect(Number.isFinite(fpResult.y)).toBe(true);
    expect(fpResult.x).toBeCloseTo(5.05, 10);
    expect(fpResult.y).toBeCloseTo(7.35, 10);

    // Non-finite inputs and negative zero normalized cleanly
    const nonFinite = clampSettingsPanelOffset({
      bounds: STANDARD_BOUNDS,
      panelAtZero: CENTERED_PANEL,
      requested: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
    });
    expect(Object.is(nonFinite.x, 0)).toBe(true);
    expect(Object.is(nonFinite.y, 0)).toBe(true);

    const negZero = clampSettingsPanelOffset({
      bounds: STANDARD_BOUNDS,
      panelAtZero: CENTERED_PANEL,
      requested: { x: -0, y: -0 },
    });
    expect(Object.is(negZero.x, 0)).toBe(true);
    expect(Object.is(negZero.y, 0)).toBe(true);
  });

  test("panelRectAtZero subtracts currentOffset accurately and normalizes -0", () => {
    const zero = panelRectAtZero(
      { left: 320, top: 109, right: 960, bottom: 519 },
      { x: 40, y: 9 },
    );
    expect(zero).toEqual({ left: 280, top: 100, right: 920, bottom: 510 });

    const normalized = panelRectAtZero(
      { left: -0, top: 10, right: -0, bottom: 10 },
      { x: -0, y: 10 },
    );
    expect(Object.is(normalized.left, 0)).toBe(true);
    expect(Object.is(normalized.top, 0)).toBe(true);
    expect(Object.is(normalized.right, 0)).toBe(true);
    expect(Object.is(normalized.bottom, 0)).toBe(true);
  });

  test("guards IEEE-754 lo > hi inversion on subpixel DOMRects without throwing or jittering", () => {
    const bounds: PanelRect = {
      left: 0.2,
      top: 32.2,
      right: 300.59999999999997,
      bottom: 232.59999999999997,
    };
    const panelAtZero: PanelRect = {
      left: 0.22999999999999998,
      top: 32.23,
      right: 300.43,
      bottom: 232.43,
    };

    const freeX = (bounds.right - bounds.left) - (panelAtZero.right - panelAtZero.left);
    const marginX = Math.min(SETTINGS_PANEL_SAFE_MARGIN, Math.max(0, freeX / 2));
    const loX = bounds.left + marginX - panelAtZero.left;
    const hiX = bounds.right - marginX - panelAtZero.right;
    expect(freeX).toBeGreaterThanOrEqual(0);
    expect(loX).toBeGreaterThan(hiX);

    const low = clampSettingsPanelOffset({ bounds, panelAtZero, requested: { x: -100, y: -100 } });
    const mid = clampSettingsPanelOffset({ bounds, panelAtZero, requested: { x: 0, y: 0 } });
    const high = clampSettingsPanelOffset({ bounds, panelAtZero, requested: { x: 100, y: 100 } });

    const minX = Math.min(loX, hiX);
    const maxX = Math.max(loX, hiX);
    for (const res of [low, mid, high]) {
      expect(Number.isFinite(res.x)).toBe(true);
      expect(Number.isFinite(res.y)).toBe(true);
      expect(res.x).toBeGreaterThanOrEqual(minX);
      expect(res.x).toBeLessThanOrEqual(maxX);
    }
    expect(low.x).toBeCloseTo(high.x, 12);
    expect(low.x).toBe(minX);
    expect(high.x).toBe(maxX);

    // Normal free >= 24 case maintains strict lo < hi without inversion.
    const freeNormalX = (STANDARD_BOUNDS.right - STANDARD_BOUNDS.left) - (CENTERED_PANEL.right - CENTERED_PANEL.left);
    const marginNormalX = Math.min(SETTINGS_PANEL_SAFE_MARGIN, Math.max(0, freeNormalX / 2));
    const loNormalX = STANDARD_BOUNDS.left + marginNormalX - CENTERED_PANEL.left;
    const hiNormalX = STANDARD_BOUNDS.right - marginNormalX - CENTERED_PANEL.right;
    expect(freeNormalX).toBeGreaterThanOrEqual(24);
    expect(loNormalX).toBeLessThan(hiNormalX);
  });
});
