import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { afterEach, expect, it, vi } from "vitest";
import { every } from "@sidereal/content/test-every";
import { nameText } from "./kit/display/text";
import { kitFixture, touchScreen } from "./kit/test-fixture";
import * as phone from "./phone";
import { windowLooks } from "./screens/window-looks";
import { createFreightWindow } from "./shop-freight";
import { sampleFreight, sampleShop } from "./shop-gallery";
import { createKioskWindow } from "./shop-kiosk";
import type { ShopView } from "./shop-parts";
import { createShopWindow } from "./shop-window";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Box {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Phones held upright and sideways, and a desktop. */
const SIZES = [
  [320, 568],
  [360, 640],
  [390, 844],
  [430, 932],
  [568, 320],
  [640, 360],
  [844, 390],
  [1280, 720],
] as const;
const DONE = "Test credits received";

/** Draws one shop for a finger and gives back every text with its place. Letters are taken a little
 * wider than they are, and grow with the size, unlike in the plain fixture. */
function draw(
  shopId: string,
  [width, height]: readonly [number, number],
  patch: Partial<ShopView> = {},
) {
  const f = kitFixture(width, height);
  vi.stubGlobal("Image", class {});
  const texts: Box[] = [];
  const c = f.ui.ctx;
  const sizeOf = () => Number(/([\d.]+)px/.exec(c.font)?.[1] ?? 14);
  const spacing = () => parseFloat(c.letterSpacing) || 0;
  c.letterSpacing = "0px";
  const stack: [string, string][] = [];
  c.save = () => void stack.push([c.letterSpacing, c.font]);
  c.restore = () => {
    const last = stack.pop();
    if (last) [c.letterSpacing, c.font] = last;
  };
  c.measureText = ((t: string) => ({
    width: t.length * (sizeOf() * 0.56 + spacing()),
  })) as never;
  c.fillText = (text: string, x: number, y: number) =>
    void (
      text &&
      texts.push({ text, x, y, w: c.measureText(text).width, h: sizeOf() })
    );
  const sample = sampleShop(f.ui, shopId);
  const view = (): ShopView => ({
    ...sample.view(),
    allowance: true,
    notice: { text: DONE, tone: "success" },
    ...patch,
  });
  const actions = { ...sample.actions, allowance: vi.fn() };
  const window = shopId.startsWith("kiosk")
    ? createKioskWindow(view, actions)
    : createShopWindow(view, actions);
  f.ui.draw = () => {
    texts.length = 0;
    window.draw(f.ui);
  };
  f.ui.pointerType = "touch";
  f.paint();
  return { ...f, texts, view: view(), actions };
}
const apart = (a: Omit<Box, "text">, b: Omit<Box, "text">) =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

it("leads back to a talk that waits, clear of the sign", () => {
  for (const [id, size] of SIZES.map(
    (s) => ["orion-quartermaster", s] as const,
  )) {
    const talk = vi.fn(),
      f = draw(id, size, { talk, allowance: false }),
      button = f.ui.hits.find((h) => h.id.endsWith("-talk"))!,
      sign = f.texts.filter(
        (t) =>
          t.text &&
          nameText(f.view.name).includes(t.text) &&
          t.y < button.rect.y + 50,
      );
    expect(button.rect.h, id).toBeGreaterThanOrEqual(44);
    expect(button.rect.x + button.rect.w).toBeLessThanOrEqual(size[0]);
    for (const line of sign) expect(apart(line, button.rect), id).toBe(true);
    f.click(button.id);
    expect(talk).toHaveBeenCalledOnce();
    expect(draw(id, size).ui.hits.some((h) => h.id.endsWith("-talk"))).toBe(
      false,
    );
  }
});
it("offers what a counter does besides selling, beside the talk", () => {
  for (const size of SIZES) {
    const run = vi.fn(),
      service = { label: "Change your ship", short: "Change", run };
    const f = draw("ship-hall", size, {
        ...{ service, talk: vi.fn(), allowance: false },
      }),
      hit = (end: string) => f.ui.hits.find((h) => h.id.endsWith(end))!,
      button = hit("-service"),
      talk = hit("-talk");
    expect(button.rect.h).toBeGreaterThanOrEqual(44);
    expect(button.rect.x, `${size}`).toBeGreaterThanOrEqual(0);
    expect(apart(button.rect, talk.rect), `${size}`).toBe(true);
    for (const t of f.texts.filter((t) =>
      nameText(f.view.name).includes(t.text),
    ))
      if (t.y < button.rect.y + 50)
        expect(apart(t, button.rect), `${size} ${t.text}`).toBe(true);
    f.click(button.id);
    expect(run).toHaveBeenCalledOnce();
  }
  const off = draw("ship-hall", [1280, 720]);
  expect(off.ui.hits.some((h) => h.id.endsWith("-service"))).toBe(false);
});
it("shows the whole sign and purse at every size", () =>
  every(SIZES, (...size) => {
    for (const { id } of STATION_SHOPS.filter((s) => s.service !== "freight"))
      // A million does not go beside the longest sign on the very smallest phone.
      for (const credits of size[0] < 360 ? [23_920] : [23_920, 1_234_567]) {
        const at = `${id} ${credits}`;
        const f = draw(id, size, { balance: credits });
        const button = f.ui.hits.find((h) => h.id.endsWith("-allowance"));
        const purse = f.texts.find((t) =>
          t.text.includes(credits.toLocaleString("en-AU")),
        )!;
        expect(purse, at).toBeTruthy();
        // The sign is one line, or two whole ones in the same row as the purse.
        const words = nameText(f.view.name).split(" ");
        const lines = f.texts.filter(
          (t) =>
            Math.abs(t.y + t.h / 2 - purse.y - purse.h / 2) < 26 &&
            nameText(f.view.name).includes(t.text) &&
            t.x < purse.x,
        );
        expect(
          lines
            .map((t) => t.text)
            .join(" ")
            .split(" "),
          at,
        ).toEqual(words);
        for (const line of lines) {
          expect(line.h, at).toBeGreaterThanOrEqual(12);
          expect(apart(line, purse), at).toBe(true);
          if (button) expect(apart(line, button.rect), at).toBe(true);
          expect(line.x, at).toBeGreaterThanOrEqual(0);
        }
        expect(purse.x + purse.w, at).toBeLessThanOrEqual(size[0]);
        if (!button) continue;
        expect(apart(purse, button.rect), at).toBe(true);
        expect(button.rect.h, at).toBeGreaterThanOrEqual(44);
        // Nothing else to press lies under it.
        for (const h of f.ui.hits)
          if (
            /^(shop|kiosk)-(?!allowance|surface|scroll|resize|title|drag)/.test(
              h.id,
            )
          )
            expect(apart(h.rect, button.rect), `${at} ${h.id}`).toBe(true);
      }
  }));

it("shows the whole message at every size", () =>
  every(SIZES, (...size) => {
    for (const id of ["weapons", "kiosk-2"])
      for (const text of [DONE, "Bought Rifle"]) {
        const f = draw(id, size, { notice: { text, tone: "success" } });
        const message = f.texts.find((t) => t.text === text);
        expect(message, `${id} ${text}`).toBeTruthy();
        expect(message!.x + message!.w).toBeLessThanOrEqual(size[0]);
        for (const h of f.ui.hits)
          if (/^(shop|kiosk)-(?!surface|scroll|resize|title|drag)/.test(h.id))
            expect(apart(message!, h.rect), `${text} ${h.id}`).toBe(true);
      }
  }));

it("puts a long message on two lines of a narrow phone", () => {
  const text = "This item is bound to you, so no shop can buy it";
  const f = draw("weapons", [360, 640], { notice: { text, tone: "danger" } });
  const lines = f.texts.filter(
    (t) => text.includes(t.text) && t.text.length > 4,
  );
  expect(lines.map((t) => t.text).join(" ")).toBe(text);
});

it("keeps the compact counter title, actions and wallet separate with wide faction lettering", () => {
  touchScreen();
  const f = kitFixture(320, 568);
  vi.stubGlobal("Image", class {});
  const sample = sampleShop(f.ui, "weapons");
  const service = { label: "Change your ship", short: "Change", run: vi.fn() };
  const window = createShopWindow(
    () => ({
      ...sample.view(),
      balance: 1_234_567,
      talk: vi.fn(),
      service,
    }),
    sample.actions,
  );
  f.ui.phone = phone;
  f.ui.phonePage = true;
  f.ui.looks = windowLooks("trade");
  const words: string[] = [];
  f.ui.ctx.fillText = (text: string) => void words.push(text);
  f.ui.draw = () => {
    words.length = 0;
    window.draw(f.ui);
  };
  f.paint();
  expect(words.filter((t) => t === "WEAPONS")).toHaveLength(1);
  expect(words).toContain("1,234,567 cr");
  const talk = f.find("shop-talk").rect,
    change = f.find("shop-service").rect;
  expect(apart(talk, change)).toBe(true);
  expect(change.y + change.h).toBeLessThanOrEqual(
    f.find("shop-mode-buy").rect.y,
  );
  f.click("shop-service");
  expect(service.run).toHaveBeenCalledOnce();
  f.click("shop-mode-used");
  expect(f.find("shop-mode-used").a11y?.selected).toBe(true);
  f.click("shop-mode-sell");
  expect(f.find("shop-mode-sell").a11y?.selected).toBe(true);
});

it("uses the same freight tabs on a phone, with the full touch height and a working return", () => {
  touchScreen();
  const f = kitFixture(390, 844);
  vi.stubGlobal("Image", class {});
  f.ui.phone = phone;
  f.ui.phonePage = true;
  const sample = sampleFreight(f.ui, "Morning Star");
  const window = createFreightWindow(sample.view, sample.actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  const haul = f.find("freight-mode-haul");
  expect(haul.a11y?.role).toBe("tab");
  expect(haul.rect.h).toBeGreaterThanOrEqual(48);
  f.click(haul.id);
  expect(f.find(haul.id).a11y?.selected).toBe(true);
  expect(f.has("freight-load-waiting-0")).toBe(false);
  f.click("freight-mode-waiting");
  expect(f.has("freight-load-waiting-0")).toBe(true);
});
