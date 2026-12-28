import {
  CHARACTER_APPEARANCE_COLORS,
  CHARACTER_EXPRESSIONS,
  CHARACTER_FACE_AGES,
  CHARACTER_FACE_DETAILS,
  CHARACTER_FACE_VARIANTS,
  CHARACTER_FACIAL_HAIR,
} from "@sidereal/content/appearance";
import { CHARACTER_HAIR_STYLES } from "@sidereal/content/character-components";
import {
  CREW_OUTFITS,
  resolveCrewAppearance,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import {
  choiceLabel,
  EYE_COLORS,
  HAIR_COLORS,
  hairLabel,
  SKIN_TONES,
} from "./appearance-controls";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawIconButton,
  drawButton,
  drawIcon,
  drawText,
  type KitIcon,
} from "./kit/display";
import type { Rect } from "./layout";
import { type CanvasUI, palette, type GridNavigation } from "./toolkit";
import { canvasFont } from "./typography";

export const PAINT_CHANNELS = [
  ["suit", "Suit"],
  ["accent", "Accent"],
  ["trim", "Trim"],
  ["insignia", "Insignia"],
  ["visor", "Visor"],
  ["light", "Lights"],
] as const;
type Paint = (typeof PAINT_CHANNELS)[number][0];
type Look = CrewAppearance;
/** Colour schemes of the crew roles. They paint the clothes; they grant no gear. */
export const OUTFIT_SCHEMES = Object.entries(CREW_OUTFITS).map(
  ([id, look]) => ({
    id,
    name: look.name,
    paint: Object.fromEntries(
      PAINT_CHANNELS.flatMap(([key]) =>
        look[key] ? [[key, look[key].toLowerCase()]] : [],
      ),
    ) as Partial<Record<Paint, string>>,
  }),
);
const PAINT_SWATCHES = [
  "#edf5ff",
  "#8a93a8",
  "#232840",
  "#cd2747",
  "#ff9a39",
  "#ffd560",
  "#44dfa1",
  "#37caff",
  "#2f5fd0",
  "#9656db",
  "#ff6fb4",
  "#6b4a35",
] as const;

/** Two families of hair share some names; number the second of each pair. */
export const hairStyleName = (id: string) => {
  const name = hairLabel(id);
  const first = CHARACTER_HAIR_STYLES.find(
    (other) => hairLabel(other) === name,
  );
  return first === id ? name : name + " II";
};

const pick = <T>(random: () => number, list: readonly T[]) =>
  list[Math.min(list.length - 1, Math.floor(random() * list.length))];
/** A complete, always valid look. */
export function randomLook(random: () => number = Math.random): Look {
  const female = random() < 0.5;
  const variants = CHARACTER_FACE_VARIANTS.filter((id) =>
    id.startsWith(female ? "f_" : "m_"),
  );
  return {
    bodyType: female ? "female" : "male",
    faceVariant: pick(random, variants),
    hairStyle: pick(
      random,
      CHARACTER_HAIR_STYLES.filter((id) => id !== "none"),
    ),
    faceAge: pick(random, CHARACTER_FACE_AGES),
    expression: pick(random, ["neutral", "happy", "determined"] as const),
    // Marks and beards stay the exception.
    faceDetail: random() < 0.3 ? pick(random, CHARACTER_FACE_DETAILS) : "none",
    facialHair:
      !female && random() < 0.45 ? pick(random, CHARACTER_FACIAL_HAIR) : "none",
    skin: pick(random, SKIN_TONES)[1],
    // The first rows are natural colours; bright ones turn up now and then.
    hair: pick(
      random,
      random() < 0.75 ? HAIR_COLORS.slice(0, 16) : HAIR_COLORS,
    )[1],
    eyes: pick(random, EYE_COLORS)[1],
    ...pick(random, OUTFIT_SCHEMES).paint,
  };
}

export const EDITOR_TABS = [
  ["body", "Body"],
  ["face", "Face"],
  ["hair", "Hair"],
  ["outfit", "Outfit"],
  ["colors", "Colours"],
] as const;
const TAB_ICONS: Record<EditorTab, KitIcon> = {
  body: "user",
  face: "face-scan",
  hair: "hair",
  outfit: "shirt",
  colors: "palette",
};
export type EditorTab = (typeof EDITOR_TABS)[number][0];

type Cell = { id: string; rect: Rect; run: () => void; selected: boolean };

/** Appearance editor. The host owns the draft and receives patches; an undefined
 * value removes that choice again. */
export function createEntryEditor(
  ui: CanvasUI,
  changed: () => void,
  settings: {
    /** Pages to offer. All of them by default. */
    readonly tabs?: readonly EditorTab[];
    /** Also accept a typed colour for skin, eyes and hair. */
    readonly custom?: boolean;
  } = {},
) {
  let tab: EditorTab = "body";
  const pages = EDITOR_TABS.filter(
    ([id]) => settings.tabs?.includes(id) ?? true,
  );
  const scroller = createScrollArea(ui, "editor", { label: "Appearance" });
  let cells: Cell[] = [];
  const hex: Partial<Record<string, { accepted: string; draft: string }>> = {};

  // All choices of a tab form one spatial group: arrows move, Tab leaves.
  const focusCell = (cell?: Cell) => {
    if (!cell) return false;
    ui.focus = cell.id;
    const { x, y, w, h } = cell.rect;
    // Keep the heading above the first row in sight.
    scroller.scrollIntoView({ x, y: y - 26, w, h: h + 34 }, 0);
    return true;
  };
  const grid: GridNavigation = {
    hint: "Arrow keys move. Enter chooses",
    enter: (backward) =>
      void focusCell(
        cells.find((cell) => cell.selected) ??
          (backward ? cells.at(-1) : cells[0]),
      ),
    key(code) {
      const from = cells.find((cell) => cell.id === ui.focus);
      if (!from) return false;
      if (code === "Enter" || code === "Space") {
        from.run();
        return true;
      }
      const step = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      }[code];
      if (!step) return false;
      const [dx, dy] = step;
      const x = from.rect.x + from.rect.w / 2,
        y = from.rect.y + from.rect.h / 2;
      let best: Cell | undefined,
        score = Infinity;
      for (const cell of cells) {
        const cx = cell.rect.x + cell.rect.w / 2 - x,
          cy = cell.rect.y + cell.rect.h / 2 - y;
        const along = cx * dx + cy * dy,
          across = Math.abs(cx * dy) + Math.abs(cy * dx);
        if (along < 2 || (dx && across > 4)) continue;
        const cost = along + across * 1.4;
        if (cost < score) {
          score = cost;
          best = cell;
        }
      }
      focusCell(best);
      return true;
    },
  };

  return {
    get tab() {
      return tab;
    },
    /** Face and hair are edited from close up. */
    get closeUp() {
      return tab === "face" || tab === "hair";
    },
    select(next: EditorTab) {
      if (next === tab) return;
      tab = next;
      scroller.scrollTo({ y: 0 });
      changed();
      ui.invalidate();
    },
    reset() {
      tab = "body";
      scroller.scrollTo({ y: 0 });
      for (const key in hex) delete hex[key];
    },
    page: (delta: number) => scroller.scrollBy(0, delta),
    draw(
      r: Rect,
      draft: Look,
      change: (patch: Look) => void,
      options: { disabled?: boolean; compact?: boolean } = {},
    ) {
      const { disabled = false, compact = false } = options;
      const look = resolveCrewAppearance(draft);
      const tabHeight = ui.phone
        ? 48
        : compact
          ? 40
          : r.w / pages.length < 62
            ? 44
            : 54;
      const gap = ui.phone ? 8 : 6;
      const tabWidth = (r.w - gap * (pages.length - 1)) / pages.length;
      if (ui.phone && tabWidth < 56) {
        const index = Math.max(
          0,
          pages.findIndex(([id]) => id === tab),
        );
        const step = (by: number) =>
          this.select(pages[(index + by + pages.length) % pages.length][0]);
        drawIconButton(
          ui,
          "appearance-prev",
          "chevron-left",
          "Previous category",
          { ...r, w: 48, h: 48 },
          () => step(-1),
        );
        drawText(ui, pages[index][1], r.x + r.w / 2, r.y + 14, {
          size: 17,
          width: r.w - 112,
          align: "center",
          color: palette.blue,
        });
        drawIconButton(
          ui,
          "appearance-next",
          "chevron-right",
          "Next category",
          { x: r.x + r.w - 48, y: r.y, w: 48, h: 48 },
          () => step(1),
        );
      } else
        pages.forEach(([id, name], i) => {
          const box = {
            x: r.x + i * (tabWidth + gap),
            y: r.y,
            w: tabWidth,
            h: tabHeight,
          };
          const selected = id === tab;
          ui.button("editor-tab-" + id, name, box, () => this.select(id), {
            variant: "secondary",
            selected,
            a11y: { role: "tab" },
            content: (state) => {
              const size = ui.phone ? 14 : Math.min(14, tabWidth * 0.23);
              const color = selected
                ? palette.blue
                : state.hovered
                  ? palette.text
                  : palette.muted;
              const icon = compact ? 15 : 19;
              drawIcon(
                ui,
                {
                  x: box.x + (box.w - icon) / 2,
                  y: box.y + (compact ? 5 : 7),
                  w: icon,
                  h: icon,
                },
                TAB_ICONS[id],
                { color },
              );
              drawText(
                ui,
                name.toUpperCase(),
                box.x + box.w / 2,
                box.y + box.h - size - 5,
                {
                  size,
                  color,
                  align: "center",
                  width: box.w - 10,
                  least: size - 2,
                },
              );
            },
          });
        });

      const next: Cell[] = [];
      const body = {
        x: r.x,
        y: r.y + tabHeight + 10,
        w: r.w,
        h: Math.max(0, r.h - tabHeight - 10),
      };
      scroller.draw(body, ({ y: top, w: width }) => {
        let y = top;
        const cell = (
          id: string,
          label: string,
          box: Rect,
          run: () => void,
          selected: boolean,
          content: (lit: boolean) => void,
        ) => {
          next.push({
            id,
            rect: { ...box, y: box.y - top },
            run: () => {
              if (!disabled) run();
            },
            selected,
          });
          // Off-screen rows keep their place for keyboard travel but cost nothing.
          if (box.y + box.h < body.y || box.y > body.y + body.h) return;
          ui.button(id, label, box, run, {
            variant: "secondary",
            selected,
            disabled,
            grid,
            a11y: { role: "option", checked: selected },
            content: ({ hovered }) => {
              if (disabled) ui.ctx.globalAlpha *= 0.5;
              content(selected || hovered);
            },
          });
        };
        const heading = (title: string, value?: string, reset?: () => void) => {
          const used = drawText(ui, title.toUpperCase(), r.x, y + 2, {
            size: 14,
            color: palette.blue,
            tracking: 1.68,
            width: width * 0.6,
          });
          if (value)
            ui.text(
              value,
              r.x + used + 10,
              y + 2,
              14,
              palette.muted,
              width - used - (reset ? 86 : 12),
            );
          if (reset) {
            const box = {
              x: r.x + width - 70,
              y: y - 3,
              w: 70,
              h: ui.phone ? 48 : 24,
            };
            drawButton(
              ui,
              "editor-reset-" + title.toLowerCase().replaceAll(" ", "-"),
              "Default",
              box,
              reset,
              {
                variant: "ghost",
                disabled,
                fontSize: 13,
                description: "Default " + title.toLowerCase(),
              },
            );
          }
          y += ui.phone && reset ? 54 : 26;
        };
        const choices = (
          field:
            | "bodyType"
            | "faceVariant"
            | "faceAge"
            | "expression"
            | "faceDetail"
            | "facialHair"
            | "hairStyle",
          title: string,
          list: readonly string[],
          minimum = 92,
        ) => {
          heading(title);
          const columns = Math.max(
            2,
            Math.min(
              list.length,
              4,
              Math.floor((width + gap) / (minimum + gap)),
            ),
          );
          const w = (width - (columns - 1) * gap) / columns;
          const h = ui.phone ? 48 : compact ? 38 : 36;
          list.forEach((value, i) => {
            const name =
              field === "hairStyle" ? hairStyleName(value) : choiceLabel(value);
            const box = {
              x: r.x + (i % columns) * (w + gap),
              y: y + Math.floor(i / columns) * (h + gap),
              w,
              h,
            };
            cell(
              `editor-${field}-${value}`,
              `${title}: ${name}`,
              box,
              () => change({ [field]: value }),
              look[field] === value,
              (lit) => {
                let size = 15;
                while (
                  size > 12 &&
                  ui.measureWidth(canvasFont(size), name) > w - 14
                )
                  size--;
                drawText(ui, name, box.x + w / 2, box.y + (h - size) / 2 + 1, {
                  size: size,
                  color: lit ? palette.text : palette.muted,
                  align: "center",
                  width: w - 10,
                });
              },
            );
          });
          y += Math.ceil(list.length / columns) * (h + gap) + 12;
        };
        const swatches = (
          field: (typeof CHARACTER_APPEARANCE_COLORS)[number],
          title: string,
          list: readonly (readonly [string, string])[],
          custom = false,
        ) => {
          const value = look[field].toLowerCase();
          const known = list.find(([, color]) => color === value)?.[0];
          heading(
            title,
            draft[field] ? (known ?? value) : "Default",
            draft[field] ? () => change({ [field]: undefined }) : undefined,
          );
          const columns = ui.phone
            ? Math.max(1, Math.floor((width + gap) / (48 + gap)))
            : Math.max(
                6,
                Math.min(12, Math.floor((width + gap) / (compact ? 42 : 40))),
              );
          const w = (width - (columns - 1) * gap) / columns;
          const h = ui.phone ? 48 : Math.min(w, compact ? 38 : 34);
          list.forEach(([name, color], i) => {
            const box = {
              x: r.x + (i % columns) * (w + gap),
              y: y + Math.floor(i / columns) * (h + gap),
              w,
              h,
            };
            const selected = value === color;
            cell(
              `editor-${field}-${color.slice(1)}`,
              `${title}: ${name}`,
              box,
              () => change({ [field]: color }),
              selected,
              () => {
                const c = ui.ctx;
                const inset = selected ? 5 : 3;
                c.fillStyle = color;
                c.fillRect(
                  box.x + inset,
                  box.y + inset,
                  box.w - inset * 2,
                  box.h - inset * 2,
                );
                c.fillStyle = "#ffffff30";
                c.fillRect(box.x + inset, box.y + inset, box.w - inset * 2, 2);
              },
            );
          });
          y += Math.ceil(list.length / columns) * (h + gap) + 4;
          if (custom) {
            let entry = hex[field];
            if (!entry || entry.accepted !== value)
              entry = hex[field] = { accepted: value, draft: value };
            const state = entry;
            if (y + (ui.phone ? 48 : 34) > body.y && y < body.y + body.h)
              ui.input(
                `editor-${field}-hex`,
                `${title} color as hex`,
                state.draft,
                { x: r.x, y, w: Math.min(120, width), h: ui.phone ? 48 : 32 },
                (text) => {
                  state.draft = text;
                  if (/^#[0-9a-f]{6}$/i.test(text)) {
                    state.accepted = text.toLowerCase();
                    change({ [field]: state.accepted });
                  }
                  ui.invalidate();
                },
                7,
                { disabled },
              );
            y += ui.phone ? 56 : 38;
          }
          y += 10;
        };
        if (tab === "body") {
          choices("bodyType", "Build", ["male", "female"]);
          swatches("skin", "Skin tone", SKIN_TONES, settings.custom);
          choices("faceVariant", "Face shape", CHARACTER_FACE_VARIANTS);
          choices("faceAge", "Age", CHARACTER_FACE_AGES);
        } else if (tab === "face") {
          swatches("eyes", "Eye colour", EYE_COLORS, settings.custom);
          choices("expression", "Expression", CHARACTER_EXPRESSIONS);
          choices("facialHair", "Facial hair", CHARACTER_FACIAL_HAIR);
          choices("faceDetail", "Detail", CHARACTER_FACE_DETAILS);
        } else if (tab === "hair") {
          swatches("hair", "Hair colour", HAIR_COLORS, settings.custom);
          choices("hairStyle", "Style", CHARACTER_HAIR_STYLES, 120);
        } else if (tab === "outfit") {
          heading("Clothing colours");
          const columns = width >= 300 ? 2 : 1;
          const w = (width - (columns - 1) * gap) / columns;
          const h = ui.phone ? 48 : compact ? 46 : 52;
          const schemes = [
            { id: "default", name: "Default", paint: {} },
            ...OUTFIT_SCHEMES,
          ];
          schemes.forEach((scheme, i) => {
            const selected = PAINT_CHANNELS.every(
              ([key]) =>
                draft[key]?.toLowerCase() ===
                (scheme.paint as Partial<Record<Paint, string>>)[key],
            );
            const box = {
              x: r.x + (i % columns) * (w + gap),
              y: y + Math.floor(i / columns) * (h + gap),
              w,
              h,
            };
            cell(
              "editor-outfit-" + scheme.id,
              "Clothing colours: " + scheme.name,
              box,
              () =>
                change({
                  ...Object.fromEntries(
                    PAINT_CHANNELS.map(([key]) => [key, undefined]),
                  ),
                  ...scheme.paint,
                }),
              selected,
              (lit) => {
                ui.text(
                  scheme.name,
                  box.x + 11,
                  box.y + 8,
                  15,
                  lit ? palette.text : palette.muted,
                  w - 20,
                );
                const base = resolveCrewAppearance({
                  ...draft,
                  ...Object.fromEntries(
                    PAINT_CHANNELS.map(([key]) => [key, undefined]),
                  ),
                  ...scheme.paint,
                });
                const chip = (w - 22 - 5 * 4) / 6;
                PAINT_CHANNELS.forEach(([key], n) => {
                  ui.ctx.fillStyle = base[key];
                  ui.ctx.fillRect(
                    box.x + 11 + n * (chip + 4),
                    box.y + h - 19,
                    chip,
                    9,
                  );
                });
              },
            );
          });
          y += Math.ceil(schemes.length / columns) * (h + gap) + 8;
          ui.paragraph(
            "Clothes, armour and tools come from your inventory.",
            { x: r.x, y, w: width, h: 40 },
            13,
          );
          y += 44;
        } else
          for (const [key, title] of PAINT_CHANNELS)
            swatches(
              key,
              title,
              PAINT_SWATCHES.map((color) => [color, color]),
              true,
            );
        return y - top;
      });
      cells = next;
    },
  };
}
export type EntryEditor = ReturnType<typeof createEntryEditor>;
