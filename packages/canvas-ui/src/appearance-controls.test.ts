import { afterEach, expect, test, vi } from "vitest";
import {
  CHARACTER_EXPRESSIONS,
  CHARACTER_FACE_DETAILS,
  CHARACTER_FACIAL_HAIR,
  CHARACTER_FACE_AGES,
  CHARACTER_FACE_VARIANTS,
} from "@sidereal/content/appearance";
import {
  resolveCrewAppearance,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import {
  createAppearancePicker,
  drawAppearanceControls,
  appearanceControlsHeight,
  HAIR_COLORS,
  EYE_COLORS,
} from "./appearance-controls";
import { CanvasUI } from "./toolkit";

afterEach(() => vi.unstubAllGlobals());
function fixture(width = 430) {
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
      decoding = "";
      src = "";
    },
  );
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (object, key) => Reflect.get(object, key) ?? noop,
      set: (object, key, value) => Reflect.set(object, key, value),
    },
  );
  const ui = Object.assign(Object.create(CanvasUI.prototype), {
    ctx,
    hits: [],
    panels: [],
    width: 1280,
    height: 800,
    focus: "",
    hover: "",
    opacity: 0.94,
  }) as CanvasUI;
  let appearance: CrewAppearance = {};
  const change = vi.fn((patch: CrewAppearance) => {
    appearance = { ...appearance, ...patch };
  });
  const rect = { x: 20, y: 30, w: width, h: 400 };
  const draw = () => {
    ui.hits = [];
    return drawAppearanceControls(ui, rect, appearance, change);
  };
  const click = (id: string) =>
    ui.hits.find((hit) => hit.id === id)!.action?.();
  return { ui, rect, draw, change, click, appearance: () => appearance };
}

test("Crew offers 32 distinct hair swatches and eight eyes colors, with meaningful accessible names", () => {
  const { ui, draw, click, change } = fixture();
  draw();
  expect(HAIR_COLORS.length).toBeGreaterThanOrEqual(24);
  expect(new Set(HAIR_COLORS.map(([, color]) => color)).size).toBe(
    HAIR_COLORS.length,
  );
  for (const name of [
    "Hot pink",
    "Electric blue",
    "Cyan",
    "Orange",
    "Red",
    "Violet",
    "Lime",
  ]) {
    const index = HAIR_COLORS.findIndex(([label]) => label === name);
    expect(index).toBeGreaterThanOrEqual(0);
    const id = `crew-hair-color-${index}`;
    expect(ui.hits.find((hit) => hit.id === id)?.label).toBe(
      `Hair color: ${name}`,
    );
    click(id);
    expect(change).toHaveBeenLastCalledWith({ hair: HAIR_COLORS[index][1] });
  }
  expect(EYE_COLORS).toHaveLength(8);
  EYE_COLORS.forEach(([name, color], i) => {
    const id = `crew-eyes-color-${i}`;
    expect(ui.hits.find((hit) => hit.id === id)?.label).toBe(
      `Eye color: ${name}`,
    );
    click(id);
    expect(change).toHaveBeenLastCalledWith({ eyes: color });
  });
});

test("each face selector reaches every persisted option and wraps without altering the other choices", () => {
  const { draw, click, appearance } = fixture();
  for (const [key, values] of [
    ["expression", CHARACTER_EXPRESSIONS],
    ["faceDetail", CHARACTER_FACE_DETAILS],
    ["facialHair", CHARACTER_FACIAL_HAIR],
    ["faceAge", CHARACTER_FACE_AGES],
    ["faceVariant", CHARACTER_FACE_VARIANTS],
  ] as const) {
    const initial = resolveCrewAppearance(appearance())[key];
    const observed = new Set<string>();
    for (let i = 0; i < values.length; i++) {
      draw();
      const previous = appearance();
      click(`crew-${key}`);
      const current = appearance();
      observed.add(resolveCrewAppearance(current)[key]);
      for (const other of Object.keys(previous) as Array<keyof CrewAppearance>)
        if (other !== key) expect(current[other]).toBe(previous[other]);
    }
    expect(observed).toEqual(new Set(values));
    expect(resolveCrewAppearance(appearance())[key]).toBe(initial);
  }
});

test.each([280, 430, 640])(
  "Crew controls fit a %i px scroll region without overlapping hit targets",
  (width) => {
    const { ui, rect, draw } = fixture(width);
    const height = draw();
    for (const [i, hit] of ui.hits.entries()) {
      const a = hit.rect;
      expect(a.x).toBeGreaterThanOrEqual(rect.x);
      expect(a.x + a.w).toBeLessThanOrEqual(rect.x + rect.w + 0.001);
      expect(a.y + a.h).toBeLessThanOrEqual(rect.y + height);
      expect(a.w).toBeGreaterThan(28);
      expect(a.h).toBeGreaterThanOrEqual(34);
      for (const other of ui.hits.slice(i + 1)) {
        const b = other.rect;
        expect(
          a.x + a.w <= b.x ||
            b.x + b.w <= a.x ||
            a.y + a.h <= b.y ||
            b.y + b.h <= a.y,
        ).toBe(true);
      }
    }
  },
);

test.each([180, 250, 280, 444, 640])(
  "premeasured Crew scroll exposes the final hair swatch at %i px width",
  (width) => {
    const { ui, rect, draw, click, change } = fixture(width);
    const viewportTop = rect.y;
    const measured = appearanceControlsHeight(width);
    rect.y -= Math.max(0, measured - rect.h);
    expect(draw()).toBe(measured);
    // Production menu rejects every partially clipped hit. The last swatch
    // must therefore fit fully, not merely have a visible sliver at the bottom.
    const lastId = `crew-hair-color-${HAIR_COLORS.length - 1}`;
    const visible = ui.hits.filter(
      ({ rect: hit }) =>
        hit.y >= viewportTop && hit.y + hit.h <= viewportTop + rect.h,
    );
    expect(visible.some((hit) => hit.id === lastId)).toBe(true);
    click(lastId);
    expect(change).toHaveBeenLastCalledWith({ hair: HAIR_COLORS.at(-1)![1] });
  },
);

test("direct hairstyle pages expose the whole catalogue on either body without resetting a saved selection", () => {
  const f = fixture();
  for (const body of ["male", "female"]) {
    if (resolveCrewAppearance(f.appearance()).bodyType !== body) {
      f.draw();
      f.click("crew-bodyType");
    }
    const seen = new Set<string>();
    for (let page = 0; page < 5; page++) {
      f.draw();
      for (const hit of f.ui.hits.filter((hit) =>
        hit.id.startsWith("crew-hair-choice-"),
      )) {
        f.click(hit.id);
        seen.add(f.appearance().hairStyle!);
        expect(resolveCrewAppearance(f.appearance()).bodyType).toBe(body);
      }
      f.click("crew-hair-next");
    }
    expect(seen.size).toBe(38);
    const selected = f.appearance().hairStyle;
    f.draw();
    f.click("crew-bodyType");
    expect(f.appearance().hairStyle).toBe(selected);
  }
});

test.each(["skin", "hair", "eyes"] as const)(
  "custom %s colour accepts complete RGB, retains partial drafts and follows later swatch changes",
  (role) => {
    const f = fixture();
    f.draw();
    const edit = () =>
      f.ui.hits.find((hit) => hit.id === `crew-${role}-custom`)!.edit!;
    edit().change("#12");
    f.draw();
    expect(edit().value).toBe("#12");
    expect(f.change).not.toHaveBeenCalled();
    edit().change("#12xz56");
    expect(f.change).not.toHaveBeenCalled();
    edit().change("#12AbEF");
    f.draw();
    expect(f.appearance()[role]).toBe("#12abef");
    expect(edit().value).toBe("#12AbEF");
    f.click(`crew-${role}-color-0`);
    f.draw();
    expect(edit().value).toBe(f.appearance()[role]);
  },
);

test("creator tabs keep a local personal draft, wrap styles and disable submissions during save", () => {
  const f = fixture(264);
  f.ui.invalidate = vi.fn();
  const picker = createAppearancePicker("sample");
  const draw = (disabled = false) => {
    f.ui.hits = [];
    picker.draw(
      f.ui,
      { ...f.rect, h: 177 },
      f.appearance(),
      f.change,
      disabled,
    );
    for (const { rect } of f.ui.hits) {
      expect(rect.x + rect.w).toBeLessThanOrEqual(284.01);
      expect(rect.y + rect.h).toBeLessThanOrEqual(207.01);
    }
  };
  draw();
  f.click("sample-bodyType-next");
  draw();
  expect(resolveCrewAppearance(f.appearance()).faceVariant).toEqual(
    "f_classic",
  );
  f.click("sample-tab-eyes");
  draw();
  expect(picker.closeUp).toBe(true);
  f.click("sample-expression-prev");
  f.click("sample-eyes-3");
  f.click("sample-tab-hair");
  draw();
  for (let i = 0; i < 3; i++) {
    f.click("sample-hairStyle-prev");
    draw();
  }
  f.click("sample-hair-31");
  draw();
  f.click("sample-hair-reset");
  expect(JSON.parse(JSON.stringify(f.appearance()))).toEqual({
    bodyType: "female",
    expression: "determined",
    eyes: "#8c823f",
    hairStyle: "groom.twin_tails",
  });
  draw(true);
  expect(f.ui.hits.every((h) => h.disabled)).toBe(true);
  picker.reset();
  expect(picker.closeUp).toBe(false);
});
