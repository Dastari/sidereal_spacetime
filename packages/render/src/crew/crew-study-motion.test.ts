import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { BATON } from "@sidereal/content/weapon-feel";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import {
  VOXEL_CREW_ANKLE_HEIGHT_M,
  type VoxelCrewAction,
} from "@sidereal/content/crew-voxel-bundle";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import { createVoxelCrewVisual } from "./voxel-crew";
import { createVoxelHeldItem } from "./voxel-held-item";
import { studyStridePhase, studyTravelClip } from "./voxel-crew-clips";
import { studyCrewPalette } from "./crew-study-materials";
import { createRemoteCrewMotion } from "./remote-crew-motion";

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

const move = { moving: true, seated: false, combat: true };
const eva = {
  phase: "free",
  walking: false,
  cycling: false,
  turn: 0,
  forward: 0,
  strafe: 0,
} as const;

describe("study rig movement", () => {
  it("keeps authored plate, cloth and lamp contrasts unless an explicit player color overrides them", () => {
    const plate = CREW_STUDY.parts["armor.chest.t3"].palette;
    const gloves = CREW_STUDY.parts["gloves.heavy"].palette;
    const look = { outfit: "marine" as const, hair: "#901020" };
    expect(studyCrewPalette(look, plate)).toMatchObject({
      ...plate,
      hair: look.hair,
    });
    expect(studyCrewPalette(look, gloves)).toMatchObject(gloves);
    expect(
      studyCrewPalette({ ...look, suit: "#334455", light: "#22ffff" }, plate),
    ).toMatchObject({
      suit_primary: "#334455",
      emit: "#22ffff",
      emit_b: "#22ffff",
      dark: plate.dark,
    });
  });

  it("uses admitted travel relative to facing, with hysteresis around diagonals", () => {
    const motion = createRemoteCrewMotion(0);
    motion.push(0, 0, 0, 0);
    motion.push(50, 0.1, 0, 0);
    const { travelYaw } = motion.sample(25, {
      seated: false,
      dead: false,
      aimActive: true,
      aimAngle: 0,
      seatFacing: 0,
    });
    expect(studyTravelClip("walk", { ...move, travelYaw })).toBe("strafe_left");
    expect(studyTravelClip("run", { ...move, travelYaw: -Math.PI / 2 })).toBe(
      "run_strafe_right",
    );
    expect(
      studyTravelClip("crouch_walk", { ...move, travelYaw: Math.PI }),
    ).toBe("crouch_walk_back");
    const diagonal = { ...move, travelYaw: Math.PI / 4 };
    expect(studyTravelClip("walk", diagonal, "walk")).toBe("walk");
    expect(studyTravelClip("walk", diagonal, "strafe_left")).toBe(
      "strafe_left",
    );
    expect(
      studyTravelClip("death", {
        ...move,
        dead: true,
        eva: { ...eva, strafe: 1 },
      }),
    ).toBe("death");
    expect(studyTravelClip("sit_idle", { ...move, travelYaw })).toBe(
      "sit_idle",
    );
  });

  it("aligns right-foot contact to the source animation events across gait and direction changes", () => {
    const { clips } = JSON.parse(
      new TextDecoder().decode(bytes("anim/clips.json")),
    );
    let checked = 0;
    for (const clip of clips) {
      const phase = studyStridePhase(
        "walk",
        clip.name as VoxelCrewAction,
        2 / 14,
      );
      if (phase === undefined) continue;
      const contact = clip.events.find((e: { side: string }) => e.side === "R");
      expect(phase * clip.frames, clip.name).toBeCloseTo(contact.frame);
      checked++;
    }
    expect(checked).toBe(12);
  });

  it("brakes onto the deck during the final stride blend and carries contact through an upper-body gesture", async () => {
    const engine = new NullEngine();
    engine.getDeltaTime = () => 16;
    const scene = new Scene(engine);
    scene.useConstantAnimationDeltaTime = true;
    scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -4), scene);
    const ship = new TransformNode("ship", scene);
    const crew = await createVoxelCrewVisual(
      scene,
      ship,
      bytes(CREW_STUDY.body.file),
      {
        faceAtlas: false,
        studyAnimation: bytes(CREW_STUDY.animation.file),
      },
    );
    const rest = { moving: false, seated: false };
    const run = { moving: true, sprinting: true, seated: false };
    const frame = (running: boolean) => {
      if (running) crew.root.position.z -= SPRINT_SPEED_MPS * 0.016;
      ship.rotation.y += 0.004;
      ship.position.x += 0.045;
      scene.render();
      const inv = ship.computeWorldMatrix(true).clone().invert();
      return ["foot.L", "foot.R"].map((id) =>
        Vector3.TransformCoordinates(
          crew.joints.get(id)!.computeWorldMatrix(true).getTranslation(),
          inv,
        ),
      );
    };
    try {
      crew.update({ ...rest, reducedMotion: true });
      frame(false);
      crew.update(run);
      // Sample the same airborne stop and left-foot gesture phases at any run speed.
      const clip = CREW_STUDY.clips.run;
      const cycle =
        ((clip.frames / clip.fps) * clip.nominalSpeed! * crew.modelScale) /
        (SPRINT_SPEED_MPS * 0.016);
      const stopFrame = Math.round(cycle * 0.85);
      for (let i = 0; i < stopFrame; i++) frame(true);
      crew.update(rest);
      const landing = Array.from({ length: 75 }, () => frame(false));
      const ground = VOXEL_CREW_ANKLE_HEIGHT_M * crew.modelScale;
      const planted = landing[11][1];
      expect(planted.y).toBeCloseTo(ground, 3);
      for (const [, right] of landing.slice(11, 18)) {
        expect(Vector3.Distance(right, planted)).toBeLessThan(0.001);
      }
      expect(crew.root.position.z).toBeCloseTo(
        -stopFrame * SPRINT_SPEED_MPS * 0.016,
        5,
      );
      expect(crew.footError).toBeLessThan(0.005);
      for (const feet of landing)
        for (const ankle of feet)
          expect(ankle.y).toBeGreaterThan(ground - 0.001);
      crew.update(run);
      for (let i = 0; i < Math.round(cycle / 2); i++) frame(true);
      const [before] = frame(true);
      crew.play("wave");
      const [during] = frame(true);
      expect(crew.activeClips).toContain("wave:upper");
      expect(before.y).toBeCloseTo(ground, 2);
      expect(Math.hypot(before.x - during.x, before.z - during.z)).toBeLessThan(
        0.001,
      );
    } finally {
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  async function loadArmedStudy() {
    const engine = new NullEngine();
    engine.getDeltaTime = () => 16;
    const scene = new Scene(engine);
    scene.useConstantAnimationDeltaTime = true;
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
          source: bytes(
            CREW_STUDY.items["item." + id.replaceAll("-", "_")].files.lod0.file,
          ),
        }),
    });
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) scene.render();
    };
    return { engine, scene, crew, held, frames };
  }

  it("brings a baton down when its contact is shown", async () => {
    const { engine, scene, crew, held, frames } = await loadArmedStudy();
    try {
      held.set("baton");
      await vi.waitFor(() => expect(held.phase).toBe("held"));
      const pose = { ...move, moving: false, holdPose: "scoped" } as const;
      crew.update({ ...pose, shotSequence: 1n });
      frames(60);
      crew.update({ ...pose, shotSequence: 2n });
      const heights = Array.from({ length: 40 }, () => {
        frames(1);
        return crew.joints.get("hand.R")!.getAbsolutePosition().y;
      });
      const frameAt = (s: number) => Math.round(s / 0.016);
      const raised = heights.indexOf(Math.max(...heights));
      expect(raised).toBeLessThan(frameAt(BATON.contactS));
      const contact = heights[frameAt(BATON.contactS)];
      expect(contact).toBeLessThan(heights[raised] - 0.1);
      expect(contact).toBeGreaterThan(Math.min(...heights));
    } finally {
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("keeps the scoped prop silhouettes clear of the moving study head", async () => {
    const { engine, scene, crew, held, frames } = await loadArmedStudy();
    try {
      // Compare the actual posed vertices in head space. The skinned head
      // is rigid on this joint, so its bounds need computing only once.
      const head = crew.joints.get("head")!;
      const point = Vector3.Zero(),
        lo = new Vector3(Infinity, Infinity, Infinity),
        hi = lo.scale(-1);
      function inspect(body: boolean) {
        const inv = head.computeWorldMatrix(true).clone().invert();
        const meshes = body
          ? crew.root
              .getChildMeshes()
              .filter(
                (m) => m.name.startsWith("GEO-crew-head-") && m.isEnabled(),
              )
          : held.visual!.root.getChildMeshes();
        let clearance = Infinity;
        for (const mesh of meshes) {
          const matrix = mesh.computeWorldMatrix(true).multiply(inv);
          const vertices = mesh.getPositionData(true);
          if (!vertices) continue;
          for (let i = 0; i < vertices.length; i += 3) {
            Vector3.TransformCoordinatesFromFloatsToRef(
              vertices[i],
              vertices[i + 1],
              vertices[i + 2],
              matrix,
              point,
            );
            if (body) {
              lo.minimizeInPlace(point);
              hi.maximizeInPlace(point);
            } else {
              clearance = Math.min(
                clearance,
                Math.max(
                  lo.x - point.x,
                  point.x - hi.x,
                  lo.y - point.y,
                  point.y - hi.y,
                  lo.z - point.z,
                  point.z - hi.z,
                ),
              );
            }
          }
        }
        return clearance;
      }
      frames(1);
      inspect(true);
      expect(hi.y - lo.y).toBeGreaterThan(0.4);
      for (const id of [
        "rifle",
        "shotgun",
        "pistol",
        "smg",
        "compact-carbine",
        "rail-rifle",
        "beam-rifle",
        "heavy-gun",
        "stun-gun",
      ]) {
        held.set(id);
        await vi.waitFor(() => expect(held.itemId).toBe(id), { interval: 5 });
        for (const sprinting of [false, true]) {
          crew.update({ ...move, moving: sprinting, sprinting });
          frames(30);
          const clearance = inspect(false);
          expect(Number.isFinite(clearance)).toBe(true);
          // The box around the bevelled head is up to 2 mm wider than its cheek.
          expect(clearance, id).toBeGreaterThan(-0.002);
          expect(crew.supportActive, id).toBe(true);
          expect(crew.supportError, id).toBeLessThan(0.002);
        }
      }
    } finally {
      held.dispose();
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  }, 30000);

  it("keeps a planted combat pose continuous as a close cursor sweeps past the turning body", async () => {
    const { engine, scene, crew, held, frames } = await loadArmedStudy();
    try {
      held.set("rifle");
      await vi.waitFor(() => expect(held.phase).toBe("held"));

      const target = new Vector3(0, 1.08, -2);
      const rest = {
        moving: false,
        seated: false,
        combat: true,
        aimPoint: target,
      };
      crew.update(rest);
      frames(32);
      const previous = held.muzzle()!.direction.clone();
      let worstStep = 0;
      let minHeight = Infinity,
        maxHeight = -Infinity;
      for (let i = 1; i <= 200; i++) {
        const angle = (Math.PI * i) / 100;
        crew.root.rotation.y = angle;
        // One complete turn with a changing angular lead and a tight pass
        // over the character as the cursor crosses the centre of the deck.
        const cursor = angle + 1.12 * Math.sin(angle);
        const radius = 1.25 + 0.75 * Math.cos(angle);
        target.set(
          -Math.sin(cursor) * radius,
          1.08,
          -Math.cos(cursor) * radius,
        );
        crew.update(rest);
        frames(1);
        const direction = held.muzzle()!.direction;
        worstStep = Math.max(worstStep, Vector3.Distance(previous, direction));
        previous.copyFrom(direction);
        const height = crew.joints
          .get("head")!
          .computeWorldMatrix(true)
          .getTranslation().y;
        minHeight = Math.min(minHeight, height);
        maxHeight = Math.max(maxHeight, height);
        expect(crew.activeClips).toEqual(["rifle.aim"]);
      }
      expect(maxHeight - minHeight).toBeLessThan(0.025);
      expect(worstStep).toBeLessThan(0.14);
    } finally {
      held.dispose();
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  }, 30000);

  it("resumes paused clips and consumes gestures arriving during a seat transition", async () => {
    const { engine, scene, crew, held, frames } = await loadArmedStudy();
    try {
      held.set("rifle");
      await vi.waitFor(() => expect(held.phase).toBe("held"));
      const rest = { moving: false, seated: false, combat: true };
      crew.update(rest);
      frames(3);
      // Releasing a static preview should resume the same pose, without
      // waiting for an unrelated movement to start a different clip.
      const track = scene.animationGroups.find(
        (g) => g.name === "rifle.aim" && g.isPlaying,
      )!;
      crew.update({ ...rest, reducedMotion: true });
      expect(track.isPlaying).toBe(false);
      crew.update(rest);
      expect(track.isPlaying).toBe(true);
      const action = { name: "wave", sequence: 1 } as const;
      crew.update({ ...rest, seated: true, action });
      expect(crew.activeClips).toEqual(["sit_idle"]);
      crew.update({ ...rest, action });
      expect(crew.activeClips).toEqual(["rifle.aim"]);
    } finally {
      held.dispose();
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  }, 30000);

  it("plays layered lateral travel and keeps the support hand on the moving item's authored socket only during contact windows", async () => {
    const { engine, scene, crew, held, frames } = await loadArmedStudy();
    try {
      held.set("rifle");
      await vi.waitFor(() => expect(held.phase).toBe("held"));
      crew.update({ ...move, travelYaw: Math.PI / 2 });
      frames(30);
      expect(crew.activeClips).toEqual([
        "rifle.aim:upper",
        "strafe_left:lower",
      ]);
      expect(crew.supportActive).toBe(true);
      // Measure the lower foot in the actual converted GLB's model frame.
      crew.setFootIk(false);
      let previous: Vector3[] | undefined;
      const stance: number[] = [];
      for (let i = 0; i < 48; i++) {
        scene.render();
        const feet = ["foot.L", "foot.R"].map((id) =>
          crew.joints.get(id)!.computeWorldMatrix(true).getTranslation(),
        );
        const idx = feet[0].y < feet[1].y ? 0 : 1;
        if (previous && Math.max(feet[idx].y, previous[idx].y) < 0.105)
          stance.push((feet[idx].x - previous[idx].x) / 0.016);
        previous = feet;
      }
      stance.sort((a, b) => a - b);
      expect(stance.length).toBeGreaterThan(8);
      expect(stance[Math.floor(stance.length / 2)]).toBeCloseTo(
        -WALK_SPEED_MPS,
        0,
      );
      crew.setFootIk(true);
      expect(crew.supportError).toBeLessThan(0.002);
      const left = crew.joints.get("prop.L")!;
      const right = crew.joints.get("prop.R")!;
      const relative = () =>
        left
          .computeWorldMatrix(true)
          .multiply(right.computeWorldMatrix(true).clone().invert())
          .getTranslation();
      const original = relative();
      const socket = held.visual!.supportTarget!;
      socket.position.x += 0.012;
      frames(2);
      expect(relative().x - original.x).toBeCloseTo(
        0.012 * held.visual!.root.scaling.x,
        3,
      );
      expect(crew.supportError).toBeLessThan(0.002);
      socket.position.x -= 0.012;
      expect(held.reload()).toBe(true);
      frames(22);
      expect(crew.supportActive).toBe(false);
      frames(68);
      expect(crew.supportActive).toBe(true);
      frames(30);
      expect(crew.supportError).toBeLessThan(0.002);
      for (const [strafe, forward, clip] of [
        [1, 0, "ZeroG_Locomotion_Prone"],
        [-1, 0, "ZeroG_Locomotion_Prone"],
        [0, -1, "ZeroG_Locomotion_Prone"],
        [0, 1, "ZeroG_Flight"],
      ] as const) {
        crew.update({ ...move, eva: { ...eva, strafe, forward } });
        frames(20);
        expect(crew.activeClips).toEqual(
          ["rifle.aim:upper", clip + ":lower"].sort(),
        );
        expect(crew.supportActive).toBe(true);
      }
      crew.update({
        ...move,
        eva: { ...eva, phase: "maglocked", walking: true },
      });
      expect(crew.activeClips).toEqual([
        "Maglock_Walk:lower",
        "rifle.aim:upper",
      ]);
      crew.update({ ...move, seated: true });
      expect(crew.activeClips).toEqual(["sit_idle"]);
    } finally {
      held.dispose();
      crew.dispose();
      scene.dispose();
      engine.dispose();
    }
  }, 30000);
});
