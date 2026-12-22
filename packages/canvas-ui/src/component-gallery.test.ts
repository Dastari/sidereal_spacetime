import { afterEach, expect, test, vi } from "vitest";
import {
  createComponentGallery,
  galleryLayout,
  galleryPages,
} from "./component-gallery";
import { kitFixture } from "./kit/test-fixture";
import type { CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

test("gallery viewport bounds remain reachable at all owner review scales", () => {
  for (const [width, height] of [
    [960, 540],
    [1366, 768],
    [1920, 1080],
    [3440, 1440],
    [320, 260],
    [220, 100],
  ])
    for (const scale of [0.75, 1, 1.25, 1.5]) {
      const size = { width: width / scale, height: height / scale };
      const layout = galleryLayout(size.width, size.height);
      for (const rect of [layout.frame, layout.content]) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.w).toBeGreaterThanOrEqual(0);
        expect(rect.h).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w).toBeLessThanOrEqual(size.width);
        expect(rect.y + rect.h).toBeLessThanOrEqual(size.height);
      }
      expect(
        layout.cellWidth * layout.columns + layout.gap * (layout.columns - 1),
      ).toBeCloseTo(layout.content.w);
    }
});

function fixture() {
  const controls = new Map<
    string,
    {
      action: () => void;
      options: { selected?: boolean; disabled?: boolean; pending?: boolean };
    }
  >();
  const ui = {
    width: 640,
    height: 360,
    focus: "",
    keyboard: false,
    modal: false,
    hits: [] as { id: string; label: string; rect: Rect; action: () => void }[],
    panels: [] as Rect[],
    invalidate: vi.fn(),
    measureWidth: (_font: string, text: string) => text.length * 7,
    ctx: {
      createLinearGradient() {
        return { addColorStop() {} };
      },
      measureText(value: string) {
        return { width: value.length * 7 };
      },
      rotate() {},
      arcTo() {},
      bezierCurveTo() {},
      quadraticCurveTo() {},
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      clip() {},
      fillRect() {},
      strokeRect() {},
      translate() {},
      scale() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      stroke() {},
      arc() {},
      fill() {},
      setLineDash() {},
    },
    scrollRegion(_rect: Rect, paint: () => void) {
      paint();
    },
    windowFrame: vi.fn(),
    passiveHover: () => false,
    pointerPosition: () => ({ x: -1, y: -1 }),
    panel() {},
    text() {},
    paragraph() {},
    bar() {},
    input() {},
    slider() {},
    listButton(
      id: string,
      label: string,
      _description: string,
      r: Rect,
      action: () => void,
      selected = false,
    ) {
      controls.set(id, { action, options: { selected } });
      ui.hits.push({ id, label, rect: r, action });
    },
    openDialog: vi.fn(),
    closeDialog: vi.fn(() => false),
    hasDialog: () => false,
    hasActionMenu: () => false,
    captureActionMenu: vi.fn(),
    releaseActionMenu: vi.fn(),
    button(
      id: string,
      _label: string,
      r: Rect,
      action: () => void,
      options = {},
    ) {
      controls.set(id, { action, options });
      ui.hits.push({ id, label: _label, rect: r, action });
    },
    toggle(
      id: string,
      _label: string,
      value: boolean,
      _r: unknown,
      change: (v: boolean) => void,
    ) {
      controls.set(id, { action: () => change(!value), options: {} });
    },
  };
  return {
    ui,
    controls,
    gallery: createComponentGallery(ui as unknown as CanvasUI),
  };
}
test("live gallery blocks gameplay, combines control states and closes without domain callbacks", () => {
  const f = fixture();
  expect(f.gallery.draw()).toBe(false);
  f.gallery.open();
  f.gallery.draw();
  expect(f.ui.modal).toBe(true);
  f.controls.get("gallery-next")!.action();
  f.gallery.draw();
  f.controls.get("gallery-selected")!.action();
  f.controls.get("gallery-pending")!.action();
  f.gallery.draw();
  expect(f.controls.get("gallery-composed")!.options).toMatchObject({
    selected: true,
    pending: true,
    disabled: false,
  });
  expect(f.gallery.scroll(100)).toBe(true);
  f.gallery.close();
  expect(f.gallery.isOpen()).toBe(false);
  expect(f.gallery.scroll(100)).toBe(false);
  expect(f.ui.focus).toBe("");
  expect(f.ui.keyboard).toBe(false);
});

test("scrolling clips button hit regions to their painted viewport", () => {
  const f = fixture();
  f.ui.width = 320;
  f.ui.height = 260;
  f.gallery.open();
  f.gallery.draw();
  f.gallery.scroll(53);
  f.ui.hits = [];
  f.gallery.draw();
  const { content } = galleryLayout(f.ui.width, f.ui.height);
  const examples = f.ui.hits.filter(
    (hit) =>
      !["gallery-previous", "gallery-next", "gallery-back"].includes(hit.id),
  );
  expect(examples.length).toBeGreaterThan(0);
  for (const hit of examples) {
    expect(hit.rect.y).toBeGreaterThanOrEqual(content.y);
    expect(hit.rect.y + hit.rect.h).toBeLessThanOrEqual(content.y + content.h);
    expect(hit.rect.h).toBeGreaterThan(0);
  }
});

test("placement gallery exercises blocked, pending and actionable states without enabling scene input", () => {
  const { ui, gallery, controls } = fixture();
  ui.width = 390;
  ui.height = 620;
  gallery.open();
  gallery.draw();
  controls.get("gallery-previous")!.action();
  gallery.draw();
  expect(controls.get("deck-confirm")?.options.disabled).toBe(false);
  controls.get("gallery-placement-1")!.action();
  gallery.draw();
  expect(controls.get("deck-confirm")?.options.disabled).toBe(true);
  expect(controls.get("deck-rotate")?.options.disabled).toBe(false);
  controls.get("gallery-placement-2")!.action();
  gallery.draw();
  expect(controls.get("deck-confirm")?.options.pending).toBe(true);
  expect(controls.get("deck-cancel")?.options.disabled).toBe(true);
  expect(ui.modal).toBe(true);
  expect(ui).not.toHaveProperty("allowScenePointer", true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("Media & Focus gallery page exercises pending/ready/error media, tabs, disabled cards and narrow viewports", () => {
  const { ui, gallery, controls } = fixture();
  const urls = new Set<string>();
  vi.stubGlobal(
    "Image",
    class {
      complete = true;
      naturalWidth = 128;
      naturalHeight = 128;
      set src(url: string) {
        urls.add(url);
      }
    },
  );
  const labels = vi.spyOn(ui, "text");
  ui.width = 340;
  ui.height = 560;
  gallery.open();
  gallery.draw();
  const targetIndex = galleryPages.indexOf("Media & Focus");
  expect(targetIndex).toBeGreaterThan(0);
  for (let i = 0; i < targetIndex; i++) {
    controls.get("gallery-next")!.action();
  }
  gallery.draw();
  expect(
    urls.has("/assets/ship-objects/freight-r001/cargo-crate-half.mask.png"),
  ).toBe(true);
  controls.get("gallery-service-choice")!.action();
  gallery.draw();
  expect(controls.get("gallery-media-pending")!.options.selected).toBe(true);
  controls.get("gallery-service-choice")!.action();
  gallery.draw();
  expect(controls.get("gallery-media-ready")!.options.selected).toBe(true);
  controls.get("gallery-create-tab-hair")!.action();
  gallery.draw();
  controls.get("gallery-create-hair-31")!.action();
  gallery.draw();
  expect(controls.get("gallery-create-hair-31")?.options.selected).toBe(true);
  controls.get("gallery-paint-scheme")!.action();
  gallery.draw();
  expect(controls.get("gallery-paint-factory")?.options.disabled).toBe(false);
  controls.get("gallery-paint-factory")!.action();
  gallery.draw();
  expect(controls.get("gallery-paint-factory")?.options.disabled).toBe(true);
  ui.hits = [];
  gallery.draw();

  // Media specimen toggles ready -> pending -> error -> empty without throwing.
  for (const status of ["pending", "error", "empty", "ready"] as const) {
    const btn = controls.get(`gallery-media-${status}`);
    expect(btn).toBeDefined();
    btn!.action();
    ui.hits = [];
    gallery.draw();
    if (status === "pending" || status === "error")
      expect(
        labels.mock.calls.some(
          (c) =>
            (c as unknown[])[0] ===
            (status === "pending"
              ? "Loading character…"
              : "Character preview unavailable"),
        ),
      ).toBe(true);
    expect(controls.get(`gallery-media-${status}`)?.options.selected).toBe(
      true,
    );
  }

  // Tab bar keeps locked tab disabled and switches to enabled Loadout tab.
  expect(controls.get("gallery-glass-tab-locked")?.options.disabled).toBe(true);
  controls.get("gallery-glass-tab-loadout")!.action();
  ui.hits = [];
  gallery.draw();
  expect(controls.get("gallery-glass-tab-loadout")?.options.selected).toBe(
    true,
  );

  // Scroll down on the narrow 340x560 viewport to bring the card grid into the clipped content area.
  expect(gallery.scroll(260)).toBe(true);
  ui.hits = [];
  gallery.draw();
  const disabledCard = ui.hits.find((h) => h.id === "gallery-card-disabled");
  expect(disabledCard).toBeDefined();
  expect((disabledCard as { disabled?: boolean }).disabled).toBe(true);
});

test("stock gallery places a spare item and returns it without gameplay callbacks", () => {
  const { ui, gallery, controls } = fixture();
  ui.width = 480;
  ui.height = 760;
  gallery.open();
  gallery.draw();
  for (let i = 0; i < galleryPages.indexOf("Stock"); i++)
    controls.get("gallery-next")!.action();
  gallery.draw();
  expect(controls.get("rack-stock-drone")!.options.disabled).toBe(true);
  expect(controls.get("rack-take")!.options.disabled).toBe(true);
  controls.get("rack-stock-data-pad")!.action();
  gallery.draw();
  expect(controls.get("rack-take")!.options.disabled).toBe(false);
  controls.get("rack-take")!.action();
  gallery.draw();
  expect(controls.get("rack-stock-data-pad")!.options.disabled).toBe(false);
});
test("route planning gallery separates route selection, undo and reset", () => {
  const f = fixture();
  f.ui.width = 390;
  f.ui.height = 630;
  f.gallery.open();
  f.gallery.draw();
  for (let i = 0; i < galleryPages.indexOf("Routing"); i++)
    f.controls.get("gallery-next")!.action();
  f.gallery.draw();
  const press = (id: string) => {
    f.controls.get("inspector-" + id)!.action();
    f.gallery.draw();
  };
  const reset = () => f.controls.get("inspector-reset")?.options.disabled;
  expect(reset()).toBe(true);
  press("more");
  expect(reset()).toBe(false);
  press("next");
  expect(reset()).toBe(true);
  press("previous");
  expect(reset()).toBe(false);
  press("undo");
  expect(reset()).toBe(true);
  press("flip");
  expect(reset()).toBe(false);
  press("reset");
  expect(reset()).toBe(true);
});

test("diplomacy specimen has local war and ceasefire actions", () => {
  const f = kitFixture(920, 730);
  const gallery = createComponentGallery(f.ui);
  gallery.open("Factions");
  f.ui.draw = () => void gallery.draw();
  f.paint();
  expect(f.has("sentinel-waypoint")).toBe(true);
  f.click("declare-federation");
  f.click("dialog-accept");
  expect(f.has("cease-federation")).toBe(true);
  expect(f.has("declare-federation")).toBe(false);
});

test("machine specimens use the machine title and keep touch targets within the rotated window", () => {
  const { ui, controls, gallery } = fixture();
  gallery.open("Smelter");
  for (const [w, h] of [
    [390, 844],
    [320, 568],
    [1280, 810],
    [844, 390],
  ]) {
    ui.width = w;
    ui.height = h;
    function draw() {
      ui.hits = [];
      controls.clear();
      gallery.draw();
      expect(ui.windowFrame.mock.lastCall?.[1]).toBe("Small smelter");
      for (const { rect } of ui.hits) {
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w).toBeLessThanOrEqual(w + 0.001);
        expect(rect.y + rect.h).toBeLessThanOrEqual(h + 0.001);
        expect(rect.h).toBeGreaterThanOrEqual(43);
      }
    }
    draw();
    expect(controls.has("processor-input")).toBe(true);
    controls.get("processor-input")!.action();
    controls.get("machine-tab-Batch")?.action();
    draw();
    expect(controls.get("batch-start")?.options.disabled).toBe(false);
    controls.get("batch-start")!.action();
    draw();
    expect(controls.get("batch-hold")?.options.disabled).toBe(false);
    controls.get("batch-cancel")!.action();
    controls.get("machine-tab-History")?.action();
    draw();
    (
      controls.get("machine-tab-Stacks") ??
      controls.get("machine-tab-Production")
    )?.action();
  }
  gallery.open("Recycler");
  gallery.draw();
  expect(ui.windowFrame.mock.lastCall?.[1]).toBe("Medium recycler");
  controls.get("line-jam")!.action();
  ui.hits = [];
  gallery.draw();
  expect(ui.hits.find((h) => h.id === "line-jam")?.label).toBe("Clear jam");
});

test("Windows gallery exercises managed windows, compact context menus, dialogs, and desktop/touch sizes", () => {
  const { ui, controls, gallery } = fixture();
  gallery.open("Windows");
  for (const [w, h] of [
    [1280, 810],
    [390, 844],
    [844, 390],
  ]) {
    ui.width = w;
    ui.height = h;
    ui.hits = [];
    controls.clear();
    gallery.draw();
    expect(controls.has("wm-toggle-smelter")).toBe(true);
    expect(controls.has("wm-toggle-cargo")).toBe(true);
    expect(controls.has("wm-open-dialog")).toBe(true);
    if (w < 540) {
      expect(controls.has("wm-tab-wm-smelter")).toBe(true);
      expect(controls.has("wm-tab-wm-cargo")).toBe(true);
      expect(
        ui.hits.find((hit) => hit.id === "wm-tab-wm-smelter")!.rect.h,
      ).toBeGreaterThanOrEqual(44);
    }
  }

  // Open context menu from Cargo item overflow button and trigger dialog from top toolbar.
  ui.width = 1280;
  ui.height = 810;
  ui.hits = [];
  controls.clear();
  gallery.draw();
  controls.get("wm-cargo-more-iron-ore")!.action();
  ui.hits = [];
  gallery.draw();
  expect(ui.hits.some((h) => h.id === "wm-menu-inspect-iron-ore")).toBe(true);
  expect(ui.hits.some((h) => h.id === "wm-menu-jettison-iron-ore")).toBe(true);

  controls.get("wm-open-dialog")!.action();
  expect(ui.openDialog).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "purge-smelter",
      title: "Purge smelter queue?",
      tone: "danger",
    }),
  );
});
