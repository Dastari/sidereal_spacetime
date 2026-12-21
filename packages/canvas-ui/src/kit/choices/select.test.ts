import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChoiceOption, createOptionList, filterOptions } from "./options";
import { placePopover } from "./popover";
import {
  createAutocomplete,
  createCombobox,
  createMultiSelect,
  createOptionSearch,
  createSelect,
  fitChips,
} from "./select";
import { mount } from "./test-mount";
import { stationClockOptions } from "./world-options";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const field = { x: 20, y: 20, w: 240, h: 38 };
const modules: readonly ChoiceOption[] = [
  { value: "gun", label: "Autocannon", group: "Weapons", count: 6 },
  {
    value: "arc",
    label: "Arc disruptor",
    group: "Weapons",
    disabled: true,
    reason: "Needs Electronics 4",
  },
  { value: "shield", label: "Bulwark shield", group: "Defence" },
  {
    value: "air",
    label: "Oxygen scrubber",
    group: "Life support",
    keywords: "breathing",
  },
];
const many: readonly ChoiceOption[] = Array.from({ length: 4320 }, (_, i) => ({
  value: String(i),
  label: `Lot ${String(i).padStart(4, "0")}`,
}));

describe("filtering", () => {
  it("needs every word, ignores accents and case, and searches keywords", () => {
    expect(filterOptions(modules, "SHIELD defence")).toEqual([modules[2]]);
    expect(filterOptions(modules, "breath")).toEqual([modules[3]]);
    expect(
      filterOptions([{ value: "e", label: "Épave" }], "epave"),
    ).toHaveLength(1);
    expect(filterOptions(modules, " ")).toBe(modules);
  });
  it("puts names that start with the query first", () => {
    const rows = ["Iron ore", "Ore scanner"].map((label) => ({
      value: label,
      label,
    }));
    expect(filterOptions(rows, "ore").map((o) => o.label)).toEqual([
      "Ore scanner",
      "Iron ore",
    ]);
  });
});

describe("popover placement", () => {
  const anchor = { x: 100, y: 300, w: 200, h: 40 };
  it("opens below, flips above near the bottom, and stays on screen", () => {
    expect(placePopover(anchor, 200, 200, 960, 640).y).toBe(344);
    const up = placePopover({ ...anchor, y: 560 }, 200, 300, 960, 640);
    expect(up.y + up.h).toBe(556);
    expect(placePopover({ ...anchor, x: 900 }, 300, 100, 960, 640).x).toBe(652);
    const small = placePopover(anchor, 400, 300, 320, 640);
    expect([small.x, small.w]).toEqual([8, 304]);
  });
  it("shrinks to the room there is, or covers the field when there is none", () => {
    expect(placePopover(anchor, 200, 900, 960, 640).h).toBe(288);
    const low = placePopover({ ...anchor, y: 60 }, 200, 300, 960, 200);
    expect(low.y).toBeGreaterThanOrEqual(8);
    expect(low.y + low.h).toBeLessThanOrEqual(192);
    // A calendar cannot shrink, so it covers its field on a short screen.
    const mid = { ...anchor, y: 370 };
    expect(placePopover(mid, 200, 380, 960, 640).h).toBeLessThan(380);
    expect(placePopover(mid, 200, 380, 960, 640, true).h).toBe(380);
  });
  it("stays on screen when its field is not", () => {
    for (const y of [-900, -60, 610, 680, 1500])
      for (const rigid of [false, true]) {
        const r = placePopover({ ...anchor, y }, 200, 520, 320, 640, rigid);
        expect(r.y).toBeGreaterThanOrEqual(8);
        expect(r.y + r.h).toBeLessThanOrEqual(632);
        expect(r.h).toBe(520);
      }
  });
});

describe("select", () => {
  const setup = (options = modules, y = 20) => {
    const s = { value: "gun" as string | null };
    const f = mount((ui) => {
      const select = createSelect(ui, "m");
      return () =>
        select.draw(
          { ...field, y },
          {
            label: "Module",
            options,
            value: s.value,
            change: (v) => (s.value = v),
          },
        );
    });
    return { f, s };
  };
  it("opens, refuses a locked row and chooses another", () => {
    const { f, s } = setup();
    f.click("m");
    expect(f.ui.hasOverlay()).toBe(true);
    expect(f.has("m-list-row-arc")).toBe(false);
    f.click("m-list-row-shield");
    expect(s.value).toBe("shield");
    expect(f.ui.hasOverlay()).toBe(false);
  });
  it("runs on the keyboard, skips locked rows and returns focus", () => {
    const { f, s } = setup();
    f.focus("m");
    f.key("ArrowDown");
    expect(f.ui.focus).toBe("m-list");
    f.key("ArrowDown");
    f.key("Enter");
    expect(s.value).toBe("shield");
    expect(f.ui.focus).toBe("m");
  });
  it("closes with Escape and leaves the value", () => {
    const { f, s } = setup();
    f.click("m");
    f.key("Escape");
    expect(f.ui.hasOverlay()).toBe(false);
    expect(s.value).toBe("gun");
  });
  it("finds a row by typing its first letters", () => {
    const { f, s } = setup();
    f.click("m");
    f.type("ox");
    f.key("Enter");
    expect(s.value).toBe("air");
  });
  it("draws only the visible rows of a long list, and scrolls it", () => {
    const { f, s } = setup(many);
    f.click("m");
    const rows = () => f.ui.hits.filter((h) => h.id.startsWith("m-list-row-"));
    expect(rows().length).toBeLessThan(20);
    const before = rows()[0].id;
    f.wheel(100, 150, 600);
    expect(rows()[0].id).not.toBe(before);
    f.key("End");
    expect(f.has("m-list-row-4319")).toBe(true);
    f.key("Enter");
    expect(s.value).toBe("4319");
  });
  it("opens upwards at the bottom of the screen", () => {
    const { f } = setup(many, 590);
    f.click("m");
    expect(f.find("m-list").rect.y).toBeLessThan(590);
  });
  it("does not reopen after its screen was hidden", () => {
    let shown = true;
    const f = mount((ui) => {
      const select = createSelect(ui, "m");
      return () => {
        if (shown)
          select.draw(field, {
            label: "Module",
            options: modules,
            value: null,
            change: () => {},
          });
      };
    });
    f.click("m");
    shown = false;
    f.paint();
    shown = true;
    f.paint();
    expect(f.ui.hasOverlay()).toBe(false);
  });
});

describe("option list states", () => {
  const show = (extra: object) => {
    const f = mount((ui) => {
      const list = createOptionList(ui, "l");
      return (r) =>
        list.draw(r, { label: "L", options: [], pick: () => {}, ...extra });
    });
    const text = vi.spyOn(f.ui, "text");
    f.paint();
    return { f, words: text.mock.calls.map((c) => c[0]) };
  };
  it("shows empty, error and retry", () => {
    expect(show({ empty: "No docks" }).words).toContain("No docks");
    const retry = vi.fn();
    const { f, words } = show({ error: "Search failed", retry });
    expect(words).toContain("Search failed");
    f.click("l-retry");
    expect(retry).toHaveBeenCalledOnce();
    expect(show({ loading: true }).words).not.toContain("No options");
  });
});

describe("combobox", () => {
  const setup = (extra: object = {}) => {
    const s = { value: null as string | null };
    const f = mount((ui) => {
      const box = createCombobox(ui, "c");
      return () =>
        box.draw(field, {
          label: "Commodity",
          options: many,
          value: s.value,
          change: (v) => (s.value = v),
          ...extra,
        });
    });
    return { f, s };
  };
  it("filters while typing and takes the first match with Enter", () => {
    const { f, s } = setup();
    f.focus("c");
    f.type("0042");
    expect(f.ui.focus).toBe("c-text");
    expect(f.has("c-list-row-42")).toBe(true);
    f.key("Enter");
    expect(s.value).toBe("42");
    expect(f.ui.focus).toBe("c");
  });
  it("takes a pressed row", () => {
    const { f, s } = setup();
    f.click("c");
    f.click("c-list-row-3");
    expect(s.value).toBe("3");
  });
  it("keeps every letter typed before the panel is painted", () => {
    const { f } = setup();
    f.focus("c");
    const paint = f.ui.paint;
    f.ui.paint = () => {};
    f.type("004");
    f.ui.paint = paint;
    f.paint();
    // "4" alone would also match lot 14.
    expect(f.has("c-list-row-40")).toBe(true);
    expect(f.has("c-list-row-14")).toBe(false);
  });
  it("offers to create only a new name", () => {
    const create = vi.fn();
    const { f } = setup({ options: modules, create });
    f.click("c");
    f.type("autocannon");
    expect(f.has("c-list-row-create")).toBe(false);
    f.type("s");
    f.click("c-list-row-create");
    expect(create).toHaveBeenCalledWith("autocannons");
  });
});

describe("autocomplete", () => {
  const setup = () => {
    const s = { value: "" };
    const f = mount((ui) => {
      const box = createAutocomplete(ui, "a");
      return () =>
        box.draw(field, {
          label: "Beacon",
          options: modules,
          value: s.value,
          change: (v) => (s.value = v),
        });
    });
    return { f, s };
  };
  it("keeps free text on Enter and takes a suggestion after Down", () => {
    const { f, s } = setup();
    f.click("a-text");
    f.type("bul");
    expect(f.has("a-list-row-shield")).toBe(true);
    f.key("Enter");
    expect(s.value).toBe("bul");
    expect(f.ui.hasOverlay()).toBe(false);
    // Down marks the best match first, then moves on.
    for (let i = 0; i < 3; i++) f.key("Backspace");
    f.type("a");
    f.key("ArrowDown");
    f.key("Enter");
    expect(s.value).toBe("Autocannon");
  });
  it("shows no panel when nothing matches", () => {
    const { f } = setup();
    f.click("a-text");
    f.type("zz");
    expect(f.ui.hasOverlay()).toBe(false);
  });
});

describe("multi-select", () => {
  const setup = (limit?: number) => {
    const s = { value: ["gun"] as string[] };
    const f = mount((ui) => {
      const box = createMultiSelect(ui, "x");
      return () =>
        box.draw(field, {
          label: "Crew",
          options: modules,
          value: s.value,
          limit,
          change: (v) => (s.value = v),
        });
    });
    return { f, s };
  };
  it("ticks several, stays open and closes with Done", () => {
    const { f, s } = setup();
    f.click("x");
    f.click("x-list-row-shield");
    f.click("x-list-row-air");
    f.click("x-list-row-gun");
    expect(s.value).toEqual(["shield", "air"]);
    expect(f.ui.hasOverlay()).toBe(true);
    f.click("x-done");
    expect(f.ui.hasOverlay()).toBe(false);
  });
  it("stops at the limit but still allows removal", () => {
    const { f, s } = setup(2);
    f.click("x");
    f.click("x-list-row-shield");
    f.click("x-list-row-air");
    expect(s.value).toEqual(["gun", "shield"]);
    f.click("x-list-row-gun");
    expect(s.value).toEqual(["shield"]);
  });
  it("removes the last with Backspace in an empty search", () => {
    const { f, s } = setup();
    f.click("x");
    f.key("Backspace");
    expect(s.value).toEqual([]);
  });
  it("folds chips that do not fit", () => {
    expect(fitChips([50, 50, 50], 170)).toBe(3);
    expect(fitChips([50, 50, 50], 150)).toBe(2);
    expect(fitChips([50, 50, 50], 60)).toBe(0);
  });
});

describe("remote search", () => {
  beforeEach(() =>
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }),
  );
  const ui = { invalidate() {} } as never;
  it("waits for a pause, cancels the older query and reuses answers", async () => {
    const signals: AbortSignal[] = [];
    const load = vi.fn(async (q: string, signal: AbortSignal) => {
      signals.push(signal);
      await new Promise((r) => setTimeout(r, 100));
      return { options: [{ value: q, label: q }] };
    });
    const search = createOptionSearch(ui, load, { delay: 200 });
    search.search("a");
    search.search("ab");
    await vi.advanceTimersByTimeAsync(200);
    expect(load.mock.calls.map((c) => c[0])).toEqual(["ab"]);
    search.search("abc");
    expect(signals[0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(search.state.options[0].value).toBe("abc");
    search.search("abc ");
    search.search("x");
    search.search("abc");
    expect(search.state).toMatchObject({ loading: false });
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("reports a failure and retries", async () => {
    let fail = true;
    const search = createOptionSearch(
      ui,
      async () => {
        if (fail) throw new Error("offline");
        return { options: modules };
      },
      { delay: 0 },
    );
    search.search("q");
    await vi.advanceTimersByTimeAsync(1);
    expect(search.state.error).toBeTruthy();
    fail = false;
    search.retry();
    await vi.advanceTimersByTimeAsync(1);
    expect(search.state.error).toBeUndefined();
    expect(search.state.options).toBe(modules);
  });
});

it("station clocks show local time across midnight", () => {
  const at = Date.UTC(2412, 2, 14, 22, 30);
  const [a, b] = stationClockOptions(
    [
      { id: "a", name: "A", system: "Sol", offset: 330 },
      { id: "b", name: "B", system: "Sol", offset: -210 },
    ],
    at,
  );
  expect(a.detail).toBe("04:00");
  expect(a.description).toContain("UTC+05:30");
  expect(b.detail).toBe("19:00");
  expect(b.description).toContain("UTC−03:30");
});
