import type { CanvasUI } from "./toolkit";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { expect, it, vi } from "vitest";
import {
  actionBarRect,
  contextHudRects,
  drawActionBar,
  playerStatusRect,
} from "./action-bar";
import { every } from "@sidereal/content/test-every";

it("keeps the station prompt clear of status, action bar and combat readouts at every size", () =>
  every(
    [
      [320, 568],
      [390, 700],
      [430, 672],
      [480, 320],
      [512, 320],
      [568, 320],
      [568, 640],
      [640, 480],
      [667, 375],
      [883, 540],
      [884, 540],
      [960, 540],
      [1150, 700],
      [1440, 900],
    ],
    (w, h) => {
      const { weapon, interaction, airlock } = contextHudRects(w, h, true);
      const panels = [
        weapon,
        interaction,
        airlock,
        playerStatusRect(w, h),
        actionBarRect(w, h),
      ];
      for (const [i, r] of panels.entries()) {
        expect(r.y).toBeGreaterThanOrEqual(55);
        expect(r.x + r.w).toBeLessThanOrEqual(w);
        expect(r.y + r.h).toBeLessThanOrEqual(h);
        for (const b of panels.slice(i + 1))
          expect(
            r.x + r.w <= b.x ||
              b.x + b.w <= r.x ||
              r.y + r.h <= b.y ||
              b.y + b.h <= r.y,
          ).toBe(true);
      }
    },
  ));

it("keeps keycaps, quick items and ten full-height action targets inside every width", () =>
  every([320, 360, 515, 540, 850, 1200, 1920], (width) => {
    const ctx = new Proxy(
      {
        createLinearGradient: () => ({ addColorStop: vi.fn() }),
      },
      { get: (obj, key) => Reflect.get(obj, key) ?? vi.fn() },
    );
    const text = vi.fn(),
      activateQuick = vi.fn(),
      icon = vi.fn();
    const ui = {
      ctx,
      hits: [],
      panels: [],
      panel: vi.fn(),
      text,
      measureWidth: (_: string, label: string) => label.length * 7,
    } as unknown as CanvasUI;
    const rect = actionBarRect(width, 720);
    drawActionBar(ui, rect, {
      entries: [],
      quick: ["medkit", "power-cell"].map((id) => ({
        id,
        definition: inventoryDefinition(id),
        equipped: false,
      })),
      pending: false,
      assign: true,
      icon,
      activate: vi.fn(),
      clear: vi.fn(),
      activateQuick,
    });
    expect(ui.hits).toHaveLength(10);
    for (const [i, hit] of ui.hits.entries()) {
      const { x, y, w, h } = hit.rect;
      expect(x).toBeGreaterThanOrEqual(rect.x);
      expect(x + w).toBeLessThanOrEqual(rect.x + rect.w);
      expect(y + h).toBeLessThanOrEqual(rect.y + rect.h);
      expect(h).toBeGreaterThanOrEqual(48);
      expect(hit.disabled).toBe(i >= 5 && i < 8);
      if (i)
        expect(ui.hits[i - 1].rect.x + ui.hits[i - 1].rect.w).toBeLessThan(x);
      const key = text.mock.calls.find(
        ([label]) => label === String((i + 1) % 10),
      )!;
      expect(key[1]).toBeGreaterThan(x);
      expect(key[1]).toBeLessThan(x + w);
      expect(key[3]).toBeGreaterThanOrEqual(10);
      if (i >= 8 && w < 40)
        expect(icon.mock.calls[i - 8][2].y).toBeGreaterThanOrEqual(
          key[2] + key[3],
        );
    }
    ui.hits[9].action?.();
    expect(activateQuick).toHaveBeenCalledWith(1);
  }));
