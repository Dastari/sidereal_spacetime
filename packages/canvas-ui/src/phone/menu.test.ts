import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture, touchScreen } from "../kit/test-fixture";
import { createSystemMenu, type SystemMenuProps } from "../system-menu";
import * as phone from "./index";
import { SETTINGS_PAGES, type SettingsPage } from "../settings/pages";

beforeEach(touchScreen);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const nothing = () => {};
function open(w: number, h: number) {
  const f = kitFixture(w, h),
    menu = createSystemMenu(f.ui),
    chosen = vi.fn(),
    p = {
      close: vi.fn(),
      floorDirections: { value: false, set: vi.fn() },
      commands: [
        { id: "open-quests", label: "Quests", icon: "task-list", run: chosen },
      ],
      display: {
        scale: { value: f.ui.scale, set: (v: number) => (f.ui.scale = v) },
      },
      ...{ graphics: {}, sound: {}, account: {} },
      comfort: {
        motion: { value: false, set: nothing },
        flash: { value: false, set: vi.fn() },
      },
    } satisfies SystemMenuProps;
  f.ui.phone = phone;
  f.ui.phonePage = true;
  f.ui.draw = () => menu.draw(p);
  menu.show("Home");
  f.paint();
  return { f, menu, p, chosen };
}

it("reaches every page of the settings with a thumb, and goes back one step at a time", () => {
  for (const [w, h] of [
    [390, 844],
    [360, 640],
    [844, 390],
    [667, 375],
  ] as const) {
    const { f, menu, p, chosen } = open(w, h);
    f.click("open-quests");
    expect(chosen).toHaveBeenCalledOnce();
    f.click("phone-settings");
    const row = f.find("system-menu-tabs-Display").rect;
    const choose = (page: SettingsPage) => {
      const tab = "system-menu-tabs-" + page;
      if (!f.has(tab)) {
        f.click("system-menu-tabs-more");
        f.click(page);
      } else f.click(tab);
      expect(menu.page).toBe(page);
      const { rect } = f.find(tab);
      expect(rect.y).toBe(row.y);
      expect(rect.h, `${page} at ${w}`).toBeGreaterThanOrEqual(44);
      expect(rect.x + rect.w).toBeLessThanOrEqual(w);
    };
    expect(f.has("system-menu-tabs-Gameplay")).toBe(true);
    for (const page of SETTINGS_PAGES) choose(page);
    choose("Gameplay");
    expect(f.find("floor-directions").rect.y).toBeGreaterThanOrEqual(
      row.y + row.h,
    );
    f.click("floor-directions");
    expect(p.floorDirections.set).toHaveBeenCalledWith(true);
    choose("Comfort");
    f.click("flash");
    expect(p.comfort.flash.set).toHaveBeenCalledWith(true);
    expect(menu.back()).toBe(true);
    expect(menu.page).toBe("Home");
    expect(menu.back()).toBe(false);
  }
});
it("makes the pages larger, and never the buttons of the game", () => {
  const { f } = open(390, 844);
  f.click("phone-settings");
  f.click("system-menu-tabs-Display");
  f.click("scale-1.25");
  expect(f.ui.scale).toBe(1.25);
  f.ui.phonePage = false;
  expect(f.ui.scale).toBe(1);
});
