import { CHARACTER_HAIR_STYLES } from "@sidereal/content/character-components";
import {
  CHARACTER_EXPRESSIONS,
  CHARACTER_FACE_DETAILS,
  CHARACTER_FACIAL_HAIR,
  CHARACTER_FACE_AGES,
  CHARACTER_FACE_VARIANTS,
  CHARACTER_HAIR_COLORS,
  CHARACTER_EYE_COLORS,
} from "@sidereal/content/appearance";
import {
  resolveCrewAppearance,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import { CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";

export const SKIN_TONES = [
  ["Porcelain", "#edc8ad"],
  ["Light", "#e0b899"],
  ["Olive", "#b59976"],
  ["Tan", "#bc8c68"],
  ["Warm", "#bb805e"],
  ["Brown", "#9c6948"],
  ["Deep", "#764e3b"],
  ["Ebony", "#4b312a"],
] as const;
export const HAIR_COLORS = CHARACTER_HAIR_COLORS;
export const EYE_COLORS = CHARACTER_EYE_COLORS;
const HAIR_PAGE_SIZE = 8;
const controlState = new WeakMap<
  CanvasUI,
  {
    page: number;
    colors: Partial<
      Record<"skin" | "eyes" | "hair", { accepted: string; draft: string }>
    >;
  }
>();
const colorColumns = (width: number) =>
  Math.max(2, Math.min(8, Math.floor(width / 43)));
/** Measure before clamping menu scroll, including every responsive palette row. */
export function appearanceControlsHeight(width: number) {
  const columns = colorColumns(width);
  return (
    544 +
    [SKIN_TONES, EYE_COLORS, HAIR_COLORS].reduce(
      (height, colors) => height + 84 + Math.ceil(colors.length / columns) * 44,
      0,
    )
  );
}
export function drawAppearanceControls(
  ui: CanvasUI,
  r: Rect,
  appearance: CrewAppearance,
  change: (patch: CrewAppearance) => void,
) {
  const look = resolveCrewAppearance(appearance);
  ui.text("Character appearance", r.x, r.y, 20, palette.blue, r.w);
  const width = (r.w - 8) / 2;
  ui.button(
    "crew-bodyType",
    "Body: " + look.bodyType,
    { x: r.x, y: r.y + 38, w: width, h: 34 },
    () => change({ bodyType: look.bodyType === "male" ? "female" : "male" }),
  );
  ui.button(
    "crew-hairStyle",
    "Hair: " + hairLabel(look.hairStyle),
    { x: r.x + width + 8, y: r.y + 38, w: width, h: 34 },
    () =>
      change({
        hairStyle:
          CHARACTER_HAIR_STYLES[
            (CHARACTER_HAIR_STYLES.indexOf(look.hairStyle) + 1) %
              CHARACTER_HAIR_STYLES.length
          ],
      }),
  );
  let state = controlState.get(ui);
  if (!state) {
    state = {
      page: Math.floor(
        Math.max(0, CHARACTER_HAIR_STYLES.indexOf(look.hairStyle)) /
          HAIR_PAGE_SIZE,
      ),
      colors: {},
    };
    controlState.set(ui, state);
  }
  let y = r.y + 96;
  ui.text("Hairstyles for every body", r.x, y, 15, palette.blue, r.w);
  const pages = Math.ceil(CHARACTER_HAIR_STYLES.length / HAIR_PAGE_SIZE);
  const pageState = state;
  for (let i = 0; i < HAIR_PAGE_SIZE; i++) {
    const style = CHARACTER_HAIR_STYLES[state.page * HAIR_PAGE_SIZE + i];
    if (!style) break;
    ui.button(
      `crew-hair-choice-${style}`,
      hairLabel(style),
      {
        x: r.x + (i % 2) * (width + 8),
        y: y + 26 + Math.floor(i / 2) * 38,
        w: width,
        h: 34,
      },
      () => change({ hairStyle: style }),
      { selected: style === look.hairStyle },
    );
    ui.hits.at(-1)!.label = `Hairstyle: ${hairLabel(style)}`;
  }
  ui.button(
    "crew-hair-previous",
    "Previous",
    { x: r.x, y: y + 182, w: width, h: 34 },
    () => {
      pageState.page = (pageState.page + pages - 1) % pages;
    },
  );
  ui.button(
    "crew-hair-next",
    `Next (${state.page + 1}/${pages})`,
    { x: r.x + width + 8, y: y + 182, w: width, h: 34 },
    () => {
      pageState.page = (pageState.page + 1) % pages;
    },
  );
  y += 224;
  const faceChoices = [
    ["expression", "Expression", CHARACTER_EXPRESSIONS],
    ["faceDetail", "Face detail", CHARACTER_FACE_DETAILS],
    ["facialHair", "Facial hair", CHARACTER_FACIAL_HAIR],
    ["faceAge", "Age", CHARACTER_FACE_AGES],
    ["faceVariant", "Face shape", CHARACTER_FACE_VARIANTS],
  ] as const;
  faceChoices.forEach(([role, title, choices], i) => {
    const x = r.x + (i % 2) * (width + 8);
    const rowY = y + Math.floor(i / 2) * 72;
    ui.text(title, x, rowY, 15, palette.blue, width);
    const values: readonly string[] = choices;
    const value = look[role];
    ui.button(
      `crew-${role}`,
      choiceLabel(value),
      { x, y: rowY + 24, w: width, h: 34 },
      () =>
        change({ [role]: values[(values.indexOf(value) + 1) % values.length] }),
    );
    ui.hits.at(-1)!.label = `${title}: ${choiceLabel(value)}`;
  });
  y += 224;
  for (const [role, title, colors] of [
    ["skin", "Skin tone", SKIN_TONES],
    ["eyes", "Eye color", EYE_COLORS],
    ["hair", "Hair color", HAIR_COLORS],
  ] as const) {
    const selected = colors.find(
      ([, value]) => value === look[role].toLowerCase(),
    );
    ui.text(
      title + ": " + (selected ? selected[0] : look[role]),
      r.x,
      y,
      15,
      palette.blue,
      r.w,
    );
    const columns = colorColumns(r.w);
    const size = (r.w - (columns - 1) * 7) / columns;
    colors.forEach(([name, color], i) => {
      const box = {
        x: r.x + (i % columns) * (size + 7),
        y: y + 28 + Math.floor(i / columns) * 44,
        w: size,
        h: 34,
      };
      const id = `crew-${role}-color-${i}`;
      ui.button(id, "", box, () => change({ [role]: color }), {
        selected: look[role].toLowerCase() === color,
      });
      ui.hits.at(-1)!.label = title + ": " + name;
      ui.ctx.fillStyle = color;
      ui.ctx.fillRect(box.x + 6, box.y + 6, box.w - 12, box.h - 12);
    });
    const inputY = y + 28 + Math.ceil(colors.length / columns) * 44;
    let colorState = state.colors[role];
    if (!colorState || colorState.accepted !== look[role].toLowerCase()) {
      colorState = {
        accepted: look[role].toLowerCase(),
        draft: look[role].toLowerCase(),
      };
      state.colors[role] = colorState;
    }
    const draftState = colorState;
    ui.input(
      `crew-${role}-custom`,
      `${title}: custom RGB hex`,
      draftState.draft,
      { x: r.x, y: inputY, w: r.w, h: 34 },
      (value) => {
        draftState.draft = value;
        if (/^#[0-9a-f]{6}$/i.test(value)) {
          draftState.accepted = value.toLowerCase();
          change({ [role]: draftState.accepted });
        }
      },
      7,
    );
    y += 84 + Math.ceil(colors.length / columns) * 44;
  }
  return y - r.y;
}

export function choiceLabel(value: string) {
  if (value === "warpaint") return "War paint";
  if (value === "cyber") return "Cyber markings";
  const faceNames: Record<string, string> = {
    m_classic: "Classic I",
    m_bold: "Bold",
    m_bright: "Bright I",
    f_classic: "Classic II",
    f_bright: "Bright II",
    f_sharp: "Sharp",
  };
  return (
    faceNames[value] ??
    value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())
  );
}

export function hairLabel(value: string) {
  const name = value.replace(/^(hair|groom)\./, "");
  return choiceLabel(name) + (value.startsWith("groom.") ? " (sculpted)" : "");
}

const sections = [
  [
    "Body",
    "skin",
    "Skin tone",
    SKIN_TONES,
    [
      ["bodyType", "Build", ["male", "female"]],
      ["faceVariant", "Face shape", CHARACTER_FACE_VARIANTS],
      ["faceAge", "Age", CHARACTER_FACE_AGES],
    ],
  ],
  [
    "Face",
    "eyes",
    "Eye color",
    EYE_COLORS,
    [
      ["expression", "Expression", CHARACTER_EXPRESSIONS],
      ["faceDetail", "Detail", CHARACTER_FACE_DETAILS],
      ["facialHair", "Facial hair", CHARACTER_FACIAL_HAIR],
    ],
  ],
  [
    "Hair",
    "hair",
    "Hair color",
    HAIR_COLORS,
    [["hairStyle", "Style", CHARACTER_HAIR_STYLES]],
  ],
] as const;

/** A short form of the appearance editor for use beside a live portrait.
 * The host owns the draft. Only user edits are emitted, never preset gear. */
export function createAppearancePicker(prefix: string) {
  let page = 0;
  return {
    get closeUp() {
      return page !== 0;
    },
    reset() {
      page = 0;
    },
    draw(
      ui: CanvasUI,
      r: Rect,
      appearance: CrewAppearance,
      change: (patch: CrewAppearance) => void,
      disabled = false,
    ) {
      const look = resolveCrewAppearance(appearance);
      const [, role, title, colors, fields] = sections[page];
      const dense = r.h < 244;
      const gap = dense ? 3 : 7;
      const rows = Math.ceil(colors.length / 8);
      const count = 2 + fields.length + rows;
      const height = Math.min(43, (r.h - (count - 1) * gap) / count);
      const step = (r.h - height) / (count - 1);
      let y = r.y;
      const width = (r.w - 2 * gap) / 3;
      sections.forEach(([name, key], i) => {
        ui.button(
          prefix + "-tab-" + key,
          name,
          { x: r.x + i * (width + gap), y, w: width, h: height },
          () => {
            page = i;
            ui.invalidate();
          },
          { selected: i === page, disabled, variant: "secondary" },
        );
      });
      for (const [field, label, choices] of fields) {
        y += step;
        const values: readonly string[] = choices;
        const index = values.indexOf(look[field]);
        const current =
          field === "hairStyle"
            ? hairLabel(look[field])
            : choiceLabel(look[field]);
        const arrow = Math.min(42, Math.max(28, height));
        const labelWidth =
          field === "hairStyle" ? 0 : Math.min(r.w * 0.32, 110);
        if (labelWidth)
          ui.text(
            label,
            r.x,
            y + (height - 16) / 2,
            r.w < 320 ? 13 : 15,
            palette.muted,
            labelWidth - 3,
          );
        const x = r.x + labelWidth;
        const end = r.x + r.w - arrow;
        const shift = (delta: number) =>
          change({
            [field]: values[(index + delta + values.length) % values.length],
          });
        const describe =
          label + ", " + current + ", " + (index + 1) + " of " + values.length;
        ui.button(
          prefix + "-" + field + "-prev",
          "‹",
          { x, y, w: arrow, h: height },
          () => shift(-1),
          { disabled },
        );
        ui.hits.at(-1)!.label = "Previous " + describe;
        const middle = x + arrow + gap;
        const available = end - gap - middle;
        ui.ctx.save();
        ui.ctx.textAlign = "center";
        ui.text(
          current,
          middle + available / 2,
          y + (height - 16) / 2,
          available < 140 ? 13 : 16,
          palette.text,
          available - 8,
        );
        ui.ctx.restore();
        ui.button(
          prefix + "-" + field + "-next",
          "›",
          { x: end, y, w: arrow, h: height },
          () => shift(1),
          { disabled },
        );
        ui.hits.at(-1)!.label = "Next " + describe;
      }
      y += step;
      const selected = look[role].toLowerCase();
      const current = colors.find(([, color]) => color === selected);
      const name = current?.[0] ?? (appearance[role] ? selected : "Default");
      ui.text(
        title + " · " + name,
        r.x,
        y + (height - 16) / 2,
        15,
        palette.blue,
        r.w - 84,
      );
      ui.button(
        prefix + "-" + role + "-reset",
        "Reset",
        { x: r.x + r.w - 76, y, w: 76, h: height },
        () => change({ [role]: undefined }),
        {
          variant: "ghost",
          disabled: disabled || !appearance[role],
          a11y: { label: "Reset " + title },
        },
      );
      const size = (r.w - 7 * gap) / 8;
      colors.forEach(([name, color], i) => {
        const box = {
          x: r.x + (i % 8) * (size + gap),
          y: y + step * (1 + Math.floor(i / 8)),
          w: size,
          h: height,
        };
        const active = selected === color;
        ui.button(
          prefix + "-" + role + "-" + i,
          "",
          box,
          () => change({ [role]: color }),
          { disabled, selected: active },
        );
        ui.hits.at(-1)!.label = title + ": " + name;
        const inset = Math.min(5, height / 5);
        ui.ctx.fillStyle = color;
        ui.ctx.fillRect(
          box.x + inset,
          box.y + inset,
          size - inset * 2,
          height - inset * 2,
        );
        if (active) {
          ui.ctx.save();
          ui.ctx.strokeStyle = palette.text;
          ui.ctx.strokeRect(
            box.x + inset,
            box.y + inset,
            size - inset * 2,
            height - inset * 2,
          );
          const cx = box.x + size / 2,
            cy = box.y + height / 2;
          ui.ctx.beginPath();
          ui.ctx.moveTo(cx - 5, cy);
          ui.ctx.lineTo(cx - 1, cy + 4);
          ui.ctx.lineTo(cx + 6, cy - 4);
          ui.ctx.strokeStyle = "#05172e";
          ui.ctx.lineWidth = 4;
          ui.ctx.stroke();
          ui.ctx.strokeStyle = palette.text;
          ui.ctx.lineWidth = 2;
          ui.ctx.stroke();
          ui.ctx.restore();
        }
      });
    },
  };
}
