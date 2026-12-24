import { expect, test, vi } from "vitest";
import { createKitGallery } from "./kit/gallery";
import { kitFixture } from "./kit/test-fixture";
import {
  paintTractorBeamContent,
  type TractorBeamActions,
  type TractorBeamState,
} from "./tractor-beam-window";

test("tractor beam window disables refused targets and fires engage, snap, and release actions", () => {
  const { ui } = kitFixture(960, 720);
  ui.width = 960;
  ui.height = 720;
  const actions: TractorBeamActions = {
    engage: vi.fn(),
    pullCloser: vi.fn(),
    nudge: vi.fn(),
    rotate: vi.fn(),
    snapToGrid: vi.fn(),
    release: vi.fn(),
    close: vi.fn(),
  };

  const idle: TractorBeamState = {
    connected: true,
    pending: false,
    mode: "aboard",
    maxRangeM: 12,
    maxMassKg: 1500,
    error: "",
    notice: "",
    targets: [
      {
        kind: "cargo_crate",
        id: "crate-ok",
        name: "Deck Crate",
        distanceM: 4.5,
        massKg: 200,
      },
      {
        kind: "cargo_crate",
        id: "crate-far",
        name: "Far Crate",
        distanceM: 15,
        massKg: 200,
        refusal: "Out of range (15.0 / 12.0 m)",
      },
    ],
  };

  ui.hits = [];
  paintTractorBeamContent(ui, { x: 16, y: 16, w: 500 }, idle, actions);
  const okRow = ui.hits.find(
    (h) => h.id === "tractor-target-cargo_crate-crate-ok",
  );
  const farRow = ui.hits.find(
    (h) => h.id === "tractor-target-cargo_crate-crate-far",
  );
  expect(okRow?.disabled).toBeFalsy();
  expect(farRow?.disabled).toBe(true);
  okRow?.action?.();
  expect(actions.engage).toHaveBeenCalledWith("cargo_crate", "crate-ok");

  const heldState: TractorBeamState = {
    ...idle,
    held: {
      kind: "cargo_crate",
      id: "crate-ok",
      name: "Deck Crate",
      distanceM: 3.5,
      holdX: 3.5,
      holdY: 1,
      holdZ: 0,
      quarterTurns: 1,
      canSnapToGrid: true,
      snapGridX: 3.5,
      snapGridY: 1,
      landingValid: false,
      landingRefusal: "Reserved for the station unloading beam",
    },
  };
  ui.hits = [];
  paintTractorBeamContent(ui, { x: 16, y: 16, w: 500 }, heldState, actions);
  expect(ui.hits.find((h) => h.id === "tractor-snap-grid")?.disabled).toBe(
    true,
  );
  const releaseBtn = ui.hits.find((h) => h.id === "tractor-release");
  expect(releaseBtn?.disabled).toBeFalsy();
  releaseBtn?.action?.();
  expect(actions.release).toHaveBeenCalledTimes(1);
});

test("tractor beam gallery pages render and toggle hold state interactively", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
  const gallery = createKitGallery(ui, () => {}, { initial: "tractor/choose" });
  expect(gallery.paths).toContain("tractor/choose");
  expect(gallery.paths).toContain("tractor/hold");

  ui.hits = [];
  gallery.draw();
  const pick = ui.hits.find(
    (h) => h.id === "tractor-target-cargo_crate-crate-1",
  );
  expect(pick).toBeDefined();
  pick?.action?.();

  ui.hits = [];
  gallery.draw();
  expect(ui.hits.find((h) => h.id === "tractor-release")).toBeDefined();
});
