import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { every } from "@sidereal/content/test-every";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import { createVoxelCrewVisual } from "./voxel-crew";
import { createVoxelHeldItem } from "./voxel-held-item";
import { createCrewLocomotion, createDeckMotion } from "./crew-locomotion";
const bytes = (file: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/" +
          crewStudyUrl(file).split("/assets/crew/")[1],
        import.meta.url,
      ),
    ),
  );

it("eases between accepted deck speeds without a tick-boundary hitch", () =>
  every([30, 60, 120, 144], (fps) => {
    const sample = createCrewLocomotion();
    const dt = 1 / fps;
    const advance = createDeckMotion();
    const shown = { localX: 0, localY: 0 };
    const target = { localX: 0, localY: 0, sprinting: false };
    function tick(i: number, sprint = false, stopped = false) {
      if (
        !stopped &&
        Math.floor((i * 20) / fps) > Math.floor(((i - 1) * 20) / fps)
      )
        target.localX += (sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS) / 20;
      target.sprinting = sprint;
      const before = shown.localX;
      advance(shown, target, dt, true);
      const delta = shown.localX - before;
      if (!stopped && i > fps * 0.15 && (i < fps || i > fps * 1.15))
        expect(delta / dt).toBeCloseTo(
          sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS,
          5,
        );
      return sample(delta / dt, dt, sprint);
    }
    const launch = tick(0);
    expect(launch.speed).toBeGreaterThan(0);
    expect(launch.speed).toBeLessThan(1);
    for (let i = 1; i < fps; i++) {
      const gait = tick(i);
      expect(gait.moving).toBe(true);
      if (i > fps * 0.3) expect(gait.speed).toBeCloseTo(1, 1);
    }
    expect(tick(fps, true).speed).toBeLessThan(0.95);
    for (let i = fps + 1; i < fps * 2; i++)
      expect(tick(i, true).moving).toBe(true);
    expect(tick(fps * 2, true).speed).toBeCloseTo(1, 1);
    for (let i = 0; i < Math.ceil(fps * 0.23); i++) tick(i, false, true);
    expect(tick(0, false, true).moving).toBe(false);
    expect(sample(20, dt, true, true)).toEqual({ moving: false, speed: 0 });
  }));

it("keeps actor and follow-camera progress uniform during uneven delivery", () =>
  every(
    [
      ["jitter", false],
      ["coalesced", false],
      ["jitter", true],
      ["coalesced", true],
    ] as const,
    (mode, sprinting) => {
      const speed = sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
      const advance = createDeckMotion();
      const shown = { localX: 0, localY: 0 };
      const target = { localX: 0, localY: 0, sprinting };
      for (let frame = 0; frame < 120; frame++) {
        // Alternate 67 and 33 ms between updates, or receive two steps together.
        if (frame % 12 === 0)
          target.localX += speed * (mode === "jitter" ? 0.05 : 0.1);
        if (mode === "jitter" && frame % 12 === 8)
          target.localX += speed * 0.05;
        const before = shown.localX;
        advance(shown, target, 1 / 120, true);
        expect(shown.localX).toBeLessThanOrEqual(target.localX);
        if (frame >= 16)
          expect((shown.localX - before) * 120).toBeCloseTo(speed, 5);
      }
      advance(shown, target, 0.1, true);
      expect(shown).toEqual({ localX: target.localX, localY: target.localY });
    },
  ));

it("follows accepted corners and clears the queued turn on seat, deck or actor changes", () => {
  const advance = createDeckMotion();
  const shown = { localX: 0, localY: 0 };
  const right = { localX: 0.16, localY: 0 };
  const up = { localX: 0.16, localY: 0.16 };
  advance(shown, right, 0.05, true);
  advance(shown, up, 0.02, true);
  expect(shown).toEqual(right);
  advance(shown, up, 0.025, true);
  expect(shown.localY).toBeCloseTo(0.08);
  advance(shown, right, 0.01, false);
  expect(shown.localY).toBeCloseTo(0.08 * Math.exp(-0.18), 6);
  advance(shown, { ...right, constructionDeckId: "next" }, 0.01, true);
  expect(shown).toEqual(right);
  advance(
    shown,
    { ...up, constructionDeckId: "next", selfCharacterId: "other" },
    0.01,
    true,
  );
  expect(shown).toEqual(up);
  advance(
    shown,
    { ...up, constructionDeckId: "next", selfCharacterId: "other", localX: 3 },
    0.01,
    true,
  );
  expect(shown.localX).toBe(3);
});

it("keeps stowed props clear, blends compact and long poses, and preserves contact while travelling", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useConstantAnimationDeltaTime = true;
  scene.useRightHandedSystem = true;
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -4), scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    bytes(CREW_STUDY.body.file),
    { faceAtlas: false, studyAnimation: bytes(CREW_STUDY.animation.file) },
  );
  const held = createVoxelHeldItem(scene, crew, {
    loadVisual: (s, parent, id, options) =>
      createVoxelItemVisual(s, parent, id, {
        ...options,
        source: bytes(CREW_STUDY.items["item." + id].files.lod0.file),
      }),
  });
  const frames = (n: number) => {
    for (let i = 0; i < n; i++) scene.render();
  };

  const position = (name: string) =>
    crew.joints.get(name)!.computeWorldMatrix(true).getTranslation();
  try {
    crew.play("wave");
    frames(12);
    const before = scene.animationGroups
      .find((g) => g.name === "wave" && g.isPlaying)!
      .getCurrentFrame();
    crew.update({ moving: true, seated: false });
    expect(crew.activeClips).toEqual(["walk:lower", "wave:upper"]);
    expect(
      scene.animationGroups
        .find((g) => g.name === "wave:upper" && g.isPlaying)!
        .getCurrentFrame(),
    ).toBeCloseTo(before, 3);
    frames(120);
    expect(crew.activeClips).toEqual(["walk"]);
    for (const id of ["rifle", "pistol", "smg", "shotgun"]) {
      const idle = { moving: false, seated: false };
      crew.update(idle);
      held.set(id);
      await vi.waitFor(() => expect(held.itemId).toBe(id));
      held.setStowed(true);
      expect(held.phase).toBe("stowed");
      expect(crew.activeClips).toEqual(["idle"]);
      frames(24);
      const tip = held.visual!.getMuzzleWorld()!;
      expect(tip.direction.y).toBeLessThan(-0.7);
      if (CREW_STUDY.items["item." + id].holster === "back")
        expect(tip.position.z).toBeGreaterThan(0.15);
      held.setStowed(false);
      expect(held.phase).toBe("held");
      expect(held.visual!.root.parent).toBe(crew.joints.get("prop.R"));
      frames(20);
      const carry = position("prop.R");
      const heights = [];
      for (const holdPose of ["hip", "aim", "scoped"] as const) {
        const start = position("prop.R");
        crew.update({ ...idle, combat: true, holdPose });
        frames(1);
        const first = position("prop.R");
        frames(32);
        const last = position("prop.R");
        expect(Vector3.Distance(first, start)).toBeLessThan(
          Vector3.Distance(last, start),
        );
        heights.push(last.y);
        if (id === "rifle")
          expect(crew.raisedSight).toBe(holdPose === "scoped");
        expect(last.z, id + " " + holdPose).toBeLessThan(-0.15);
      }
      expect(heights[1] - heights[0]).toBeGreaterThan(0.1);
      expect(heights[2] - heights[1]).toBeGreaterThan(0.025);
      expect(Vector3.Distance(position("prop.R"), carry)).toBeGreaterThan(0.02);
      const aimPoint = new Vector3(0, 1.08, -6);
      for (const holdPose of ["scoped", "hip", "aim"] as const) {
        crew.update({
          moving: true,
          seated: false,
          combat: true,
          holdPose,
          aimPoint,
          travelYaw: Math.PI / 2,
        });
        let err = 0,
          contact = 0;
        for (let i = 0; i < 24; i++) {
          frames(1);
          if (crew.supportActive) {
            err = Math.max(err, crew.supportError);
            contact++;
          }
        }
        const tip = held.muzzle()!;
        expect(
          Vector3.Dot(
            tip.direction,
            aimPoint.subtract(tip.position).normalize(),
          ),
          id + " " + holdPose,
        ).toBeGreaterThan(0.998);
        expect(contact).toBe(24);
        expect(err, id + " " + holdPose).toBeLessThan(0.002);
        expect(crew.activeClips).toContain("strafe_left:lower");
      }
      crew.update({
        moving: true,
        seated: false,
        combat: true,
        sprinting: true,
      });
      frames(22);
      expect(crew.activeClips).toContain("run:lower");
      expect(crew.activeClips).toContain(id + ".aim:upper");
      expect(crew.supportActive).toBe(true);
      if (id === "pistol") {
        for (const secondaryHandOccupied of [true, false]) {
          crew.update({ ...idle, combat: true, secondaryHandOccupied });
          frames(24);
          expect(crew.activeClips).toEqual([
            secondaryHandOccupied ? "pistol1h.aim" : "pistol.aim",
          ]);
          expect(crew.supportActive).toBe(!secondaryHandOccupied);
          const gap = Vector3.Distance(position("hand.R"), position("hand.L"));
          if (secondaryHandOccupied) {
            expect(gap).toBeGreaterThan(0.4);
            held.reload();
            expect(crew.activeClips).toEqual(["pistol1h.reload"]);
            held.setStowed(true);
            expect(crew.activeClips).toEqual(["idle"]);
            held.setStowed(false);
          } else expect(gap).toBeLessThan(0.2);
        }
      }
      const eva = {
        phase: "free",
        forward: 0,
        strafe: 0,
        turn: 0,
        walking: false,
        cycling: false,
      } as const;
      const flight = { ...idle, eva, combat: true, shotSequence: 1 };
      crew.update(flight);
      frames(38);
      // Check the actual skinned rig. A deck upper clip on the prone pelvis
      // alone leaves the prop under the body even though the clip names match.
      // The legs lie behind, and the chest is raised to the weapon.
      expect(position("foot.R").z).toBeGreaterThan(position("pelvis").z + 0.4);
      expect(position("head").z).toBeLessThan(position("pelvis").z - 0.2);
      expect(position("prop.R").z).toBeLessThan(position("head").z - 0.04);
      expect(position("prop.R").y).toBeGreaterThan(position("pelvis").y);
      expect(position("prop.R").y).toBeLessThan(position("head").y);
      if (crew.supportActive) expect(crew.supportError).toBeLessThan(0.004);
      expect(crew.activeClips).toContain("ZeroG_Prone:lower");
      expect(crew.activeClips).toContain(id + ".aim:upper");
      crew.update({ ...flight, shotSequence: 2 });
      expect(crew.activeClips).toContain(id + ".shoot:upper");
      frames(55);
      expect(crew.activeClips).toContain(id + ".aim:upper");
      crew.update({
        ...flight,
        shotSequence: 2,
        eva: { ...eva, cycling: true },
      });
      expect(crew.activeClips).toEqual(["Maglock_Idle"]);
    }
  } finally {
    held.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 20000);

it("keeps walking through repeated late or batched positions and stops on the accepted point", () =>
  every([30, 59, 120, 144], (fps) => {
    for (const batched of [false, true]) {
      const advance = createDeckMotion();
      const shown = { localX: 0, localY: 0 },
        target = { ...shown };
      const jitter = [0, 12, 2, 22, 4, 6, 28, 1];
      let tick = 0,
        min = Infinity,
        max = 0;
      for (let frame = 0; frame < 12 * fps; frame++) {
        const now = (frame * 1000) / fps;
        // Either a slightly late scheduler plus delivery jitter, or one
        // pair of updates delivered together every 1.5 s.
        while (
          now >=
          (batched ? tick * 50 : tick * 51.6 + jitter[tick % jitter.length])
        ) {
          if (!batched || tick % 30 !== 10)
            target.localX = (tick * WALK_SPEED_MPS) / 20;
          tick++;
        }
        const before = shown.localX;
        advance(shown, target, 1 / fps, true);
        if (shown.localX > target.localX) throw Error("walked past the server");
        if (frame >= 2 * fps) {
          const speed = ((shown.localX - before) * fps) / WALK_SPEED_MPS;
          min = Math.min(min, speed);
          max = Math.max(max, speed);
        }
      }
      expect(min).toBeGreaterThan(0.92);
      expect(max).toBeLessThan(1.08);
      advance(shown, target, 0.1, true);
      advance(shown, target, 0.05, true);
      expect(shown).toEqual(target);
    }
  }));

it("plays a three-step packet at walking speed after a recurring gap", () =>
  every([59, 120], (fps) => {
    const advance = createDeckMotion();
    const shown = { localX: 0, localY: 0 },
      target = { ...shown };
    let tick = 0,
      min = Infinity,
      max = 0;
    for (let frame = 0; frame < 12 * fps; frame++) {
      const now = frame / fps;
      // Once every two seconds, the transport only delivers the last of three updates.
      while (tick <= now * 20) {
        if (tick % 40 < 18 || tick % 40 > 19)
          target.localX = (tick * WALK_SPEED_MPS) / 20;
        tick++;
      }
      const before = shown.localX;
      advance(shown, target, 1 / fps, true);
      expect(shown.localX).toBeLessThanOrEqual(target.localX);
      if (now >= 4) {
        const speed = ((shown.localX - before) * fps) / WALK_SPEED_MPS;
        min = Math.min(min, speed);
        max = Math.max(max, speed);
      }
    }
    expect(min).toBeGreaterThanOrEqual(0.92 - 1e-6);
    expect(max).toBeLessThanOrEqual(1.08 + 1e-6);
    for (let i = 0; i < Math.ceil(fps * 0.25); i++)
      advance(shown, target, 1 / fps, true);
    expect(shown).toEqual(target);
  }));

it("plays one accepted step at 10 Hz without pausing between steps and returns to 20 Hz", () =>
  every([30, 59, 120, 144], (fps) => {
    const advance = createDeckMotion();
    const shown = { localX: 0, localY: 0 };
    let accepted = 0;
    for (let frame = 0; frame < 10 * fps; frame++) {
      const t = frame / fps;
      // First two seconds run normally, then the scheduler falls behind
      // for four seconds. Each wake integrates only one 50 ms step.
      const steps = Math.floor(
        t < 2 ? 20 * t : t < 6 ? 40 + (t - 2) * 10 : 80 + (t - 6) * 20,
      );
      accepted = (steps * WALK_SPEED_MPS) / 20;
      const before = shown.localX;
      advance(shown, { localX: accepted, localY: 0 }, 1 / fps, true);
      expect(shown.localX).toBeLessThanOrEqual(accepted);
      const ratio = ((shown.localX - before) * fps) / WALK_SPEED_MPS;
      if (t >= 2.5 && t < 6) {
        expect(ratio).toBeGreaterThan(0.43);
        expect(ratio).toBeLessThan(0.57);
      } else if (t >= 6.5) {
        expect(ratio).toBeGreaterThan(0.91);
        expect(ratio).toBeLessThan(1.09);
      }
    }
    advance(shown, { localX: accepted, localY: 0 }, 0.1, true);
    expect(shown.localX).toBe(accepted);
  }));

it("smooths uneven 50–150 ms single-step deliveries and clears the slow cadence on restart", () =>
  every([30, 59, 120, 144], (fps) => {
    const advance = createDeckMotion();
    const shown = { localX: 0, localY: 0 },
      target = { ...shown };
    const gaps = [
      50, 100, 100, 50, 150, 100, 100, 100, 100, 100, 100, 50, 100, 100,
    ];
    const jitter = [0, 12, 2, 22, 4, 6, 28, 1];
    let step = 0,
      at = gaps[0],
      min = Infinity,
      max = 0;
    for (let frame = 0; frame < 14 * fps; frame++) {
      const now = (frame * 1000) / fps;
      while (now >= at + jitter[(step + 1) % jitter.length]) {
        step++;
        target.localX = (step * WALK_SPEED_MPS) / 20;
        at += gaps[step % gaps.length];
      }
      const before = shown.localX;
      advance(shown, target, 1 / fps, true);
      if (shown.localX > target.localX)
        throw Error("displayed an unaccepted step");
      if (frame >= 4 * fps) {
        const ratio = ((shown.localX - before) * fps) / WALK_SPEED_MPS;
        min = Math.min(min, ratio);
        max = Math.max(max, ratio);
      }
    }
    expect(min).toBeGreaterThan(0.42);
    expect(max).toBeLessThan(0.66);
    for (let i = 0; i < fps / 2; i++) advance(shown, target, 1 / fps, true);
    expect(shown).toEqual(target);
    target.localY = WALK_SPEED_MPS / 20;
    advance(shown, target, 0.01, true);
    expect(shown.localY).toBeGreaterThan(0);
    advance(shown, target, 0.06, true);
    expect(shown).toEqual(target);
  }));
