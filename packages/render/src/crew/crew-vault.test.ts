import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS } from "@sidereal/sim";
import { COVER_HEIGHT_M } from "@sidereal/sim/cover";
import {
  VAULT_LANDING_M,
  vaultPlace,
  vaultSeconds,
  type Vault,
} from "@sidereal/sim/vault";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { createVaultRun } from "./vault-run";
import { createVoxelCrewVisual } from "./voxel-crew";
import { drawNothing } from "./crew-test-support";

const DT = 1 / 60;
const vaultOf = (
  quick: boolean,
  nearM: number,
  deep: number,
  heightM: number,
): Vault => ({
  fromX: 0,
  fromY: 0,
  toX: 0,
  toY: nearM + deep + VAULT_LANDING_M[quick ? "leap" : "climb"],
  nearM,
  farM: nearM + deep,
  heightM,
  highNearM: nearM,
  highFarM: nearM + deep,
  quick,
});
/** A couch: 1 m deep, a seat with a back 0.35 m thick, from the front or from behind. */
const couch = (quick: boolean, nearM: number, behind: boolean): Vault => ({
  ...vaultOf(quick, nearM, 1, 0.8),
  highNearM: nearM + (behind ? 0 : 0.65),
  highFarM: nearM + (behind ? 0.35 : 1),
});

/** A running belt: the hand goes on its near rail, and goods may lie on it. */
const belt = (quick: boolean, nearM: number): Vault => ({
  ...vaultOf(quick, nearM, 1, 0.65),
  highFarM: nearM + 0.1,
});
/** Top of the largest goods on such a belt (`LOAD_CLEAR_M` leaves room for them). */
const GOODS_TOP_M = 0.9;

describe("a body going over an obstacle", () => {
  let engine: NullEngine, scene: Scene;
  const bytes = (url: string) =>
    new Uint8Array(
      readFileSync(
        new URL(
          "../../../../assets/runtime/" + url.slice("/assets/".length),
          import.meta.url,
        ),
      ),
    );
  beforeAll(() => {
    engine = new NullEngine();
    engine.getDeltaTime = () => DT * 1000;
    scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    scene.useConstantAnimationDeltaTime = true;
    scene.activeCamera = new FreeCamera("c", new Vector3(0, 1, -4), scene);
    drawNothing(scene);
  });
  afterAll(() => {
    scene.dispose();
    engine.dispose();
  });

  it("climbs and jumps everything without passing through it", () =>
    every(
      [
        ["climbs over cover", vaultOf(false, 0.45, 1, COVER_HEIGHT_M)],
        ["climbs over thin cover", vaultOf(false, 0.4, 0.7, COVER_HEIGHT_M)],
        ["climbs over a low crate", vaultOf(false, 0.35, 0.5, 0.5)],
        ["leaps over cover", vaultOf(true, 0.9, 0.7, COVER_HEIGHT_M)],
        ["swings over a low wall", vaultOf(false, 0.4, 0.2, COVER_HEIGHT_M)],
        ["swings over a couch from the front", couch(false, 0.45, false)],
        ["swings over a couch from behind", couch(false, 0.4, true)],
        ["steps over a pair of couches", vaultOf(false, 0.4, 1.98, 0.82)],
        [
          "steps over their backs",
          {
            ...vaultOf(false, 0.4, 1.98, 0.8),
            highNearM: 1.04,
            highFarM: 1.74,
          },
        ],
        ["leaps over a pair of couches", vaultOf(true, 1, 1.98, 0.82)],
        ["leaps over a couch", couch(true, 1, false)],
        ["swings over a belt", belt(false, 0.4)],
        ["leaps over a belt", belt(true, 0.9)],
        ["steps over a bench", vaultOf(false, 0.4, 0.8, 0.3)],
        ["leaps over a deep bench", vaultOf(true, 1.1, 1.2, 1)],
      ],
      async (_name, over) => {
        const crew = await createVoxelCrewVisual(
          scene,
          new TransformNode("deck", scene),
          bytes(crewStudyUrl(CREW_STUDY.body.file)),
          {
            faceAtlas: false,
            studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
            gaitAnimation: bytes(crewGaitUrl(CREW_GAITS.file)),
          },
        );
        const running = over.quick
          ? { moving: true, sprinting: true, speed: 1, mps: SPRINT_SPEED_MPS }
          : { moving: false };
        let y = 0;
        const step = (motion: object) => {
          crew.root.position.z = -y;
          crew.update({ reducedMotion: false, ...motion } as never);
          scene.render();
        };
        for (let i = 0; i < 40; i++) {
          if (over.quick) y += SPRINT_SPEED_MPS * DT;
          step(running);
        }
        const headM = () =>
          crew.joints.get("head")!.computeWorldMatrix(true).getTranslation().y;
        const start = y,
          upright = headM(),
          whole = vaultSeconds(over);
        const parts = [
          "pelvis",
          "chest",
          "head",
          "hand.L",
          "hand.R",
          "foot.L",
          "foot.R",
          "shin.L",
          "shin.R",
        ];
        let last: Vector3[] | undefined,
          rates: Vector3[] | undefined,
          jump = 0,
          highest = 0,
          worst = "";
        for (let t = 0; t < whole; t += DT) {
          y = start + vaultPlace(over, t).y;
          step({ moving: false, vault: { over, seconds: t } });
          const now = parts.map((name) =>
            crew.joints
              .get(name)!
              .computeWorldMatrix(true)
              .getTranslation()
              .clone(),
          );
          now.forEach((p, i) => {
            const along = -p.z - start,
              inside = Math.min(
                along - over.highNearM,
                over.highFarM - along,
                over.heightM - p.y,
              );
            // The joint is in the middle of the limb; its surface may touch.
            expect(inside, `${parts[i]} at ${t.toFixed(2)} s`).toBeLessThan(
              0.03,
            );
            // The soles are 0.085 m under the ankles.
            if (
              over.highFarM - over.highNearM < 0.15 &&
              parts[i]!.startsWith("foot") &&
              Math.abs(along - (over.nearM + over.farM) / 2) < 0.2
            )
              expect(p.y - 0.085).toBeGreaterThan(GOODS_TOP_M);
          });
          highest = Math.max(highest, now[0]!.y);
          const rate =
            last && now.map((p, i) => p.subtract(last![i]!).scale(60));
          if (rate && rates)
            rate.forEach((r, i) => {
              const by = Vector3.Distance(r, rates![i]!);
              if (by > jump) worst = `${parts[i]} at ${t.toFixed(2)} s`;
              jump = Math.max(jump, by);
            });
          last = now;
          rates = rate;
        }
        expect(highest).toBeGreaterThan(over.heightM + 0.1);
        // Metres per second gained by a joint within one frame.
        expect(jump, worst).toBeLessThan(30);
        y = start + over.toY;
        for (let i = 0; i < 30; i++) {
          if (over.quick) y += SPRINT_SPEED_MPS * DT;
          step(running);
        }
        // On its feet again, or in its stride again.
        expect(Math.abs(headM() - upright)).toBeLessThan(0.08);
        crew.dispose();
      },
    ));
  it("goes into a climb and out of it without a jerk", () =>
    every(
      [
        ["standing before cover", vaultOf(false, 0.45, 1, COVER_HEIGHT_M), 0],
        ["walking up to cover", vaultOf(false, 0.45, 1, COVER_HEIGHT_M), 1.7],
        ["a low wall", vaultOf(false, 0.4, 0.2, COVER_HEIGHT_M), 1.7],
        ["a pair of couches", vaultOf(false, 0.4, 1.98, 0.82), 1.7],
      ] as [string, Vault, number][],
      async (_name, over, mps) => {
        const crew = await createVoxelCrewVisual(
          scene,
          new TransformNode("deck", scene),
          bytes(crewStudyUrl(CREW_STUDY.body.file)),
          {
            faceAtlas: false,
            studyAnimation: bytes(crewStudyUrl(CREW_STUDY.animation.file)),
            gaitAnimation: bytes(crewGaitUrl(CREW_GAITS.file)),
          },
        );
        const whole = vaultSeconds(over),
          parts = ["pelvis", "chest", "head", "foot.L", "foot.R"];
        let y = 0,
          last: Vector3[] | undefined;
        /** How far a joint goes in one frame, seen from the body's own place. */
        const step = (when: string, motion: object, most = 0.08) => {
          crew.root.position.z = -y;
          crew.update({ reducedMotion: false, ...motion } as never);
          scene.render();
          const now = parts.map((name) =>
            crew.joints
              .get(name)!
              .computeWorldMatrix(true)
              .getTranslation()
              .add(new Vector3(0, 0, y)),
          );
          if (last)
            now.forEach((p, i) =>
              expect(
                Vector3.Distance(p, last![i]!),
                `${parts[i]} ${when}`,
              ).toBeLessThan(most),
            );
          last = now;
        };
        for (let i = 0; i < 60; i++) {
          y += mps * DT;
          step("before", mps ? { moving: true, speed: 1, mps } : {}, 9);
        }
        const start = y;
        for (let t = 0; t < whole; t += DT) {
          y = start + vaultPlace(over, t).y;
          const edge = t < 0.12 || t > whole - 0.07;
          step(
            `at ${t.toFixed(2)} s`,
            { vault: { over, seconds: t } },
            edge ? 0.08 : 9,
          );
        }
        y = start + over.toY;
        for (let i = 0; i < 40; i++) step(`${i} frames after`, {});
        crew.dispose();
      },
    ));
});

describe("a vault from the key press to the landing", () => {
  const over = vaultOf(false, 0.4, 0.7, COVER_HEIGHT_M),
    whole = vaultSeconds(over),
    at = { x: 0, y: 0 };
  /** Runs it and answers where the body was in each frame. */
  const play = (run: ReturnType<typeof createVaultRun>, seconds: number) => {
    const out: (number | undefined)[] = [];
    for (let t = 0; t < seconds; t += DT) out.push(run.frame(DT)?.place.y);
    return out;
  };
  it("starts before the server answers and never goes back", () => {
    const run = createVaultRun();
    run.accept(undefined, at);
    run.begin(over);
    const first = play(run, 0.2);
    // The answer comes with the body already on its landing place.
    run.accept({ at: 5n, over: { ...over, toY: over.toY + 0.05 } }, at);
    const way = [...first, ...play(run, whole)].filter((y) => y !== undefined);
    way.forEach((y, i) => {
      if (i) expect(y).toBeGreaterThanOrEqual(way[i - 1]!);
    });
    expect(way.at(-1)).toBeCloseTo(over.toY + 0.05, 1);
    expect(run.active).toBe(false);
  });
  it("waits on the other side for a late answer, but not for ever", () => {
    const run = createVaultRun();
    run.begin(over);
    play(run, whole + 0.3);
    expect(run.frame(DT)).toMatchObject({ shown: undefined });
    play(run, 0.6);
    expect(run.active).toBe(false);
  });
  it("gives the body back at once when the server refuses", () => {
    const run = createVaultRun();
    run.begin(over);
    play(run, 0.1);
    run.cancel();
    expect(run.frame(DT)).toBeUndefined();
  });
  it("shows everybody else's from where they are drawn, and none twice", () => {
    const run = createVaultRun();
    run.accept(undefined, at);
    run.accept({ at: 5n, over }, { x: 0, y: -0.2 });
    expect(play(run, DT)[0]).toBeLessThan(0);
    play(run, whole);
    run.accept({ at: 5n, over }, at);
    expect(run.active).toBe(false);
  });
  it("does not show one from before the body came into view", () => {
    const run = createVaultRun();
    run.accept({ at: 5n, over }, at);
    expect(run.active).toBe(false);
  });
});
