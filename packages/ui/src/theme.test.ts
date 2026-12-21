import { describe, expect, it } from "vitest";
import {
  logicalUiScale,
  panelFrameGeometry,
  resolveControlStyle,
  uiTheme,
  uiThemeCss,
  uiThemeCssText,
} from "./theme";

describe("Shared UI contract", () => {
  it("keeps the gameplay shell chamfers and traces within tiny/native viewport bounds", () => {
    for (const [width, height] of [
      [480, 600],
      [16, 10],
      [0, 0],
    ]) {
      const frame = panelFrameGeometry(width, height);
      for (const [x, y] of [...frame.outline, ...frame.accents.flat()]) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(height);
      }
    }
    // The owner's character select target cuts and brackets all four corners.
    const { outline, accents } = panelFrameGeometry(480, 600);
    const cut = uiTheme.frame.panelCut;
    expect(outline).toHaveLength(8);
    expect(outline).toContainEqual([cut, 600]);
    expect(outline).toContainEqual([0, 600 - cut]);
    expect(accents).toHaveLength(4);
  });
  it("blocks pending controls without losing selection/focus feedback", () => {
    const style = resolveControlStyle({
      selected: true,
      focused: true,
      pending: true,
    });
    expect(style.interactive).toBe(false);
    expect(style.focus).toBe(uiTheme.colors.primary);
    expect(style.border).toBe(uiTheme.colors.primary);
    expect(style.glow).toBe(0);
  });
  it("separates semantic variants before hover", () => {
    expect(resolveControlStyle({ variant: "danger" }).border).toBe(
      uiTheme.colors.danger,
    );
    expect(resolveControlStyle({ variant: "primary" }).fill).not.toBe(
      resolveControlStyle({ variant: "secondary" }).fill,
    );
  });
  it("keeps each status hue through selection and pending", () => {
    const rims = (state: object) =>
      (["primary", "danger", "warning", "success"] as const).map(
        (variant) => resolveControlStyle({ variant, ...state }).rim,
      );
    for (const state of [{ selected: true }, { pending: true }]) {
      expect(rims(state)).toEqual(rims({}));
      expect(new Set(rims(state)).size).toBe(4);
    }
    const ghost = resolveControlStyle({ variant: "ghost", selected: true });
    expect(ghost.rim).toBe(uiTheme.colors.primary);
    expect(ghost.bracketed).toBe(true);
  });
  it("generates provider variables from the same contract", () => {
    for (const [key, value] of Object.entries(uiThemeCss))
      expect(uiThemeCssText()).toContain(`${key}: ${value};`);
  });
  it("bounds user scale independently of pixel ratio and rejects nonfinite values", () => {
    expect(logicalUiScale(0.25)).toBe(0.75);
    expect(logicalUiScale(2)).toBe(1.5);
    expect(logicalUiScale(NaN)).toBe(1);
  });
});
