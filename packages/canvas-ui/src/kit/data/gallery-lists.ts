import { drawSpecimens, type KitPage } from "../gallery-page";
import type { CollectionStatus } from "./paint";
import {
  cargoIcon,
  cargoLots,
  cargoTone,
  crew,
  credits,
  levelTone,
  type CargoLot,
} from "./fixtures";
import { drawStateRow } from "../../service-rows";
import { drawRowContent } from "./list-row";
import {
  alpha,
  boxText,
  colors,
  drawBadge,
  drawIconTile,
  drawItemSurface,
  drawLevel,
} from "./paint";
import type { Selection } from "./selection";
import {
  createMasonry,
  createVirtualGrid,
  createVirtualList,
} from "./virtual-list";

export const listPage: KitPage = {
  id: "lists",
  title: "Lists and rows",
  create: (ui) => {
    const lots = cargoLots(10_000);
    const list = createVirtualList<CargoLot>(ui, "lots", { label: "Cargo" });
    const checks = createVirtualList<CargoLot>(ui, "lot-checks", {
      label: "Cargo to unload",
    });
    const states = (["loading", "empty", "error"] as const).map((kind) => ({
      kind,
      list: createVirtualList<CargoLot>(ui, `lots-${kind}`, { label: kind }),
    }));
    let picked: Selection = new Set(["L-00002"]),
      checked: Selection = new Set(["L-00001", "L-00003"]),
      row = "nova",
      retried = 0;
    const few = lots.slice(0, 60);
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "10,000 rows, Shift extends the selection",
            height: 330,
            draw: (r) =>
              list.draw(r, {
                items: lots,
                rowHeight: 50,
                keyOf: (l) => l.id,
                labelOf: (l) => l.name,
                mode: "range",
                selected: picked,
                onSelect: (next) => {
                  picked = next;
                },
                isDisabled: (l) => l.status === "Held",
                render: (l, box, state) =>
                  drawRowContent(
                    ui,
                    `lots:${l.id}`,
                    box,
                    {
                      title: l.name,
                      detail: `${l.id}  Bay ${l.bay}`,
                      meta: `${l.units}`,
                      metaDetail: "units",
                      icon: cargoIcon[l.kind],
                      badge: { label: l.status, tone: cargoTone[l.status] },
                    },
                    state,
                  ),
              }),
          },
          {
            label: "Check boxes and row actions",
            height: 330,
            draw: (r) =>
              checks.draw(r, {
                items: few,
                rowHeight: 42,
                keyOf: (l) => l.id,
                labelOf: (l) => l.name,
                mode: "multi",
                selected: checked,
                onSelect: (next) => {
                  checked = next;
                },
                render: (l, box, state) =>
                  drawRowContent(
                    ui,
                    `lot-checks:${l.id}`,
                    box,
                    {
                      title: l.name,
                      check: checked.has(l.id),
                      meta: credits(l.value),
                      actions: [
                        {
                          id: "move",
                          glyph: "right",
                          label: "Move",
                          run: () => {},
                        },
                        {
                          id: "drop",
                          glyph: "close",
                          label: "Jettison",
                          tone: "danger",
                          run: () => {},
                        },
                      ],
                    },
                    { ...state, selected: false },
                  ),
              }),
          },
          {
            label: "Rows on their own",
            height: 330,
            draw: (r) =>
              crew.slice(0, 5).forEach((m, i) =>
                drawStateRow(
                  ui,
                  {
                    kind: "entry",
                    id: `crew-row-${m.id}`,
                    title: m.name,
                    detail: m.role,
                    icon: "stamina",
                    meta: `Lv. ${m.level}`,
                    badge: i === 3 ? undefined : m.badge,
                    level: m.health,
                    levelTone: levelTone(m.health),
                    selected: row === m.id,
                    pending: i === 3,
                    disabled: i === 4,
                    onPress: () => {
                      row = m.id;
                    },
                  },
                  { ...r, y: r.y + i * 64, h: 58 },
                ),
              ),
          },
          ...states.map(({ kind, list: l }) => ({
            label:
              kind === "loading"
                ? "Loading"
                : kind === "empty"
                  ? "Empty"
                  : "Error",
            height: 170,
            draw: (r: typeof area) =>
              l.draw(r, {
                items: [],
                rowHeight: 44,
                keyOf: (x) => x.id,
                labelOf: (x) => x.name,
                render: () => {},
                status: (kind === "loading"
                  ? { kind }
                  : kind === "empty"
                    ? { kind, title: "No cargo in bay C4" }
                    : {
                        kind,
                        title: "Cargo list unavailable",
                        detail:
                          "The station did not answer. The last list was read 4 min ago.",
                        action: {
                          label: retried ? "Retry again" : "Retry",
                          run: () => {
                            retried++;
                          },
                        },
                      }) as CollectionStatus,
              }),
          })),
        ],
        300,
      );
  },
};

export const gridPage: KitPage = {
  id: "grids",
  title: "Grids and masonry",
  create: (ui) => {
    const lots = cargoLots(4000, 21);
    const grid = createVirtualGrid<CargoLot>(ui, "lot-grid", {
      label: "Cargo cards",
    });
    const notes = cargoLots(600, 5);
    const masonry = createMasonry<CargoLot>(ui, "survey", {
      label: "Survey notes",
    });
    let picked: Selection = new Set(["L-00003"]),
      note: Selection = new Set();
    const noteText = (l: CargoLot) =>
      `${l.name} found near ${l.bay}. ` +
      [
        "Sample stored.",
        "Marked for a second pass with the long range scanner.",
        "The vein continues below the surface and needs a drill with a hardened head.",
      ][l.units % 3];
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Grid, 4,000 cards",
            height: 380,
            wide: true,
            draw: (r) =>
              grid.draw(r, {
                items: lots,
                minColumn: 150,
                cellHeight: 112,
                keyOf: (l) => l.id,
                labelOf: (l) => l.name,
                mode: "range",
                selected: picked,
                onSelect: (next) => {
                  picked = next;
                },
                isDisabled: (l) => l.status === "Held",
                render: (l, box, state) => {
                  drawItemSurface(ui, box, state, { card: true });
                  const ink = state.disabled ? colors.textMuted : colors.text;
                  drawIconTile(
                    ui,
                    { x: box.x + 10, y: box.y + 10, w: 38, h: 38 },
                    cargoIcon[l.kind],
                    colors.primary,
                    state.disabled,
                  );
                  drawBadge(
                    ui,
                    box.x + 56,
                    box.y + 10,
                    { label: l.status, tone: cargoTone[l.status] },
                    { max: box.w - 66 },
                  );
                  boxText(
                    ui,
                    l.kind,
                    { x: box.x + 56, y: box.y + 32, w: box.w - 64, h: 16 },
                    12,
                    colors.textMuted,
                  );
                  boxText(
                    ui,
                    l.name,
                    { x: box.x + 10, y: box.y + 55, w: box.w - 20, h: 20 },
                    15,
                    ink,
                  );
                  boxText(
                    ui,
                    `${l.units} units`,
                    { x: box.x + 10, y: box.y + 76, w: box.w - 20, h: 16 },
                    13,
                    colors.textSecondary,
                  );
                  drawLevel(
                    ui,
                    { x: box.x + 10, y: box.y + 99, w: box.w - 20, h: 4 },
                    l.condition,
                    levelTone(l.condition),
                  );
                },
              }),
          },
          {
            label: "Masonry, 600 notes",
            height: 380,
            wide: true,
            draw: (r) =>
              masonry.draw(r, {
                items: notes,
                minColumn: 200,
                keyOf: (l) => l.id,
                labelOf: (l) => l.name,
                mode: "single",
                selected: note,
                onSelect: (next) => {
                  note = next;
                },
                heightOf: (l, _i, w) =>
                  46 + ui.wrap(noteText(l), w - 24, 13, "body").length * 18,
                render: (l, box, state) => {
                  drawItemSurface(ui, box, state, { card: true });
                  boxText(
                    ui,
                    `Site ${l.bay}`,
                    { x: box.x + 12, y: box.y + 9, w: box.w - 24, h: 18 },
                    14,
                    colors.primary,
                  );
                  ui.ctx.fillStyle = alpha(colors.border, 0.3);
                  ui.ctx.fillRect(box.x + 12, box.y + 30, box.w - 24, 1);
                  ui.wrap(noteText(l), box.w - 24, 13, "body").forEach(
                    (line, i) =>
                      ui.text(
                        line,
                        box.x + 12,
                        box.y + 38 + i * 18,
                        13,
                        colors.textSecondary,
                        undefined,
                        false,
                        "body",
                      ),
                  );
                },
              }),
          },
        ],
        300,
      );
  },
};
