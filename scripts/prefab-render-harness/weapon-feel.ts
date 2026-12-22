/**
 * Weapon feel review page: the game's own crew, held items, combat effects and effect player, fed by
 * a stand-in for the server that hands over finished, frozen action rows. Presentation only.
 * Driven by weapon-feel-capture.mjs through window.__feel. Also builds against older sources, so
 * before and after use the same scene (weapon-feel-build.mjs --src).
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/loaders/glTF";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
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
import {
  createCombatFx,
  type CombatActionState,
} from "../../packages/render/src/combat-fx";

const STEP = 1 / 60;
const q = new URLSearchParams(location.search);
const w = Number(q.get("w") ?? 1280),
  h = Number(q.get("h") ?? 540);

/** Today's models stand in for each family, with today's cooldowns. */
const MODEL: Record<string, { item: string; everyS: number }> = {
  pistol: { item: "pistol", everyS: 0.25 },
  smg: { item: "smg", everyS: 0.08 },
  "assault-rifle": { item: "rifle", everyS: 0.25 },
  "sniper-rifle": { item: "rail-rifle", everyS: 1.5 },
};
export const COLOURS: Record<string, string> = {
  ballistic: "#ffa63d",
  laser: "#2fdcff",
  plasma: "#ff3fd0",
};
const OUTFITS = [
  "crew-marine-chest,crew-marine-legs,crew-marine-boots,crew-marine-gloves,crew-marine-belt",
  "crew-pilot-chest,crew-pilot-legs,crew-pilot-boots,crew-pilot-gloves,crew-pilot-belt",
];

interface Fighter {
  profile: string;
  /** Carry this item with its own look (today's weapons) instead of a stand-in for `profile`. */
  item?: string;
  everyS?: number;
  x: number;
  y: number;
  /** Ship bearing: 0 faces +Y (up the screen), clockwise. */
  aim: number;
  /** Sideways walk, metres per second. */
  walk?: number;
  /** Inventory ids to wear, comma-separated. */
  outfit?: string;
  /** Second at which the server accepts a reload; no shot follows it. */
  reloadAt?: number;
  /** Second from which the magazine is spent. */
  emptyAt?: number;
  /** Weapon away: it hangs on the back and nothing is fired. */
  stowed?: boolean;
}
interface Take {
  fighters: Fighter[];
  seconds: number;
  /** Shots per burst; the trigger rests between bursts. */
  burst: number;
  restS?: number;
  camera?: { game?: number; close?: number; alpha?: number; beta?: number };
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
  const key = new DirectionalLight("key", new Vector3(-0.45, -1, -0.6), scene);
  key.intensity = 1.6;
  key.position.set(4, 9, 6);
  const ship = new TransformNode("ship", scene);

  // A 1 m deck and a panelled wall to shoot at.
  const tile = new DynamicTexture("tile", 512, scene, true);
  const g = tile.getContext() as unknown as CanvasRenderingContext2D;
  g.fillStyle = "#2c3446";
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = "#343d52";
  g.fillRect(0, 0, 256, 256);
  g.fillRect(256, 256, 256, 256);
  g.strokeStyle = "#46527a";
  g.lineWidth = 5;
  for (let i = 0; i <= 2; i++) {
    g.beginPath();
    g.moveTo(i * 256, 0);
    g.lineTo(i * 256, 512);
    g.moveTo(0, i * 256);
    g.lineTo(512, i * 256);
    g.stroke();
  }
  tile.update();
  tile.wrapU = tile.wrapV = 1;
  tile.uScale = tile.vScale = 20;
  tile.anisotropicFilteringLevel = 8;
  const floor = CreateGround("floor", { width: 40, height: 40 }, scene);
  const deckMaterial = new StandardMaterial("deck", scene);
  deckMaterial.diffuseTexture = tile;
  deckMaterial.specularColor = new Color3(0.06, 0.06, 0.08);
  floor.material = deckMaterial;
  floor.receiveShadows = true;
  floor.parent = ship;
  const wallMaterial = new StandardMaterial("wall", scene);
  wallMaterial.diffuseColor = Color3.FromHexString("#8f8aa8");
  wallMaterial.specularColor = new Color3(0.1, 0.1, 0.12);
  const trim = new StandardMaterial("trim", scene);
  trim.diffuseColor = Color3.FromHexString("#3a3558");
  const WALL_Y = 5.5;
  const walls: TransformNode[] = [];
  const panel = (x: number, y: number, side: boolean) => {
    const box = CreateBox(
      "panel",
      side
        ? { width: 0.3, height: 1.9, depth: 1.94 }
        : { width: 1.94, height: 1.9, depth: 0.3 },
      scene,
    );
    box.position.set(x, 0.95, -y);
    box.material = wallMaterial;
    const skirt = CreateBox(
      "skirt",
      side
        ? { width: 0.36, height: 0.22, depth: 2 }
        : { width: 2, height: 0.22, depth: 0.36 },
      scene,
    );
    skirt.position.set(x, 0.11, -y);
    skirt.material = trim;
    for (const m of [box, skirt]) {
      m.parent = ship;
      m.receiveShadows = true;
      walls.push(m);
    }
  };
  for (let x = -7; x <= 7; x += 2) panel(x, WALL_Y + 0.15, false);

  const effects = createVoxelFxPlayer(scene, ship);
  // The game shares its few local lights through this; weapon light waits for its answer.
  const budget = createLocalLightBudget();
  const events: Record<string, number> = {};
  (
    effects as { feel?: { onEvent(f: (e: { kind: string }) => void): void } }
  ).feel?.onEvent((e) => (events[e.kind] = (events[e.kind] ?? 0) + 1));

  const base = "/assets/crew/study-v2-r002/";
  const [body, animation] = await Promise.all([
    bytes(base + "crew-body.glb"),
    bytes(base + "anim/crew-anims.glb"),
  ]);
  const gaitUrl = q.get("gait");
  const gait = gaitUrl ? await bytes(gaitUrl) : undefined;
  const shadows = new ShadowGenerator(1024, key);
  shadows.usePercentageCloserFiltering = true;
  for (const m of walls) shadows.addShadowCaster(m as never);

  type Soldier = Awaited<ReturnType<typeof enlist>>;
  async function enlist(index: number, worn = OUTFITS[index % OUTFITS.length]) {
    const crew = await createVoxelCrewVisual(scene, ship, body, {
      faceAtlas: false,
      studyAnimation: animation,
      gaitAnimation: gait,
    } as never);
    const items = worn.split(",").flatMap((id) => {
      const d = INVENTORY_DEFINITIONS.find((x) => x.id === id);
      return d?.equipSlot
        ? [{ definitionId: id, equipmentSlot: d.equipSlot }]
        : [];
    });
    const look = {
      bodyType: index % 2 ? "female" : "male",
      equippedComponents: characterEquipmentFromInventory(items),
      weapon: "none",
    } as never;
    crew.customize(look);
    const outfit = createVoxelCrewOutfit(scene, crew);
    outfit.apply(look);
    const held = createVoxelHeldItem(scene, crew, {
      resting: () => !!me?.stowed,
    });
    const locomotion = createCrewLocomotion();
    let x = 0,
      y = 0,
      shots = 0n,
      fired = 0,
      next = 0,
      reloaded = false,
      row: CombatActionState | undefined,
      me: Fighter | undefined;
    const aimPoint = new Vector3();
    const id = `crew-${index}`;
    return {
      id,
      crew,
      held,
      get row() {
        return row;
      },
      get fighter() {
        return me;
      },
      place(fighter?: Fighter) {
        me = fighter;
        crew.root.setEnabled(!!fighter);
        if (!fighter) {
          held.set(null);
          row = undefined;
          return;
        }
        x = fighter.x;
        y = fighter.y;
        fired = 0;
        next = 0.35 + index * 0.037;
        held.set(fighter.item ?? MODEL[fighter.profile.split(".")[1]].item);
        reloaded = false;
        row = Object.freeze({
          characterId: id,
          crewItemId: fighter.item ?? MODEL[fighter.profile.split(".")[1]].item,
          mode: "beam",
          shotSequence: shots,
          points: [],
          originX: x,
          originY: y,
          landX: 0,
          landY: 0,
          detonated: false,
          blastRadiusM: 0,
          reloadSequence: 0n,
          stunSequence: 0n,
        });
      },
      step(t: number, dt: number, take: Take, shoot: boolean) {
        if (!me) return;
        const model = MODEL[me.profile.split(".")[1]];
        const walk = me.walk ?? 0;
        x += walk * dt * Math.cos(me.aim);
        y -= walk * dt * Math.sin(me.aim);
        crew.root.position.set(x, 0, -y);
        crew.root.rotation.y = -me.aim;
        const reach = Math.min(
          (WALL_Y - y) / Math.max(0.05, Math.cos(me.aim)),
          14,
        );
        aimPoint.set(
          x + Math.sin(me.aim) * reach,
          1.08,
          -y - Math.cos(me.aim) * reach,
        );
        const over = me.stowed || t >= (me.reloadAt ?? me.emptyAt ?? Infinity);
        held.setEmpty?.(t >= (me.emptyAt ?? Infinity) && !reloaded);
        if (!reloaded && t >= (me.reloadAt ?? Infinity)) {
          reloaded = true;
          row = Object.freeze({ ...row!, reloadSequence: 1n });
        }
        if (shoot && !over && t >= next) {
          const wanders = Math.sin(fired * 2.3 + index) * 0.035,
            climbs = Math.cos(fired * 1.7) * 0.09;
          shots++;
          fired++;
          const a = me.aim + wanders;
          const l = (WALL_Y - y) / Math.cos(a);
          const struck = l > 0 && l < 14;
          const end = struck ? l : 14;
          // Exactly what the game receives: a finished result.
          row = Object.freeze({
            ...row!,
            shotSequence: shots,
            points: Object.freeze([
              Object.freeze([
                x + Math.sin(a) * end,
                y + Math.cos(a) * end,
                struck ? 1 : 0,
                1.16 + climbs,
              ] as [number, number, number, number]),
            ]),
            originX: x,
            originY: y,
          });
          next +=
            fired % take.burst === 0
              ? (take.restS ?? 0.7)
              : (me.everyS ?? model.everyS);
        }
        const pace = locomotion(Math.abs(walk), dt, false);
        crew.update({
          ...pace,
          seated: false,
          combat: !me.stowed,
          holdPose: me.stowed ? undefined : "scoped",
          aimPoint: me.stowed ? undefined : aimPoint,
          travelYaw: walk ? -Math.sign(walk) * (Math.PI / 2) : undefined,
          shotSequence: shots,
        } as never);
      },
    };
  }
  const squad: Soldier[] = [];
  const bodies = new Map<string, Soldier>();
  const combat = (
    createCombatFx as unknown as (
      ...args: [
        Scene,
        TransformNode,
        typeof effects,
        (id: string) => unknown,
        object,
      ]
    ) => ReturnType<typeof createCombatFx>
  )(
    scene,
    ship,
    effects,
    (id) => {
      const s = bodies.get(id);
      return (
        s && {
          root: s.crew.root,
          held: s.held,
          joints: s.crew.joints,
          play: (clip: string) => s.crew.play(clip as never),
        }
      );
    },
    {
      look: (action: CombatActionState) => {
        const fighter = bodies.get(action.characterId)?.fighter;
        return fighter?.item ? undefined : fighter?.profile;
      },
    },
  );

  const game = new ArcRotateCamera("game", 0, 0, 1, Vector3.Zero(), scene);
  const close = new ArcRotateCamera("close", 0, 0, 1, Vector3.Zero(), scene);
  game.fov = 0.5;
  close.fov = 0.6;
  for (const c of [game, close]) c.minZ = 0.05;
  const view = (mode: string, take: Take) => {
    const lead = take.fighters[0];
    const mid = take.fighters.reduce(
      (sum, f) =>
        sum.addInPlaceFromFloats(
          f.x / take.fighters.length,
          0,
          -f.y / take.fighters.length,
        ),
      new Vector3(),
    );
    const c = take.camera ?? {};
    game.alpha = Math.PI / 2 + 0.45;
    game.beta = Math.acos(1 / Math.sqrt(3));
    game.radius = (c.game ?? 3.4) / Math.tan(game.fov / 2);
    game.target.set(mid.x + 0.2, 0.7, mid.z - 1.7);
    close.alpha = c.alpha ?? 0.5;
    close.beta = c.beta ?? 1.2;
    close.radius = c.close ?? 3.1;
    close.target.set(lead.x, 1.02, -lead.y - 0.6);
    if (mode === "impact") {
      close.alpha = 0.75;
      close.beta = 1.25;
      close.radius = 1.9;
      close.target.set(lead.x, 1.05, -WALL_Y + 0.25);
    }
    if (mode === "side") {
      close.alpha = 0.12;
      close.beta = 1.25;
      close.radius = 6.6;
      close.target.set(lead.x, 0.95, -(lead.y + WALL_Y) / 2);
    }
    if (mode === "both") {
      game.viewport = new Viewport(0, 0, 0.5, 1);
      close.viewport = new Viewport(0.5, 0, 0.5, 1);
      scene.activeCameras = [game, close];
      return;
    }
    game.viewport = close.viewport = new Viewport(0, 0, 1, 1);
    scene.activeCameras = [];
    scene.activeCamera = mode === "game" ? game : close;
  };
  /** Warm-up frames nobody sees are drawn tiny. */
  const cheap = (on: boolean) => {
    engine.setSize(on ? w / 10 : w, on ? h / 10 : h, true);
    const map = shadows.getShadowMap();
    if (map) map.refreshRate = on ? 0 : 1;
  };
  const kick = new Vector3();
  function frame(t: number, dt: number, take: Take, shoot: boolean) {
    for (const s of squad) s.step(t, dt, take, shoot);
    combat.sync(
      squad.flatMap((s) => (s.row ? [s.row] : [])),
      squad[0]?.id,
    );
    const nudge = (
      combat as { cameraKick?: (dt: number, out: Vector3) => boolean }
    ).cameraKick?.(dt, kick);
    if (nudge) game.target.addInPlace(kick);
    budget.update(effects.getLocalLightSources(), { focus: game.target });
    scene.render();
    if (nudge) game.target.subtractInPlace(kick);
  }
  async function stage(take: Take) {
    while (squad.length < take.fighters.length) {
      const s = await enlist(squad.length, take.fighters[squad.length].outfit);
      squad.push(s);
      bodies.set(s.id, s);
    }
    squad.forEach((s, i) => s.place(take.fighters[i]));
    for (
      let i = 0;
      i < 400 &&
      squad.some(
        (s) =>
          s.fighter && s.held.phase !== (s.fighter.stowed ? "stowed" : "held"),
      );
      i++
    )
      await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 400));
    for (const s of squad) {
      if (!s.fighter) continue;
      const colour = COLOURS[s.fighter.profile.split(".")[0]];
      if (!s.fighter.item && !s.fighter.profile.startsWith("ballistic"))
        s.held.visual?.setPalette({
          suit_primary: "#d8d2e8",
          suit_secondary: "#3b3658",
          accent: colour,
          metal: "#8399b1",
          dark: "#1f2136",
          emit: colour,
          emit_b: colour,
          glass: colour,
        });
      const meshes = s.crew.root.getChildMeshes();
      toneCrewEmissive(meshes);
      moldedLightRig(scene).include(meshes);
      for (const m of meshes) shadows.addShadowCaster(m, false);
    }
    cheap(true);
    // The stand-in rows start as a baseline, as they do when joining a deck.
    for (let i = 0; i < 24; i++) frame(-1, STEP, take, false);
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
  const stats = () =>
    (effects as { feel?: { stats(): object } }).feel?.stats() ?? {
      count: effects.count,
    };

  (window as unknown as Record<string, unknown>).__feel = {
    /** Real time first, then `slowS` seconds of it again at one fifth speed. */
    async play(
      clip: string,
      take: Take,
      mode: string,
      options: { slowFrom?: number; slowS?: number; every?: number } = {},
    ) {
      const every = options.every ?? 1;
      await stage(take);
      view(mode, take);
      let n = 0;
      const pending: Promise<void>[] = [];
      const run = async (
        from: number,
        until: number,
        dt: number,
        copies: number,
      ) => {
        step = dt;
        scene.animationTimeScale = dt / 0.016;
        for (let i = 0, t = from; t < until; t += dt, i++) {
          frame(t, dt, take, true);
          for (let c = 0; c < copies; c++)
            if (i % every === 0) pending.push(send(clip, n++));
          if (pending.length > 8) await pending.shift();
        }
        step = STEP;
        scene.animationTimeScale = STEP / 0.016;
      };
      if (take.seconds) await run(0, take.seconds, STEP, 1);
      const fast = n;
      if (options.slowS) {
        cheap(true);
        for (let i = 0; i < 50; i++) frame(-1, STEP, take, false);
        squad.forEach((s, i) => s.place(take.fighters[i]));
        for (let i = 0; i < 8; i++) frame(-1, STEP, take, false);
        const from = options.slowFrom ?? 0.3;
        for (let t = 0; t < from; t += STEP) frame(t, STEP, take, true);
        cheap(false);
        await run(from, from + options.slowS, (STEP * 2) / 5, 2);
      }
      await Promise.all(pending);
      return { frames: n, fast };
    },
    /** Stills at chosen `[seconds after the first shot, camera]`. */
    async stills(clip: string, take: Take, times: [number, string][]) {
      await stage(take);
      view("game", take);
      cheap(true);
      const started = 0.35;
      let t = 0,
        n = 0;
      while (t < started - 1e-6) {
        frame(t, STEP, take, true);
        t += STEP;
      }
      const FINE = 1 / 240;
      step = FINE;
      scene.animationTimeScale = FINE / 0.016;
      for (const [at, mode] of times) {
        while (t < started + at - FINE * 1.5) {
          frame(t, FINE, take, true);
          t += FINE;
        }
        cheap(false);
        view(mode, take);
        frame(t, FINE, take, true);
        t += FINE;
        await send(clip, n++);
        cheap(true);
      }
      cheap(false);
      step = STEP;
      scene.animationTimeScale = STEP / 0.016;
      return n;
    },
    /** JavaScript time and draw calls with nobody firing, then with everyone firing. */
    async measure(take: Take, frames: number) {
      await stage(take);
      view("game", take);
      const meter = new SceneInstrumentation(scene);
      const run = async (shoot: boolean, count: number) => {
        const cpu: number[] = [];
        let draws = 0,
          drawsMax = 0,
          peak: Record<string, number> = {};
        for (let i = 0; i < count; i++) {
          // Older effects load on demand, so let them, outside the clock.
          await new Promise((r) => setTimeout(r, 0));
          const a = performance.now();
          frame(i * STEP, STEP, take, shoot);
          cpu.push(performance.now() - a);
          const d = meter.drawCallsCounter.current;
          draws += d;
          drawsMax = Math.max(drawsMax, d);
          for (const [k, v] of Object.entries(stats()))
            if (typeof v === "number") peak[k] = Math.max(peak[k] ?? 0, v);
        }
        cpu.sort((x, y) => x - y);
        return {
          cpuP10Ms: cpu[Math.floor(count * 0.1)],
          cpuMedianMs: cpu[count >> 1],
          cpuP95Ms: cpu[Math.floor(count * 0.95)],
          drawsMean: draws / count,
          drawsMax,
          peak,
        };
      };
      await run(false, 30);
      const quiet = await run(false, frames);
      await run(true, 90);
      await new Promise((r) => setTimeout(r, 1500));
      squad.forEach((s, i) => s.place(take.fighters[i]));
      await run(true, 30);
      squad.forEach((s, i) => s.place(take.fighters[i]));
      const firing = await run(true, frames);
      const result = {
        quiet,
        firing,
        lights: scene.lights.filter((l) => l.isEnabled()).length,
        meshes: scene.meshes.length,
        materials: scene.materials.length,
      };
      meter.dispose();
      return result;
    },
    events,
    stats,
  };
  (window as unknown as Record<string, unknown>).__ready = true;
}
main().catch((e) => {
  console.error(e);
  (window as unknown as Record<string, unknown>).__error = String(
    e?.stack ?? e,
  );
});
