/**
 * Weapon surface review page: one person works through a room with every kind of thing to hit, and
 * handles the stun gun, baton and grenade. The stand-in for the server casts against a compiled
 * structure with the game's own `castPrefabBeam`, and the game's own `createHitSurface` reads the
 * faces, so what is shown is what a ship does. Presentation only. Driven by weapon-feel-capture.mjs
 * (`--page weapon-surfaces`); `?plain=1` leaves the faces out, as before they were known.
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/loaders/glTF";
import { G } from "@sidereal/content/construction-grammar";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
import {
  castPrefabBeam,
  type PrefabBeamModel,
} from "@sidereal/sim/prefab-beam";
import {
  createVoxelCrewOutfit,
  toneCrewEmissive,
} from "../../packages/render/src/crew/voxel-crew-outfit";
import { createVoxelHeldItem } from "../../packages/render/src/crew/voxel-held-item";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createCrewLocomotion } from "../../packages/render/src/crew/crew-locomotion";
import { moldedLightRig } from "../../packages/render/src/molded-plastic";
import { createLocalLightBudget } from "../../packages/render/src/local-light-budget";
import { createVoxelFxPlayer } from "../../packages/render/src/equipment/voxel-item-fx";
import { createHitSurface } from "../../packages/render/src/hit-surface";
import {
  createCombatFx,
  type CombatActionState,
} from "../../packages/render/src/combat-fx";

const STEP = 1 / 60;
const q = new URLSearchParams(location.search);
const w = Number(q.get("w") ?? 1280),
  h = Number(q.get("h") ?? 720);
const plain = q.has("plain");
const FLOOR = G.deck.floorTopTexels / 16;

type Point = [number, number];
/** What stands in the room. Heights are above the deck. */
const WALLS: {
  id: string;
  kind: "hull" | "wall" | "glass";
  a: Point;
  b: Point;
}[] = [
  { id: "hull", kind: "hull", a: [-4, 4], b: [-1, 5.2] },
  { id: "wall", kind: "wall", a: [-1, 5.2], b: [1.2, 5.2] },
  { id: "glass", kind: "glass", a: [1.2, 5.2], b: [3.4, 4.2] },
  { id: "slope", kind: "hull", a: [3.4, 4.2], b: [4.6, 2] },
];
const BOXES: {
  id: string;
  design: string;
  at: Point;
  size: Point;
  high: number;
  colour: string;
}[] = [
  {
    id: "crate",
    design: "cargo.standard.medium",
    at: [-2.6, 2.2],
    size: [0.9, 0.9],
    high: 0.9,
    colour: "#a5834e",
  },
  {
    id: "machine",
    design: "life-support.md",
    at: [3.3, 0.6],
    size: [0.9, 0.8],
    high: 1.25,
    colour: "#4a566e",
  },
  {
    id: "sofa",
    design: "shipyard.equipment.lounge-sofa",
    at: [-3.3, 0.2],
    size: [0.8, 1.5],
    high: 0.75,
    colour: "#7a4f6b",
  },
];
const corners = ({ at: [x, y], size: [sx, sy] }: (typeof BOXES)[number]) =>
  [
    [x - sx / 2, y - sy / 2],
    [x + sx / 2, y - sy / 2],
    [x + sx / 2, y + sy / 2],
    [x - sx / 2, y + sy / 2],
  ] as Point[];
const MODEL: PrefabBeamModel = {
  prefabId: "review",
  segments: WALLS.map((s) => ({ ...s, halfM: 0 })),
  hull: [],
  bow: [],
  objects: BOXES.map((b) => ({
    id: b.id,
    polygon: corners(b),
    z: [FLOOR, FLOOR + b.high] as Point,
  })),
  bounds: [-6, -6, 6, 6],
};

/** One moment of a take. */
interface Cue {
  at: number;
  /** Look here: ship-local point and height above the deck. */
  aim?: [number, number, number];
  item?: string;
  look?: string;
  /** Rounds from now on, this far apart. */
  shots?: number;
  every?: number;
  stowed?: boolean;
  dry?: boolean;
  /** Cut to another view. */
  camera?: Take["camera"];
}
interface Take {
  cues: Cue[];
  seconds: number;
  /** Where the shooter stands. */
  from?: Point;
  /** A second person to be hit, facing the shooter. */
  mate?: { at: Point; plate?: boolean };
  camera?: {
    alpha: number;
    beta: number;
    radius: number;
    target: [number, number, number];
  };
}

const bytes = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw Error(`${url} ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

async function main() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = w;
  canvas.height = h;
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
  let step = STEP;
  engine.getDeltaTime = () => step * 1000;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.clearColor = new Color4(0.03, 0.04, 0.075, 1);
  scene.environmentTexture = new HDRCubeTexture(
    "/assets/materials/frontier-workshop.hdr",
    scene,
    128,
    false,
    true,
    false,
    true,
  );
  scene.environmentIntensity = 0.24;
  const sky = new HemisphericLight("sky", new Vector3(0, 1, 0), scene);
  sky.intensity = 0.55;
  sky.groundColor = new Color3(0.45, 0.45, 0.5);
  const key = new DirectionalLight("key", new Vector3(-0.45, -1, -0.6), scene);
  key.intensity = 1.6;
  key.position.set(4, 9, 6);
  const ship = new TransformNode("ship", scene);
  const shadows = new ShadowGenerator(1024, key);
  shadows.usePercentageCloserFiltering = true;
  const paint = (name: string, hex: string, alpha = 1) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = Color3.FromHexString(hex);
    m.specularColor = new Color3(0.09, 0.09, 0.11);
    m.alpha = alpha;
    return m;
  };
  const floor = CreateGround("floor", { width: 30, height: 30 }, scene);
  floor.material = paint("deck", "#2f384b");
  floor.parent = ship;
  floor.receiveShadows = true;
  const solid = (
    name: string,
    size: { width: number; height: number; depth: number },
    material: StandardMaterial,
    [x, y]: Point,
    turn = 0,
  ) => {
    const box = CreateBox(name, size, scene);
    box.material = material;
    box.parent = ship;
    box.position.set(x, size.height / 2, -y);
    box.rotation.y = turn;
    box.receiveShadows = true;
    if (material.alpha === 1) shadows.addShadowCaster(box);
    return box;
  };
  const SKIN = {
    hull: paint("hull", "#7f8492"),
    wall: paint("wall", "#b9b2ca"),
    glass: paint("glass", "#8fc7dd", 0.32),
  };
  const frame = paint("frame", "#3a3558");
  for (const s of WALLS) {
    const dx = s.b[0] - s.a[0],
      dy = s.b[1] - s.a[1],
      l = Math.hypot(dx, dy),
      deep = s.kind === "glass" ? 0.06 : 0.22;
    // The struck face is on the line; the body stands behind it.
    const at = (out: number): Point => [
      (s.a[0] + s.b[0]) / 2 - (dy / l) * out,
      (s.a[1] + s.b[1]) / 2 + (dx / l) * out,
    ];
    const turn = Math.atan2(dy, dx);
    solid(
      s.id,
      { width: l - 0.04, height: 2, depth: deep },
      SKIN[s.kind],
      at(deep / 2),
      turn,
    );
    solid(
      "skirt",
      { width: l, height: 0.18, depth: 0.2 },
      frame,
      at(0.1),
      turn,
    );
  }
  for (const b of BOXES)
    solid(
      b.id,
      { width: b.size[0], height: b.high, depth: b.size[1] },
      paint(b.id, b.colour),
      b.at,
    );

  const effects = createVoxelFxPlayer(scene, ship);
  const budget = createLocalLightBudget();
  const events: Record<string, number> = {};
  effects.feel.onEvent((e) => {
    const name = e.kind === "impact" ? `hit:${e.material ?? "?"}` : e.kind;
    events[name] = (events[name] ?? 0) + 1;
  });

  const base = "/assets/crew/study-v2-r002/";
  const [body, animation] = await Promise.all([
    bytes(base + "crew-body.glb"),
    bytes(base + "anim/crew-anims.glb"),
  ]);
  const SUIT = {
    plate:
      "crew-marine-chest,crew-marine-legs,crew-marine-boots,crew-marine-gloves,crew-marine-belt",
    cloth:
      "crew-pilot-chest,crew-pilot-legs,crew-pilot-boots,crew-pilot-gloves,crew-pilot-belt",
  };
  async function enlist(suit: string) {
    const crew = await createVoxelCrewVisual(scene, ship, body, {
      faceAtlas: false,
      studyAnimation: animation,
    } as never);
    const items = suit.split(",").flatMap((id) => {
      const d = INVENTORY_DEFINITIONS.find((x) => x.id === id);
      return d?.equipSlot
        ? [{ definitionId: id, equipmentSlot: d.equipSlot }]
        : [];
    });
    const look = {
      bodyType: "male",
      equippedComponents: characterEquipmentFromInventory(items),
      weapon: "none",
    } as never;
    crew.customize(look);
    createVoxelCrewOutfit(scene, crew).apply(look);
    const meshes = crew.root.getChildMeshes();
    toneCrewEmissive(meshes);
    moldedLightRig(scene).include(meshes);
    for (const m of meshes) shadows.addShadowCaster(m, false);
    return crew;
  }
  const me = await enlist(SUIT.plate);
  let stowed = false;
  const held = createVoxelHeldItem(scene, me, { resting: () => stowed });
  const mates = {
    plate: undefined as Awaited<ReturnType<typeof enlist>> | undefined,
    cloth: undefined as Awaited<ReturnType<typeof enlist>> | undefined,
  };

  let mate: Take["mate"],
    look: string | undefined,
    row: CombatActionState,
    struck: CombatActionState | undefined;
  const faces = createHitSurface(
    MODEL,
    (id) => BOXES.find((b) => b.id === id)?.design,
  );
  const combat = createCombatFx(
    scene,
    ship,
    effects,
    (id) =>
      id === "me"
        ? {
            root: me.root,
            held,
            joints: me.joints,
            play: (clip: string, lastsS?: number) =>
              me.play(clip as never, lastsS),
          }
        : id === "mate" && mate
          ? { root: mates[mate.plate ? "plate" : "cloth"]!.root }
          : undefined,
    {
      look: () => look,
      ...(plain
        ? {}
        : {
            onBody: (x: number, y: number) =>
              mate && Math.hypot(mate.at[0] - x, mate.at[1] - y) < 0.55
                ? "plate" in mate && mate.plate
                  ? "armor"
                  : "body"
                : undefined,
            surface: faces,
          }),
    },
  );

  const camera = new ArcRotateCamera("view", 0, 0, 1, Vector3.Zero(), scene);
  camera.fov = 0.5;
  camera.minZ = 0.05;
  const view = (take: Take) => {
    const c = take.camera ?? {
      alpha: Math.PI / 2 + 0.45,
      beta: Math.acos(1 / Math.sqrt(3)),
      radius: 15.5,
      target: [0, 2.1, 0.6],
    };
    camera.alpha = c.alpha;
    camera.beta = c.beta;
    camera.radius = c.radius;
    camera.target.set(c.target[0], c.target[2], -c.target[1]);
  };
  const cheap = (on: boolean) => {
    engine.setSize(on ? w / 10 : w, on ? h / 10 : h, true);
    const map = shadows.getShadowMap();
    if (map) map.refreshRate = on ? 0 : 1;
  };

  const locomotion = createCrewLocomotion();
  const mateWalk = createCrewLocomotion();
  let sequence = 0n,
    stuns = 0n;
  const run = {
    from: [0, 0] as Point,
    aim: [0, 4, 1.1] as [number, number, number],
    left: 0,
    next: 0,
    every: 0.25,
    thrownAt: -1,
    cue: 0,
  };
  const freshRow = (id: string): CombatActionState => ({
    characterId: id,
    crewItemId: held.itemId,
    mode: "beam",
    shotSequence: sequence,
    points: [],
    originX: run.from[0],
    originY: run.from[1],
    landX: 0,
    landY: 0,
    detonated: false,
    blastRadiusM: 0,
    reloadSequence: 0n,
    stunSequence: 0n,
  });
  /** What the server would answer: the first body or structure on the way. */
  function serve(item: string, t: number) {
    const [ox, oy] = run.from,
      [ax, ay, height] = run.aim;
    const angle = Math.atan2(ax - ox, ay - oy),
      far = Math.hypot(ax - ox, ay - oy);
    if (item === "grenade") {
      run.thrownAt = t;
      row = Object.freeze({
        ...row,
        crewItemId: item,
        mode: "thrown",
        shotSequence: ++sequence,
        detonated: false,
        landX: ax,
        landY: ay,
        blastRadiusM: 3.5,
        points: [[ax, ay, 0]] as never,
      });
      return;
    }
    const melee = LAB_WEAPONS[item]?.mode === "melee";
    const reach = melee ? 1.8 : item === "stun-gun" ? 12 : 60;
    const rays = LAB_WEAPONS[item]?.mode === "pellets" ? 8 : 1;
    const points = Array.from({ length: rays }, (_, i) => {
      const a = angle + (rays > 1 ? (i / (rays - 1) - 0.5) * 0.18 : 0);
      const slope = melee ? 0 : (height - 1.3) / far;
      const down = slope < 0 ? Math.min(reach, 1.3 / -slope) : reach;
      const hit = castPrefabBeam(MODEL, run.from, a, down, undefined, slope);
      let l = hit.distanceM,
        got =
          hit.kind !== "none" || (slope < 0 && down < reach && height < 0.02);
      if (mate) {
        const along =
          (mate.at[0] - ox) * Math.sin(a) + (mate.at[1] - oy) * Math.cos(a);
        const off = Math.abs(
          (mate.at[0] - ox) * Math.cos(a) - (mate.at[1] - oy) * Math.sin(a),
        );
        const front = along - Math.sqrt(Math.max(0, 0.09 - off * off));
        if (off < 0.3 && along > 0 && front < Math.min(l, reach)) {
          l = front;
          got = true;
          if (melee || item === "stun-gun")
            struck = Object.freeze({
              ...freshRow("mate"),
              shotSequence: 0n,
              stunSequence: ++stuns,
            });
        }
      }
      return [
        ox + Math.sin(a) * l,
        oy + Math.cos(a) * l,
        got ? 1 : 0,
        Math.max(0, 1.3 + slope * l),
      ] as [number, number, number, number];
    });
    row = Object.freeze({
      ...row,
      crewItemId: item,
      mode: melee ? "melee" : rays > 1 ? "pellets" : "beam",
      shotSequence: ++sequence,
      points,
    });
  }
  const aimPoint = new Vector3(),
    kick = new Vector3();
  function advance(t: number, dt: number, take: Take, live: boolean) {
    while (live && run.cue < take.cues.length && t >= take.cues[run.cue].at) {
      const cue = take.cues[run.cue++];
      if (cue.aim) run.aim = cue.aim;
      if (cue.item) held.set(cue.item);
      if (cue.look !== undefined) look = cue.look || undefined;
      if (cue.stowed !== undefined) stowed = cue.stowed;
      if (cue.dry) combat.dry("me");
      if (cue.camera) view({ ...take, camera: cue.camera });
      if (cue.shots) {
        run.left = cue.shots;
        run.next = t;
        run.every = cue.every ?? 0.25;
      }
    }
    if (live && run.left && t >= run.next) {
      run.left--;
      run.next += run.every;
      serve(held.itemId ?? "rifle", t);
    }
    // Lands within the throw, then burns its 1.2 s fuse.
    if (run.thrownAt >= 0 && t >= run.thrownAt + 1.2) {
      run.thrownAt = -1;
      row = Object.freeze({ ...row, detonated: true });
    }
    const [x, y] = run.from,
      [ax, ay, height] = run.aim;
    me.root.position.set(x, 0, -y);
    me.root.rotation.y = -Math.atan2(ax - x, ay - y);
    aimPoint.set(ax, Math.max(0.05, height), -ay);
    me.update({
      ...locomotion(0, dt, false),
      seated: false,
      combat: !stowed,
      holdPose: stowed ? undefined : "scoped",
      aimPoint: stowed ? undefined : aimPoint,
      shotSequence: sequence,
    } as never);
    for (const name of ["plate", "cloth"] as const)
      mates[name]?.root.setEnabled(
        !!mate && (mate.plate ? "plate" : "cloth") === name,
      );
    const other = mate && mates[mate.plate ? "plate" : "cloth"];
    if (mate && other) {
      other.root.position.set(mate.at[0], 0, -mate.at[1]);
      other.root.rotation.y = -Math.atan2(x - mate.at[0], y - mate.at[1]);
      other.update({ ...mateWalk(0, dt, false), seated: false } as never);
    }
    combat.sync(struck ? [row, struck] : [row], "me");
    const nudge = combat.cameraKick(dt, kick);
    if (nudge) camera.target.addInPlace(kick);
    budget.update(effects.getLocalLightSources(), { focus: camera.target });
    scene.animationTimeScale = step / 0.016;
    scene.render();
    if (nudge) camera.target.subtractInPlace(kick);
  }
  async function stage(take: Take) {
    mate = take.mate;
    if (mate) {
      const suit = mate.plate ? "plate" : "cloth";
      mates[suit] ??= await enlist(SUIT[suit]);
    }
    const first = take.cues[0];
    Object.assign(run, {
      from: take.from ?? [0, 0],
      aim: first.aim ?? [0, 4, 1.1],
      left: 0,
      thrownAt: -1,
      cue: 0,
    });
    stowed = !!first.stowed;
    look = first.look || undefined;
    held.set(first.item ?? "rifle");
    row = Object.freeze({
      ...freshRow("me"),
      crewItemId: first.item ?? "rifle",
    });
    struck = Object.freeze({
      ...freshRow("mate"),
      shotSequence: 0n,
      stunSequence: stuns,
    });
    for (let i = 0; i < 400 && !held.phase; i++)
      await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 400));
    const meshes = me.root.getChildMeshes();
    toneCrewEmissive(meshes);
    moldedLightRig(scene).include(meshes);
    for (const m of meshes) shadows.addShadowCaster(m, false);
    cheap(true);
    for (let i = 0; i < 90; i++) advance(-1, STEP, take, false);
    await scene.whenReadyAsync();
    cheap(false);
  }
  const send = (clip: string, n: number) =>
    new Promise<void>((done, fail) =>
      canvas.toBlob(
        (b) =>
          fetch(`/frame/${clip}/${n}`, { method: "POST", body: b! }).then(
            () => done(),
            fail,
          ),
        "image/jpeg",
        0.93,
      ),
    );

  (window as unknown as Record<string, unknown>).__feel = {
    async play(
      clip: string,
      take: Take,
      _mode: string,
      options: { every?: number; slow?: number; from?: number } = {},
    ) {
      const every = options.every ?? 1;
      await stage(take);
      view(take);
      const dt = STEP / (options.slow ?? 1);
      const pending: Promise<void>[] = [];
      let n = 0,
        t = 0;
      if (options.from) {
        cheap(true);
        for (; t < options.from; t += STEP) advance(t, STEP, take, true);
        cheap(false);
      }
      step = dt;
      for (let i = 0; t < take.seconds; t += dt, i++) {
        advance(t, dt, take, true);
        if (i % every === 0) pending.push(send(clip, n++));
        if (pending.length > 8) await pending.shift();
      }
      step = STEP;
      await Promise.all(pending);
      return { frames: n };
    },
    /** Pictures at chosen seconds, each from its own camera. */
    async stills(
      clip: string,
      take: Take,
      times: [number, Take["camera"] | undefined][],
    ) {
      await stage(take);
      cheap(true);
      let t = 0,
        n = 0;
      for (const [at, camera] of times) {
        const until = at - 0.12;
        for (; t < until; t += STEP) advance(t, STEP, take, true);
        step = 1 / 240;
        for (; t < at; t += step) advance(t, step, take, true);
        cheap(false);
        view({ ...take, camera });
        advance(t, step, take, true);
        await send(clip, n++);
        t += step;
        step = STEP;
        cheap(true);
      }
      cheap(false);
      return n;
    },
    /** Draw calls and live pieces, quiet and then through the take. */
    async measure(take: Take) {
      await stage(take);
      view(take);
      const meter = new SceneInstrumentation(scene);
      const pass = (live: boolean) => {
        let most = 0,
          sum = 0,
          count = 0;
        const peak: Record<string, number> = {};
        for (let t = 0; t < take.seconds; t += STEP, count++) {
          advance(t, STEP, take, live);
          const d = meter.drawCallsCounter.current;
          sum += d;
          most = Math.max(most, d);
          for (const [k, v] of Object.entries(effects.feel.stats()))
            if (typeof v === "number") peak[k] = Math.max(peak[k] ?? 0, v);
        }
        return { drawsMean: sum / count, drawsMax: most, peak };
      };
      const quiet = pass(false),
        firing = pass(true);
      meter.dispose();
      return { quiet, firing, lights: scene.lights.length };
    },
    events,
  };
  (window as unknown as Record<string, unknown>).__ready = true;
}
main().catch((e) => {
  console.error(e);
  (window as unknown as Record<string, unknown>).__error = String(
    e?.stack ?? e,
  );
});
