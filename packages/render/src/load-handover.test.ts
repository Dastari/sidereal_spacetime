import { readFileSync } from "node:fs";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { createVoxelCrewVisual } from "./crew/voxel-crew";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { holdOf } from "./crew/crew-load";
import { loadHandover } from "./load-handover";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../assets/runtime/" + url.slice(8), import.meta.url),
    ),
  );

it("draws a load once: on the deck until the arms have it, and in the arms until it stands", () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  const engine = new NullEngine(),
    handover = loadHandover(new Scene(engine)),
    crate = { kind: "crate" as const, look: "cargo-crate-half" },
    at = Matrix.Translation(1, 0, 0),
    body = new Vector3(0, 0, 0);
  // Nobody lifts it: it was sold.
  const sold = handover.leave({ ...crate, at });
  vi.advanceTimersByTime(200);
  expect(sold()).toBe(false);

  const stays = handover.leave({ ...crate, at });
  expect(handover.take("crate", "cargo-crate-flat", body)).toBeUndefined();
  expect(
    handover.take("crate", crate.look, new Vector3(9, 0, 0)),
  ).toBeUndefined();
  const taken = handover.take("crate", crate.look, body)!;
  // The model in the arms loads for a moment.
  vi.advanceTimersByTime(400);
  expect(stays()).toBe(true);
  taken.drawn();
  expect(stays()).toBe(false);

  const bearer = handover.bear("crate", crate.look, () => body),
    lands = handover.arrive({ ...crate, at }, () => false)!;
  expect(bearer.target).toBe(at);
  // The arms ask whether the deck can draw it before they let go.
  expect(bearer.ready!()).toBe(false);
  expect(lands()).toBe(true);
  bearer.release();
  expect(lands()).toBe(false);
  expect(handover.arrive({ ...crate, at })).toBeUndefined();
  engine.dispose();
});

it("holds a long thing along the way it goes, a flat one on the forearms and a tall one low", () => {
  expect(holdOf([0.3, 1.6, 0.3], 2)).toMatchObject({
    how: "shoulder",
    along: true,
  });
  expect(holdOf([1, 0.5, 0.5], 2).how).toBe("under");
  const tall = holdOf([1, 1, 1], 2);
  expect(tall.how).toBe("clasp");
  expect(tall.at[1]).toBeLessThan(0.5);
  expect(holdOf([0.5, 0.5, 0.5], 1).at[0]).toBeLessThan(0);
});

it("keeps a crate in the picture while it goes from the arms to the deck", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response(bytes(url))),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine);
  engine.getDeltaTime = () => 16;
  scene.useRightHandedSystem = true;
  scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
  const crew = await createVoxelCrewVisual(
      scene,
      new TransformNode("ship", scene),
      bytes(crewStudyUrl(CREW_STUDY.body.file)),
      {
        faceAtlas: false,
        studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
      },
    ),
    crate = { kind: "crate" as const, look: "cargo-crate-half" },
    load = { ...crate, key: "a", arms: 2 as const, pace: 1 },
    arms = () => !!scene.getTransformNodeByName("crew-load")?.isEnabled();
  const step = (more: object) => {
    crew.update({ moving: false, seated: false, ...more });
    scene.render();
  };
  await vi.waitFor(() => {
    step({ load });
    expect(arms()).toBe(true);
  });
  const lands = loadHandover(scene).arrive({
    ...crate,
    at: Matrix.Translation(0, 0, -0.9),
  })!;
  // The deck looks first and draws it if it is its own by then; after that the arms move.
  for (let i = 0; i < 120; i++) {
    const deck = !lands();
    step({});
    expect(deck || arms()).toBe(true);
  }
  expect(arms()).toBe(false);
  scene.dispose();
  engine.dispose();
});
