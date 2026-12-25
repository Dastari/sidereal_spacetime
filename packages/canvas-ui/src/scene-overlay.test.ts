import { afterEach, describe, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createSceneOverlay, SCENE_SKIP_HOLD_MS } from "./scene-overlay";

describe("createSceneOverlay", () => {
  let kit: ReturnType<typeof kitFixture> | undefined;
  afterEach(() => {
    kit?.ui.dispose();
    vi.unstubAllGlobals();
    kit = undefined;
  });

  test("skips on Escape key or desktop Skip button and hides internal title for players", () => {
    kit = kitFixture(1440, 900);
    const { ui } = kit;
    const words: string[] = [];
    ui.ctx.fillText = (text) => void words.push(text);
    const skip = vi.fn();
    const overlay = createSceneOverlay(() => ({
      fadeAlpha: 0.4,
      progress: 0.25,
      skip,
    }));

    expect(overlay.key("Escape")).toBe(true);
    expect(skip).toHaveBeenCalledTimes(1);

    ui.draw = () => overlay.draw(ui, 1000);
    ui.paint();
    const btn = ui.hits.find((h) => h.id === "scene-skip");
    expect(btn).toBeDefined();
    expect(words.filter(Boolean)).toEqual(["Skip (Esc)"]);
    btn!.action?.();
    expect(skip).toHaveBeenCalledTimes(2);
  });

  test("shows the scene title when passed in developer mode", () => {
    kit = kitFixture(1440, 900);
    const { ui } = kit;
    const words: string[] = [];
    ui.ctx.fillText = (text) => void words.push(text);
    const overlay = createSceneOverlay(() => ({
      title: "Atrium welcome",
      fadeAlpha: 0,
      progress: 0.25,
      skip: () => {},
    }));
    ui.draw = () => overlay.draw(ui, 1000);
    ui.paint();
    expect(words.some((w) => w.includes("ATRIUM WELCOME"))).toBe(true);
  });

  test("requires holding the touch skip button for SCENE_SKIP_HOLD_MS before skipping", () => {
    kit = kitFixture(412, 915);
    const { ui } = kit;
    ui.pointerType = "touch";
    const skip = vi.fn();
    const overlay = createSceneOverlay(() => ({
      title: "Atrium welcome",
      fadeAlpha: 0,
      progress: 0.5,
      skip,
    }));

    ui.draw = () => overlay.draw(ui, 1000);
    ui.paint();
    expect(ui.hits.some((h) => h.id === "scene-skip-hold")).toBe(true);

    overlay.setHolding(true, 1000);
    overlay.draw(ui, 1000 + SCENE_SKIP_HOLD_MS - 100);
    expect(skip).not.toHaveBeenCalled();

    overlay.draw(ui, 1000 + SCENE_SKIP_HOLD_MS + 10);
    expect(skip).toHaveBeenCalledTimes(1);
  });
});
