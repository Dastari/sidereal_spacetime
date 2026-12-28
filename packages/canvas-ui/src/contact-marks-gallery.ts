import {
  drawContactMark,
  type ContactKind,
  type ContactLook,
} from "./contact-marks";
import { drawMarker } from "./edge-markers";
import { MAP_PAPER } from "./kit/data/map-view";
import { drawText } from "./kit/display/text";
import type { KitPage } from "./kit/gallery-page";
import { palette } from "./toolkit";

const KINDS: readonly [ContactKind, string][] = [
  ["ship", "Ship"],
  ["station", "Station"],
  ["rock", "Rock"],
  ["wreck", "Wreck"],
  ["cargo", "Cargo"],
];
/** Every mark of a sensor on the map, in all its states. */
export const contactMarksPage: KitPage = {
  id: "sensor-marks",
  title: "Sensor marks",
  create:
    (ui) =>
    ({ area, reducedMotion, time }) => {
      const rows: readonly [string, Partial<ContactLook>][] = [
        ["Heard, unknown", {}],
        ["Heard, known", { known: true }],
        ["Enemy", { known: true, hostile: true }],
        ["In the light of a ping", { pingS: 9, pingOnly: true }],
        [
          "The light goes out",
          { pingS: reducedMotion ? 0.9 : 1.7 - (time % 1.7), pingOnly: true },
        ],
        ["Last heard 2 h ago", { ageS: 7200 }],
      ];
      const c = ui.ctx,
        left = Math.min(200, area.w * 0.4),
        step = (area.w - left) / KINDS.length,
        height = 46;
      c.fillStyle = MAP_PAPER;
      c.fillRect(area.x, area.y, area.w, height * (rows.length + 1));
      KINDS.forEach(([, words], i) =>
        drawText(ui, words, area.x + left + (i + 0.5) * step, area.y + 16, {
          ...{ size: 13, align: "center", color: palette.muted, width: step },
        }),
      );
      rows.forEach(([words, state], row) => {
        const y = area.y + (row + 1.5) * height;
        drawText(ui, words, area.x + 10, y - 8, { size: 13, width: left - 16 });
        KINDS.forEach(([kind], i) => {
          // Only ships and stations take sides.
          if (state.hostile && i > 1) return;
          drawContactMark(
            c,
            { kind, hostile: false, ...state },
            { x: area.x + left + (i + 0.5) * step, y },
            { paper: MAP_PAPER, calm: reducedMotion },
          );
        });
      });
      const y = area.y + height * (rows.length + 1) + 30;
      drawText(ui, "Off screen", area.x + 10, y - 8, {
        size: 13,
        width: left - 16,
      });
      for (const [i, alert] of [false, true].entries())
        drawMarker(
          ui,
          { kind: "sensor", dx: 1, dy: 0, distance: 350, alert },
          area.x + left + (i + 0.5) * step,
          y,
        );
      return height * (rows.length + 1) + 68;
    },
};
