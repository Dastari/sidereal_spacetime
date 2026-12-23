import { afterEach, expect, test, vi } from "vitest";
import { createKitGallery } from "./gallery";
import { createKitGalleryWindow } from "./gallery-window";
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

test("a command that closes its menu and opens a dialog leaves the dialog in charge", () => {
  const f = kitFixture();
  let open = false;
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("trigger", "Open", { x: 0, y: 0, w: 80, h: 30 }, () => {
      open = true;
    });
    if (open)
      f.ui.overlay({
        id: "menu",
        rect: { x: 0, y: 40, w: 200, h: 80 },
        dismiss: () => (open = false),
        draw: () =>
          f.ui.button("purge", "Purge", { x: 4, y: 44, w: 90, h: 30 }, () => {
            open = false;
            f.ui.openDialog({
              title: "Purge?",
              message: "",
              onAccept: () => {},
            });
          }),
      });
  };
  f.paint();
  f.key("F6");
  f.key("Enter");
  expect(f.ui.focus).toBe("purge");
  f.key("Enter");
  expect(f.ui.hasDialog()).toBe(true);
  expect(f.ui.focus).toBe("dialog-cancel");
  f.key("Escape");
  expect(f.ui.focus).toBe("trigger");
});

test("an overlay opened by another one returns focus to the first trigger", () => {
  const f = kitFixture();
  let open = "";
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("trigger", "Open", { x: 0, y: 0, w: 80, h: 30 }, () => {
      open = "menu";
    });
    for (const id of ["menu", "sheet"])
      if (open === id)
        f.ui.overlay({
          id,
          rect: { x: 0, y: 40, w: 200, h: 80 },
          dismiss: () => (open = ""),
          draw: () =>
            f.ui.button(`${id}-a`, id, { x: 4, y: 44, w: 90, h: 30 }, () => {
              open = "sheet";
            }),
        });
  };
  f.paint();
  f.key("F6");
  f.key("Enter");
  f.key("Enter");
  expect(f.ui.focus).toBe("sheet-a");
  f.key("Escape");
  expect(f.ui.focus).toBe("trigger");
});

test("an interactive layer works beside the page and above a modal overlay", () => {
  const f = kitFixture();
  const calls: string[] = [];
  let modal = false;
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("page", "Page", { x: 0, y: 0, w: 80, h: 30 }, () =>
      calls.push("page"),
    );
    f.ui.overlay({
      id: "toast",
      capture: false,
      interactive: true,
      above: true,
      rect: { x: 300, y: 300, w: 200, h: 60 },
      dismiss: () => {},
      draw: () =>
        f.ui.button("undo", "Undo", { x: 310, y: 310, w: 80, h: 30 }, () =>
          calls.push("undo"),
        ),
    });
    if (modal)
      f.ui.overlay({
        id: "modal",
        backdrop: true,
        rect: { x: 100, y: 100, w: 300, h: 150 },
        dismiss: (reason) => {
          calls.push(reason);
          modal = false;
        },
        draw: () => {},
      });
  };
  f.paint();
  f.click("undo");
  f.click("page");
  expect(f.ui.hasOverlay()).toBe(false);
  modal = true;
  f.paint();
  f.click("undo");
  expect(modal).toBe(true);
  f.pointer("pointermove", 20, 15);
  expect(f.ui.hover).toBe("");
  f.clickAt(20, 15);
  expect(calls).toEqual(["undo", "page", "undo", "outside"]);
});

test("areas an overlay leaves open keep working, and a refused close stays open", () => {
  const f = kitFixture();
  let presses = 0,
    asked = 0;
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("title", "Title", { x: 0, y: 0, w: 80, h: 30 }, () => {
      presses++;
    });
    f.ui.button("page", "Page", { x: 0, y: 300, w: 80, h: 30 }, () => {
      presses += 100;
    });
    f.ui.overlay({
      id: "menu",
      rect: { x: 0, y: 40, w: 200, h: 80 },
      within: [{ x: 0, y: 0, w: 80, h: 30 }],
      dismiss: () => {
        asked++;
      },
      draw: () => {},
    });
  };
  f.paint();
  f.pointer("pointermove", 10, 10);
  expect(f.ui.hover).toBe("title");
  f.click("title");
  expect([presses, asked]).toEqual([1, 0]);
  f.click("page");
  expect([presses, asked]).toEqual([1, 1]);
  expect(f.ui.hasOverlay()).toBe(true);
});

test("an overlay handles keys and wheel its controls leave unused", () => {
  const f = kitFixture();
  const seen: string[] = [];
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("under", "Under", { x: 0, y: 0, w: 400, h: 400 }, () => {});
    f.ui.hits.at(-1)!.wheel = () => !!seen.push("under");
    f.ui.overlay({
      id: "list",
      rect: { x: 0, y: 0, w: 200, h: 200 },
      key: (e) => e.key === "ArrowDown" && !!seen.push("down"),
      wheel: () => !!seen.push("wheel"),
      dismiss: () => seen.push("dismiss"),
      draw: () => {},
    });
  };
  f.paint();
  f.key("ArrowDown");
  f.wheel(50, 50, 10);
  f.key("Escape");
  expect(seen).toEqual(["down", "wheel", "dismiss"]);
});

test("a closing overlay fades out without keeping its controls", () => {
  const f = kitFixture();
  let open = true,
    draws = 0;
  f.ui.modal = true;
  f.ui.draw = () => {
    if (open)
      f.ui.overlay({
        id: "sheet",
        motion: { from: "right", distance: 200 },
        rect: { x: 0, y: 0, w: 200, h: 200 },
        dismiss: () => (open = false),
        draw: () => {
          draws++;
          f.ui.button("a", "A", { x: 0, y: 0, w: 80, h: 30 }, () => {});
        },
      });
  };
  f.paint();
  open = false;
  draws = 0;
  f.paint();
  expect(draws).toBeGreaterThan(0);
  expect(f.has("a")).toBe(false);
  f.paint();
  draws = 0;
  f.paint();
  expect(draws).toBe(0);
  open = true;
  f.paint();
  f.ui.reducedMotion = () => true;
  open = false;
  draws = 0;
  f.paint();
  expect(draws).toBe(0);
});

test("a list opened inside an overlay closes before the overlay", () => {
  const f = kitFixture();
  let open = true,
    value = "a";
  f.ui.modal = true;
  f.ui.draw = () => {
    if (open)
      f.ui.overlay({
        id: "sheet",
        backdrop: true,
        rect: { x: 0, y: 0, w: 300, h: 200 },
        dismiss: () => (open = false),
        draw: () =>
          f.ui.select(
            "pick",
            "Pick",
            ["a", "b"],
            value,
            { x: 10, y: 10, w: 200, h: 30 },
            (v) => (value = v),
          ),
      });
  };
  f.paint();
  f.click("pick");
  f.click("pick:choice:1");
  expect(value).toBe("b");
  f.click("pick");
  f.key("Escape");
  expect(open).toBe(true);
  f.key("Escape");
  expect(open).toBe(false);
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

test("the gallery opens as a window and gives the screen its own settings back", async () => {
  const f = kitFixture(1000, 600);
  const closed = vi.fn(),
    own = () => false;
  f.ui.reducedMotion = own;
  const gallery = createKitGalleryWindow(f.ui, closed, () => true);
  f.ui.draw = () => void gallery.draw();
  f.paint();
  expect(gallery.isOpen()).toBe(false);
  expect(gallery.scroll(40)).toBe(false);
  await gallery.open();
  f.paint();
  expect(f.has("kit-close")).toBe(true);
  expect(f.ui.reducedMotion?.()).toBe(true);
  f.click("kit-close");
  expect(gallery.isOpen()).toBe(false);
  expect(closed).toHaveBeenCalledOnce();
  expect(f.ui.reducedMotion).toBe(own);
});

test("a gallery closed while it downloads stays closed", async () => {
  const f = kitFixture(1000, 600);
  const closed = vi.fn(),
    own = () => false;
  f.ui.reducedMotion = own;
  const gallery = createKitGalleryWindow(f.ui, closed);
  const opened = gallery.open();
  expect(gallery.isOpen()).toBe(true);
  expect(gallery.draw()).toBe(false);
  gallery.close();
  await opened;
  expect(gallery.isOpen()).toBe(false);
  expect(gallery.draw()).toBe(false);
  expect(closed).toHaveBeenCalledOnce();
  expect(f.ui.reducedMotion).toBe(own);
  await gallery.open();
  expect(gallery.draw()).toBe(true);
});
