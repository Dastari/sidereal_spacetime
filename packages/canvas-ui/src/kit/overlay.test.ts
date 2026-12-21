import { afterEach, expect, test, vi } from "vitest";
import { createKitGallery } from "./gallery";
import { drawSpecimens } from "./gallery-page";
import { kitFixture } from "./test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function menuFixture() {
  const f = kitFixture();
  const calls: string[] = [];
  let open = false,
    nested = false;
  const { ui } = f;
  ui.modal = true;
  ui.draw = () => {
    ui.button("trigger", "Open", { x: 10, y: 10, w: 80, h: 30 }, () => {
      open = true;
    });
    ui.button("below", "Below", { x: 100, y: 100, w: 200, h: 40 }, () =>
      calls.push("below"),
    );
    if (!open) return;
    ui.overlay({
      id: "menu",
      rect: { x: 90, y: 90, w: 240, h: 160 },
      dismiss: () => {
        open = false;
        calls.push("dismiss menu");
      },
      draw: () => {
        ui.button("item", "Item", { x: 100, y: 200, w: 80, h: 30 }, () => {
          nested = true;
        });
        if (nested)
          ui.overlay({
            id: "sub",
            rect: { x: 340, y: 90, w: 100, h: 100 },
            dismiss: () => {
              nested = false;
              calls.push("dismiss sub");
            },
            draw: () =>
              ui.button("leaf", "Leaf", { x: 350, y: 100, w: 80, h: 30 }, () =>
                calls.push("leaf"),
              ),
          });
      },
    });
  };
  f.paint();
  return { ...f, calls, state: () => ({ open, nested }) };
}

test("an overlay blocks the controls it covers and closes on an outside press", () => {
  const f = menuFixture();
  f.click("trigger");
  expect(f.ui.hasOverlay()).toBe(true);
  f.clickAt(120, 120);
  expect(f.calls).toEqual([]);
  f.clickAt(700, 500);
  expect(f.calls).toEqual(["dismiss menu"]);
  expect(f.ui.hasOverlay()).toBe(false);
  f.click("below");
  expect(f.calls).toEqual(["dismiss menu", "below"]);
});

test("nested overlays close from the top, keeping the one that was pressed", () => {
  const f = menuFixture();
  f.click("trigger");
  f.click("item");
  f.click("leaf");
  expect(f.calls).toEqual(["leaf"]);
  f.clickAt(110, 120);
  expect(f.state()).toEqual({ open: true, nested: false });
  f.click("item");
  f.key("Escape");
  expect(f.state()).toEqual({ open: true, nested: false });
  f.key("Escape");
  expect(f.state()).toEqual({ open: false, nested: false });
});

test("Tab stays inside the overlay and focus returns to its trigger", () => {
  const f = menuFixture();
  f.key("F6");
  expect(f.ui.focus).toBe("trigger");
  f.key("Enter");
  expect(f.ui.focus).toBe("item");
  f.key("Tab");
  expect(f.ui.focus).toBe("item");
  f.key("Escape");
  expect(f.ui.focus).toBe("trigger");
  expect(f.ui.keyboard).toBe(true);
});

test("tooltips never intercept input", () => {
  const f = kitFixture();
  const action = vi.fn();
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("a", "A", { x: 0, y: 0, w: 100, h: 30 }, action);
    f.ui.overlay({
      id: "tip",
      capture: false,
      rect: { x: 0, y: 0, w: 200, h: 100 },
      dismiss: () => {},
      draw: () => f.ui.panel({ x: 0, y: 0, w: 200, h: 100 }),
    });
  };
  f.paint();
  expect(f.ui.hasOverlay()).toBe(false);
  f.click("a");
  expect(action).toHaveBeenCalledOnce();
});

test("a focused control can use its own keys and wheel", () => {
  const f = kitFixture();
  const seen: string[] = [];
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("grid", "Grid", { x: 0, y: 0, w: 100, h: 100 }, () => {});
    Object.assign(f.ui.hits.at(-1)!, {
      key: (e: { key: string }) => {
        if (e.key !== "ArrowRight") return false;
        seen.push(e.key);
        return true;
      },
      wheel: (dy: number) => {
        seen.push(`wheel ${dy}`);
        return true;
      },
    });
  };
  f.paint();
  f.click("grid");
  f.key("ArrowRight");
  f.wheel(50, 50, 30);
  expect(seen).toEqual(["ArrowRight", "wheel 30"]);
});

test("the gallery switches pages, scrolls and reflows at phone width", () => {
  for (const [w, h] of [
    [1280, 800],
    [390, 780],
  ]) {
    const f = kitFixture(w, h);
    const page = (id: string, height: number) => ({
      id,
      title: id,
      create: () => (frame: { area: { x: number; y: number; w: number } }) =>
        drawSpecimens(f.ui, { ...frame.area, h: 0 }, [
          {
            label: id,
            height,
            draw: (r) =>
              f.ui.button(`${id}-button`, id, { ...r, h: 30 }, () => {}),
          },
        ]),
    });
    const gallery = createKitGallery(f.ui, () => {}, {
      sections: [
        { id: "s", title: "S", pages: [page("one", 2000), page("two", 40)] },
      ],
      reducedMotion: () => true,
    });
    f.ui.draw = gallery.draw;
    f.ui.scroll = gallery.scroll;
    f.paint();
    expect(gallery.overflow()).toBeGreaterThan(1000);
    f.wheel(w - 60, 400, 35);
    // Scrolling clips the control at the viewport edge.
    expect(f.find("one-button").rect.h).toBeLessThan(30);
    if (w > 700) f.click("kit-page-s/two");
    else {
      f.click("kit-page");
      f.click("kit-page:choice:1");
    }
    expect(f.has("two-button")).toBe(true);
    expect(gallery.overflow()).toBe(0);
  }
});
