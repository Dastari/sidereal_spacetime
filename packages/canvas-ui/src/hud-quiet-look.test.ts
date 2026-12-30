import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uiTheme, withSkin, wornSkin } from "@sidereal/ui/theme";
import {
  fixtureActions,
  states,
} from "../../../scripts/game-ui-review/fixtures";
import { createGameUI, type GameUIState } from "./index";
import { drawPlate } from "./kit/display/hud";
import { alpha } from "./kit/display/text";
import { inkContext } from "./kit/test-context";
import { kitFixture } from "./kit/test-fixture";
import type { Rect } from "./layout";
import { drawLockPanel, type LockPanel } from "./lock-panel";
import { pageLook } from "./screens/page-themes";
import { windowLooks } from "./screens/window-looks";
import type { CanvasServiceView } from "./ship-systems";
import { palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

const surface = vi.hoisted(() => ({
  make: () => undefined as unknown,
  paint: () => {},
}));
vi.mock("./scene-surface", () => ({
  sceneSurface: () => (paint: () => void) => {
    surface.paint = paint;
    return surface.make();
  },
}));

beforeEach(() => {
  const layer = () => {
    const ctx = inkContext();
    return {
      layer: { isEnabled: true, dispose() {} },
      texture: {
        hasAlpha: true,
        getContext: () => ctx,
        scaleTo() {},
        send(_part?: Rect) {},
        dispose() {},
      },
    };
  };
  surface.make = () => ({ ...layer(), marks: layer(), stop() {} });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("draws HUD panels in the borderless own look when windowLooks is on and restores frames when off", () => {
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("innerHeight", 720);
  vi.stubGlobal(
    "Image",
    class {
      addEventListener() {}
    },
  );
  const f = kitFixture(1280, 720);
  Object.assign(document, {
    createElement: () => ({ getContext: () => inkContext() }),
  });

  const looks = windowLooks("federation");
  let state: GameUIState = {
    ...states.trouble!,
    windowLooks: looks,
  };
  const seen: string[] = [];
  const service: CanvasServiceView = {
    scroll: () => false,
    draw() {
      seen.push(uiTheme.panel.form);
    },
  };
  const actions = fixtureActions(
    () => state,
    () => {},
    () => {},
  );
  actions.readService = () => service;

  const game = createGameUI(f.ui.canvas, {} as never, state, actions);
  f.advance(40);
  surface.paint();
  expect(seen).toEqual(["fill"]);

  // Turning windowLooks off restores the framed look on the next update.
  state = { ...state, windowLooks: undefined };
  game.update(state, actions);
  f.advance(40);
  surface.paint();
  expect(seen).toEqual(["fill", "frame"]);
  game.dispose();

  // Independent piece repaints keep the own skin instead of reverting to framed.
  const f2 = kitFixture(1280, 720);
  let pieceForm = "";
  f2.ui.looks = looks;
  f2.ui.draw = () => {
    f2.ui.dress("own", () => {
      f2.ui.piece("helm-sample", () => {
        pieceForm = uiTheme.panel.form;
      });
    });
  };
  f2.paint();
  expect(pieceForm).toBe("fill");
  pieceForm = "";
  f2.ui.repaint("helm-sample", 0);
  f2.advance(50);
  f2.paint();
  expect(pieceForm).toBe("fill");
});

it("adds a 3 px left signal edge only on warning/danger/good borderless plates, never on blue or neutral plates", () => {
  const f = kitFixture(800, 600);
  f.ui.looks = windowLooks("federation");
  const rects: { fill: string; x: number; y: number; w: number; h: number }[] =
    [];
  f.ui.ctx.fillRect = ((x: number, y: number, w: number, h: number) => {
    rects.push({ fill: String(f.ui.ctx.fillStyle), x, y, w, h });
  }) as typeof f.ui.ctx.fillRect;

  const box = { x: 20, y: 30, w: 280, h: 80 };
  f.ui.dress("own", () => {
    for (const signal of [
      palette.red,
      palette.gold,
      palette.green,
      uiTheme.colors.signalRed,
      alpha(palette.gold, 0.55),
    ]) {
      rects.length = 0;
      drawPlate(f.ui, box, { accent: signal });
      expect(rects).toHaveLength(2);
      expect(rects[1]).toEqual({
        fill: signal,
        x: box.x,
        y: box.y,
        w: 3,
        h: box.h,
      });
    }
    for (const neutral of [
      undefined,
      palette.blue,
      palette.line,
      palette.muted,
      palette.text,
      alpha(palette.blue, 0.55),
    ]) {
      rects.length = 0;
      drawPlate(f.ui, box, { accent: neutral });
      expect(rects).toHaveLength(1);
    }
  });
});

it("keeps a nested place window in its own faction skin inside the own HUD wrap", () => {
  const f = kitFixture(1280, 720);
  const looks = windowLooks("federation");
  f.ui.looks = looks;
  const manager = createWindowManager(f.ui);
  const rect = { x: 40, y: 60, w: 420, h: 320 };
  manager.open("ship", rect);

  let hudSkin: unknown;
  let placeSkin: unknown;
  let afterSkin: unknown;
  f.ui.draw = () => {
    f.ui.dress("own", () => {
      hudSkin = wornSkin();
      manager.draw([
        {
          id: "ship",
          look: "place",
          title: "Ship systems",
          rect,
          draw() {
            placeSkin = wornSkin();
          },
        },
      ]);
      afterSkin = wornSkin();
    });
  };
  f.paint();
  expect(hudSkin).toBe(looks.own);
  expect(placeSkin).toBe(looks.place);
  expect(placeSkin).not.toBe(looks.own);
  expect(afterSkin).toBe(looks.own);
});

it("keeps the lock terminal keypad in its typed faction look and leaves world screens unchanged", () => {
  const f = kitFixture(800, 600);
  Object.assign(document, {
    createElement: () => ({
      width: 96,
      height: 96,
      getContext: () => inkContext(),
    }),
  });
  const looks = windowLooks("federation");
  f.ui.looks = looks;

  const panel: LockPanel = {
    target: "term-1",
    label: "Terminal",
    faction: "Riftjack",
    grade: 2,
    theme: "riftjack",
    status: "Locked",
    actions: ["Use code", "Sign in"],
  };
  f.ui.draw = () => {
    f.ui.dress("own", () => {
      drawLockPanel(f.ui, { x: 20, y: 20, w: 460, h: 420 }, panel, () => {});
    });
  };
  f.paint();
  expect(pageLook("riftjack").skin?.build?.action).toBe("typed");
  expect(f.ui.hits.some((h) => h.id === "lock-key-1")).toBe(true);

  const capturePanel = (withLooks: boolean) => {
    const calls: string[] = [];
    const fx = kitFixture(640, 480);
    fx.ui.looks = withLooks ? looks : undefined;
    fx.ui.ctx.fillRect = ((x: number, y: number, w: number, h: number) => {
      calls.push(`fillRect:${fx.ui.ctx.fillStyle}:${x},${y},${w},${h}`);
    }) as typeof fx.ui.ctx.fillRect;
    fx.ui.ctx.stroke = (() => {
      calls.push(`stroke:${fx.ui.ctx.strokeStyle}:${fx.ui.ctx.lineWidth}`);
    }) as typeof fx.ui.ctx.stroke;
    fx.ui.ctx.fill = (() => {
      calls.push(`fill:${fx.ui.ctx.fillStyle}`);
    }) as typeof fx.ui.ctx.fill;
    for (const theme of ["plain", "federation", "aegis", "works"] as const) {
      withSkin(pageLook(theme).skin, () => {
        fx.ui.panel({ x: 10, y: 10, w: 200, h: 120 }, false, palette.red);
      });
    }
    return calls;
  };
  expect(capturePanel(true)).toEqual(capturePanel(false));
});
