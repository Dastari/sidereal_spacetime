/**
 * Crew-on-ship review (no database): the real game renderer (`createWorld`) with a prefab ship and
 * the voxel crew, dressed from inventory definition ids exactly as the client derives them from
 * equipped items. Evidence and iteration only; nothing here is authority.
 *
 * Query: ?prefab=<id>&body=male|female&equip=<definition ids, comma separated>
 *        &hand=<definition id>&x=&y=&heading=&cam=alpha,beta,radius[,tx,ty]&moving=1
 *        &handscale=0.85 shows the weapon at that size instead of its catalogue size
 *        &mount=on hangs weapons beside a pack that has room there, off over every pack
 *        &stage=stairs|counter|terminal|bench puts plain blocks before (or behind) the start place
 *        &steps=off keeps the feet unaware of the stairs; &tread=0.357 sets their depth
 *        &packwidth=20 squeezes the pack to that many voxels, a stand-in for a narrower model
 * window.__crew.dress(ids[], hand?) re-dresses live; window.__crewReady / __crewError as game.html.
 * &clear=1 hides ship meshes between the review camera and the crew (walls of a small deck would
 * otherwise block full-body views at the game's narrow field of view); the deck stays drawn.
 * Review hooks (crew-capture.mjs): expression(id), play(action), motion(override), walk(m/s, sprint),
 * settled() and footTrace(seconds) (stance-foot slip and sole height from the animated foot bones),
 * visual() (the crew handle), freeze() / advance(ms) / thaw() (even-time frame stepping).
 */
import { lineDesign } from "../../packages/sim/src/factory-line-designs";
import { lineRow } from "../station-ways-review/line-row";
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  CREW_PACK_MOUNTS,
  CREW_SIDE_MOUNT,
} from "@sidereal/content/crew-pack-mounts";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import {
  createEvaBodyPresentation,
  type EvaCrewHandle,
} from "../../packages/render/src/eva/eva-body";
import {
  readPassing,
  type CrewWorkKind,
} from "@sidereal/render/crew/crew-work";
import type { VoxelCrewEva } from "../../packages/render/src/crew/voxel-crew-clips";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { prefabById, PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { VOXEL_CREW_ANKLE_HEIGHT_M } from "@sidereal/content/crew-voxel-bundle";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  INVENTORY_DEFINITIONS,
  characterEquipmentFromInventory,
} from "@sidereal/content/inventory";

/** One leg of a review route: accepted ship-local velocity, pace and where the crew aims. */
type RouteStep = {
  vx?: number;
  vy?: number;
  sprinting?: boolean;
  /** Ship-frame angle the weapon points at, radians; omitted while not aiming. */
  aim?: number;
  /** Motion fields the harness forces, e.g. crouching or carrying. */
  motion?: Record<string, unknown>;
  /** Degrees above level the weapon points, with its own aim point; from the cursor otherwise. */
  pitch?: number;
  /** Accepted reloads so far; the weapon is reloaded when it goes up. */
  reloads?: number;
  /** Definition of the item in hand during this step only. */
  hand?: string;
  /** The medkit in use during this step only, as the server reports it to the game. */
  medkit?: string;
  /** What the hands are busy with, metres from the body as it looks along +y. */
  work?: {
    kind: string;
    ahead?: number;
    right?: number;
    height?: number;
    /** What goes through a hand: `+` or `-` before its definition. */
    thing?: string;
  };
  /** What it has in the arms: `crate:small` or `item:<definition id>`, with `/1` for one arm. */
  load?: string;
  /** The same thing on the floor, metres from the body as it looks along +y, in half metres. */
  floor?: { load: string; ahead?: number; right?: number };
  /** Outside, with what `motion.eva` says: its safety line to a place, or a hull beside it, both in
   * metres from where the body starts as it looks along +y. */
  outside?: {
    line?: { ahead: number; right?: number; mode?: string };
    hull?: { ahead: number; right?: number };
  };
};
declare global {
  interface Window {
    __crewReady?: boolean;
    __crewError?: string;
    __crew?: {
      dress(ids: string[], hand?: string): void;
      visor(open: boolean): void;
      metrics(): unknown;
      state: SceneState;
      expression(id: string | null): void;
      play(action: string): void;
      /** Somebody out of sight hits the crew: from this side, degrees round it (0: from ahead of a
       * body that looks along +y), with this item. "stun" is the accepted stun of the crew itself. */
      struck(fromDeg: number, item?: string): void;
      motion(override: Record<string, unknown> | undefined): void;
      walk(speed: number, sprint?: boolean): void;
      settled(): boolean;
      /** So many other people on the same deck, dressed and armed one unlike the other, in rows
       * before the camera or behind it. */
      crowd(
        count: number,
        how?: { walks?: boolean; behind?: boolean; apartM?: number },
      ): void;
      scene: Scene;
      footTrace(seconds: number): Promise<unknown>;
      visual(): unknown;
      /** Stands at another place of the deck. */
      place(x: number, y: number): void;
      /** What the cursor of the game finds at a point of the page. */
      objectAt(clientX: number, clientY: number): string | undefined;
      freeze(): void;
      advance(ms: number): void;
      thaw(): void;
      travel(
        ms: number,
        move: number | RouteStep,
        view?: [alpha: number, beta: number, radius: number, height: number],
        draw?: boolean,
      ): void;
    };
  }
}

const q = new URLSearchParams(location.search);
const doc = prefabById(q.get("prefab") ?? "fed.s.wren") ?? PREFAB_SHIPS[0];
const canvas = document.getElementById("view") as HTMLCanvasElement;
const width = Number(q.get("w")) || window.innerWidth;
const height = Number(q.get("h")) || window.innerHeight;
canvas.width = width;
canvas.height = height;
canvas.style.width = `${width}px`;
canvas.style.height = `${height}px`;

function appearanceFor(
  ids: string[],
  hand?: string,
): Pick<SceneState, "crewAppearance" | "heldItem"> {
  const items = ids.flatMap((id) => {
    const d = INVENTORY_DEFINITIONS.find((x) => x.id === id);
    return d?.equipSlot
      ? [{ definitionId: id, equipmentSlot: d.equipSlot }]
      : [];
  });
  const held = hand
    ? INVENTORY_DEFINITIONS.find((d) => d.id === hand)
    : undefined;
  return {
    crewAppearance: {
      headArtRevision: q.get("headart") ?? undefined,
      bodyType: (q.get("body") === "female" ? "female" : "male") as
        "male" | "female",
      hairStyle: (q.get("hair") ?? undefined) as never,
      // The colours a player chose: look={"suit":"#f1f1f6","insignia":"#c81e3c"}
      ...JSON.parse(q.get("look") ?? "{}"),
      equippedComponents: characterEquipmentFromInventory(items),
      weapon: held?.pose ?? "none",
      backpack: items.some((i) => i.equipmentSlot === "back"),
    },
    heldItem: held?.crewItemId ?? null,
  };
}

/** The size a weapon would be in the hand with this in its catalogue entry. */
function resize(hand: string | null, scale: string | null) {
  const id = INVENTORY_DEFINITIONS.find((d) => d.id === hand)?.crewItemId;
  if (!id || !scale) return;
  const entry = CREW_STUDY.items["item." + id.replaceAll("-", "_")];
  Object.assign(entry, { handScale: Number(scale) });
}

function packs() {
  if (q.has("mount")) CREW_SIDE_MOUNT.on = q.get("mount") === "on";
  const half = Number(q.get("packwidth")) / 2;
  if (!half) return;
  const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  SceneLoader.LoadAssetContainerAsync = async (...args) => {
    const container = await load(...args);
    for (const mesh of container.meshes) {
      const id = /(?:^|-)((?:[a-z0-9_]+\.)*back(?:\.[a-z0-9_]+)*)(?:-|$)/.exec(
        mesh.name,
      )?.[1];
      const at = id && mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!at) continue;
      let wide = 0;
      for (let i = 0; i < at.length; i += 3)
        if (at[i + 1] * 32 < 40) wide = Math.max(wide, Math.abs(at[i] * 32));
      if (wide <= half) continue;
      const slim = at.map((v, i) => (i % 3 ? v : (v * half) / wide));
      mesh.setVerticesData(VertexBuffer.PositionKind, slim);
      const mount = CREW_PACK_MOUNTS[id] ?? {
        side: wide,
        top: 38,
        bottom: 25,
        front: 7,
        rear: 13,
        lid: 48,
      };
      CREW_PACK_MOUNTS[id] = { ...mount, side: half };
    }
    return container;
  };
}

/** Plain blocks the size of station furniture and stairs: [x0, x1, y0, y1, fore0, fore1], metres. */
function stage(scene: Scene, parent: TransformNode | null, base: Vector3) {
  const kind = q.get("stage");
  if (!kind) return;
  const box = (
    [x0, x1, y0, y1, f0, f1]: number[],
    shade: number,
    tint = new Color3(1, 1.05, 1.15),
  ) => {
    const mesh = CreateBox(
      "review-stage",
      { width: x1 - x0, height: y1 - y0, depth: f1 - f0 },
      scene,
    );
    const skin = new PBRMaterial("review-stage", scene);
    skin.albedoColor = tint.scale(shade);
    skin.metallic = 0;
    skin.roughness = 0.8;
    mesh.material = skin;
    mesh.parent = parent;
    mesh.position
      .set((x0 + x1) / 2, (y0 + y1) / 2, -(f0 + f1) / 2)
      .addInPlace(base);
    mesh.metadata = { role: "review-stage" };
  };
  if (kind === "counter") {
    box([-1, 1, 0, 0.82, 0.4, 1.1], 0.16);
    box([-1, 1, 0.82, 0.9, 0.35, 1.15], 0.5);
  } else if (kind === "terminal") {
    box([-0.4, 0.4, 0, 1.5, 0.45, 0.8], 0.4);
    box([-0.3, 0.3, 0.8, 1.35, 0.42, 0.46], 0.35, new Color3(0.2, 0.7, 1.2));
  } else if (kind === "crate") {
    box([-0.4, 0.4, 0, 0.42, 0.3, 0.9], 0.3, new Color3(1, 0.75, 0.3));
  } else if (kind === "locker") {
    box([-0.4, 0.4, 0, 1.9, 0.4, 0.9], 0.3, new Color3(0.4, 0.8, 1));
  } else if (kind === "bench") {
    box([-1, 1, 0, 0.29, -0.95, -0.4], 0.4);
    box([-1, 1, 0.29, 0.42, -1.04, -0.3], 0.12);
  } else if (kind === "stairs") {
    const tread = Number(q.get("tread") ?? 0.357),
      riser = 0.179,
      count = 10,
      from = 2.2,
      top = from + tread * count,
      over = top + 1.8;
    // The slope the body rides on touches the front edge of every step.
    for (let i = 1; i < count; i++) {
      const shade = i % 2 ? 0.3 : 0.42,
        far = over + (count - i) * tread;
      const h = riser * i;
      box([-0.8, 0.8, 0, h, from + i * tread, from + (i + 1) * tread], shade);
      box([-0.8, 0.8, 0, h, far - tread, far], shade);
    }
    box([-0.8, 0.8, 0, riser * count, top, over], 0.36);
    const steps = (z: number) => {
      const fore = base.z - z;
      return Math.min(
        count,
        Math.max(0, Math.min(fore - from, over + count * tread - fore) / tread),
      );
    };
    return {
      slope: (z: number) => riser * steps(z),
      ground: (_: number, z: number) =>
        base.y + riser * Math.floor(steps(z) + 1e-6),
    };
  }
}

async function main() {
  packs();
  resize(q.get("hand"), q.get("handscale"));
  const construction = prefabConstructionDocument(
    doc,
    defaultPrefabComponentCatalog(),
  );
  let scene: Scene | undefined;
  const world = await createWorld(
    canvas,
    (text) => (document.getElementById("hud")!.textContent = text),
    {
      construction: {
        instanceId: construction.layout.id,
        documentJson: JSON.stringify(construction),
        deckId: "deck-0",
      },
      onScene: (s) => {
        scene = s;
        (window as unknown as { __crewScene?: Scene }).__crewScene = s;
      },
      onLoadError: (m) => (window.__crewError = m),
    },
  );
  const equip = (q.get("equip") ?? "").split(",").filter(Boolean);
  const state: SceneState = {
    heading: 0,
    x: 0,
    y: 0,
    localX: Number(q.get("x") ?? 0),
    localY: Number(q.get("y") ?? 0),
    interior: q.get("interior") !== "0",
    inspect: false,
    grid: false,
    sprinting: false,
    ...appearanceFor(equip, q.get("hand") ?? undefined),
  };
  // `line=bastion-iron`: a production line stands aboard, at work (#565).
  const design = lineDesign(q.get("line") ?? "");
  // Belts go by the clock, and a film draws slower than it plays: time passes with its steps only.
  let filmMs = Date.now();
  if (design) {
    Date.now = () => filmMs;
    const deckId = "deck-0";
    const [x, y] = design.origin;
    const place = { instanceId: construction.layout.id, deckId, x, y };
    const now = BigInt(Date.now()) * 1000n;
    state.constructionDeckId = deckId;
    state.factoryLines = [lineRow(design, place, now, q)];
  }
  // `cargo=small@12,-4;medium@12,-3,1;quarter@12,-4,0,1`: crates on the grid of the ship: size, plan
  // place, quarter turns, height, id (which gives it its colours).
  const crates = (rows: string) => ({
    constructionDeckId: "deck-0",
    shipCargoContainers: rows
      .split(";")
      .filter(Boolean)
      .map((one, i) => {
        const [size, at = ""] = one.split("@"),
          [x = 0, y = 0, quarterTurns = 0, baseZM = 0] = at
            .split(",")
            .map(Number);
        const id = at.split(",")[4] ?? `cargo-${i}`;
        const ids = { id, shipId: construction.layout.id };
        const sizeClass = size.includes("-") ? size : `cargo-crate-${size}`;
        return {
          ...{ ...ids, deckId: "deck-0", sizeClass, revision: 1n },
          ...{ x, y, quarterTurns, baseZM },
        };
      }),
  });
  if (q.get("cargo")) Object.assign(state, crates(q.get("cargo")!));
  // Other crates in the same picture: `await __cargo("small@12,-4")`.
  Object.assign(window, {
    async __cargo(rows: string) {
      Object.assign(state, crates(rows));
      const want = state.shipCargoContainers!.map(({ id }) => id).sort();
      for (let i = 0; i < 300; i++) {
        // What has gone is drawn on for a moment; a later turn removes it.
        world.update({ ...state });
        const got = scene!.meshes.filter(
          (m) => m.metadata?.shipCargoIds && m.isEnabled(),
        );
        const ids = got.flatMap((m) => m.metadata.shipCargoIds as string[]);
        if (ids.sort().join() === want.join()) return got.length;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw Error("Crates missing");
    },
  });
  world.update(state);
  // Review camera override (alpha,beta,radius[,tx,ty] in ship metres); window.__crewCam changes it live.
  const holder = window as unknown as { __crewCam?: number[] };
  holder.__crewCam = q.get("cam")?.split(",").map(Number);
  scene!.onBeforeRenderObservable.add(() => {
    const cam = holder.__crewCam;
    if (!cam || cam.length < 3 || !cam.every(Number.isFinite)) return;
    const c = scene!.activeCamera as unknown as {
      alpha: number;
      beta: number;
      radius: number;
      target: Vector3;
    } | null;
    if (!c || !("alpha" in c)) return;
    if (cam.length >= 5) c.target = new Vector3(cam[3], cam[5] ?? 1.0, -cam[4]);
    [c.alpha, c.beta, c.radius] = cam as [number, number, number];
  });
  if (q.get("clear") === "stage") {
    // Presentation review only: retain the original deck's floor index ranges and materials,
    // while hiding every fixture, label and wall. No simulation or collision state is changed.
    const prepared = new Set<AbstractMesh>();
    const floors = new Set<AbstractMesh>();
    /** Loads, what lies on the floor for them, and safety lines. */
    const stays = (m: AbstractMesh) => {
      if (m.metadata?.role === "review-stage") return true;
      if (/^eva-(tether|anchor)/.test(m.name)) return true;
      for (let node: Node | null = m; node; node = node.parent)
        if (/^(crew-load|ship-cargo|ground-item|remote-crew-)/.test(node.name))
          return true;
      return false;
    };
    document.getElementById("labels")!.style.display = "none";
    scene!.onBeforeRenderObservable.add(() => {
      const body = world.getCrewVisual()?.root;
      if (!body) return;
      for (const m of scene!.meshes) {
        if (m.isDescendantOf(body)) continue;
        if (!prepared.has(m)) {
          prepared.add(m);
          const ranges = (m.metadata?.roleRanges ?? []) as {
            role: string;
            first: number;
            count: number;
          }[];
          const floorRanges = ranges.filter((r) => r.role === "floor");
          if (floorRanges.length && m instanceof Mesh) {
            const indices = m.getIndices();
            if (indices) {
              m.setIndices(
                floorRanges.flatMap((r) =>
                  Array.from(indices.slice(r.first, r.first + r.count)),
                ),
              );
              floors.add(m);
            }
          } else if (m.metadata?.role === "floor") floors.add(m);
        }
        if (!floors.has(m) && !stays(m)) m.isVisible = false;
      }
    });
  } else if (q.get("clear") === "1") {
    // World-AABB segment test (ship structure is merged / thin-instanced, so ray picking misses it);
    // meshes that stay below the crew's shins (the deck) are never hidden.
    const hidden = new Set<AbstractMesh>();
    const crosses = (a: Vector3, b: Vector3, min: Vector3, max: Vector3) => {
      let t0 = 0,
        t1 = 1;
      for (const k of ["x", "y", "z"] as const) {
        const d = b[k] - a[k];
        if (Math.abs(d) < 1e-9) {
          if (a[k] < min[k] || a[k] > max[k]) return false;
          continue;
        }
        let u = (min[k] - a[k]) / d,
          v = (max[k] - a[k]) / d;
        if (u > v) [u, v] = [v, u];
        t0 = Math.max(t0, u);
        t1 = Math.min(t1, v);
        if (t0 > t1) return false;
      }
      return true;
    };
    scene!.onBeforeRenderObservable.add(() => {
      const camera = scene!.activeCamera;
      const body = scene!.getTransformNodeByName("crew-placement");
      if (!camera || !body) return;
      for (const m of hidden) m.isVisible = true;
      hidden.clear();
      const from = camera.globalPosition;
      const base = body.getAbsolutePosition();
      const toward = base.subtract(from);
      toward.y = 0;
      // stop 0.45 m short of the body axis so nothing touching the crew is hidden
      const stop = toward.normalize().scale(-0.45);
      for (const m of scene!.meshes) {
        if (!m.isVisible || !m.isEnabled() || m.isDescendantOf(body)) continue;
        const box = m.getBoundingInfo().boundingBox;
        if (box.maximumWorld.y < base.y + 0.3) continue;
        for (const h of [0.35, 0.9, 1.5])
          if (
            crosses(
              from,
              base.add(stop).addInPlaceFromFloats(0, h, 0),
              box.minimumWorld,
              box.maximumWorld,
            )
          ) {
            hidden.add(m);
            break;
          }
      }
      for (const m of hidden) m.isVisible = false;
    });
  }
  let stopJets: (() => void) | undefined;
  const crew = () =>
    world.getCrewVisual() as
      | (NonNullable<ReturnType<typeof world.getCrewVisual>> & {
          face: { setExpression(id: string | null): void };
          play(action: string): void;
          setMotionOverride(o: unknown): void;
          joints: Map<string, TransformNode>;
        })
      | undefined;
  // Harness walk: the target position runs ahead along +Y (ship fore) at `speed` m/s between
  // y = -range and +range, then snaps back; the game derives walking from displayed movement.
  let blows = 1n;
  let works = 0,
    working: string | undefined,
    passed: string | undefined;
  let lifts = 0,
    lifted: string | undefined,
    onFloor: string | undefined;
  /** The thing the arms take up or put down, as the server would report it on the deck. */
  let startedAt: { x: number; y: number } | undefined;
  let outsidePart = "";
  function layOnFloor(floor: RouteStep["floor"]) {
    const [kind, look = ""] = (floor?.load ?? "").split(":"),
      x = state.localX + (floor?.right ?? 0),
      y = state.localY + (floor?.ahead ?? 0.9),
      origin = prefabOrigin(doc),
      size = cargoContainerSpec(look),
      half = (n: number) => Math.round(n * 2) / 2;
    Object.assign(state, {
      constructionDeckId: "deck-0",
      shipCargoContainers:
        kind === "crate" && size
          ? [
              {
                ...{ id: "review", shipId: construction.layout.id },
                ...{ deckId: "deck-0", sizeClass: look, quarterTurns: 0 },
                x: half(origin[0] + y - size.footprintCellsX / 2),
                y: half(origin[1] - x - size.footprintCellsY / 2),
                revision: BigInt(++lifts),
              },
            ]
          : [],
      groundItems:
        kind === "item"
          ? [
              {
                ...{ id: "review", definitionId: look, reachable: true },
                // On the plates, as the server says it.
                ...{ localX: x, localY: y, elevationM: 0.1875 },
              },
            ]
          : [],
    });
    world.update({ ...state });
  }
  let walkSpeed = 0;
  const walkStart = state.localY;
  scene!.onBeforeRenderObservable.add(() => {
    if (!walkSpeed || frozen) return;
    const dt = scene!.getEngine().getDeltaTime() / 1000;
    state.localY += walkSpeed * Math.min(dt, 0.1);
    if (state.localY > walkStart + 3) state.localY = walkStart - 3;
    world.update({ ...state });
  });
  let lastMeshes = -1;
  let stableSince = 0;
  // Frame stepping for evidence strips: stop the game loop, then render with a constant 16 ms
  // animation step so strips sample the clips at even times whatever the SwiftShader frame rate.
  const engine = scene!.getEngine() as unknown as {
    _activeRenderLoops: (() => void)[];
    stopRenderLoop(): void;
    runRenderLoop(f: () => void): void;
    getDeltaTime(): number;
  };
  let frozen: (() => void)[] | undefined;
  const deltaTime = engine.getDeltaTime.bind(engine);
  // Frozen travel through the game's own frame function: accepted positions arrive at 20 Hz and
  // the deck smoothing, gait filter, facing and camera all run as they do in play.
  let accepted = 0;
  let follow: [number, number, number, number] | undefined;
  let stairs: ReturnType<typeof stage>;
  let inHand = q.get("hand") ?? undefined;
  let using: string | undefined;
  let uses = 0n;
  // The game sets the height of the body on every frame; the stairs of the stage come on top.
  scene!.onBeforeAnimationsObservable.add(() => {
    const body = crew()?.root;
    if (stairs && body) body.position.y += stairs.slope(body.position.z);
  });
  scene!.onBeforeRenderObservable.add(() => {
    const body = follow && crew()?.root;
    const c = scene!.activeCamera as unknown as {
      alpha: number;
      beta: number;
      radius: number;
      target: Vector3;
    } | null;
    if (!follow || !body || !c || !("alpha" in c)) return;
    const at = body.getAbsolutePosition();
    const raised = stairs?.slope(body.position.z) ?? 0;
    c.target = new Vector3(at.x, follow[3] + raised, at.z);
    [c.alpha, c.beta, c.radius] = follow;
  });
  window.__crew = {
    state,
    visual: crew,
    place(x, y) {
      Object.assign(state, { localX: x, localY: y });
      world.update({ ...state });
    },
    objectAt: (clientX, clientY) => world.shipObjectAt({ clientX, clientY }),
    freeze() {
      if (frozen) return;
      frozen = [...engine._activeRenderLoops];
      engine.stopRenderLoop();
      scene!.useConstantAnimationDeltaTime = true;
      engine.getDeltaTime = () => 16;
      const body = crew()?.root;
      if (body)
        stairs = stage(
          scene!,
          body.parent as TransformNode | null,
          body.position.clone(),
        );
    },
    advance(ms: number) {
      // While walking, keep the body (and the review camera) moving forward at the walk speed so
      // planted feet stay planted as in game; the frozen game loop no longer moves it.
      const body = crew()?.root;
      const cam = holder.__crewCam;
      for (let i = 0; i < Math.max(1, Math.round(ms / 16)); i++) {
        crew()?.update({
          moving: walkSpeed !== 0,
          seated: false,
          sprinting: !!state.sprinting,
          speed:
            walkSpeed / (state.sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS),
        });
        if (walkSpeed && body) {
          body.position.z -= walkSpeed * 0.016;
          if (cam && cam.length >= 5) cam[4] += walkSpeed * 0.016;
        }
        scene!.render();
      }
    },
    travel(ms, move, view, draw = true) {
      if (!frozen) throw Error("Freeze the review before stepping travel");
      follow = view;
      const step: RouteStep = typeof move === "number" ? { vy: move } : move;
      state.sprinting = !!step.sprinting;
      state.combat =
        step.aim === undefined
          ? undefined
          : { active: true, drawn: true, angle: step.aim, range: 8 };
      const pitch = step.pitch,
        aim = step.aim ?? 0;
      // Something else in the hand for this step.
      const hand = step.hand ?? q.get("hand") ?? undefined;
      if (hand !== inHand) {
        inHand = hand;
        Object.assign(state, appearanceFor(equip, hand));
        world.update({ ...state });
      }
      // Hands at work, given from the body: metres ahead, to its right, and over the floor.
      if (step.work?.kind !== working) {
        working = step.work?.kind;
        const { kind, ahead = 0.4, right = 0, height = 0.9 } = step.work ?? {};
        Object.assign(state, {
          work: kind && {
            kind: kind as CrewWorkKind,
            key: `review-${kind}-${++works}`,
            x: state.localX + right,
            y: state.localY + ahead,
            heightM: height,
          },
        });
        world.update({ ...state });
      }
      if (step.work?.thing !== passed) {
        passed = step.work?.thing;
        const thing = readPassing(passed, BigInt(++works));
        Object.assign(state, {
          work: state.work && { ...state.work, thing },
        });
        world.update({ ...state });
      }
      if (step.load !== lifted) {
        lifted = step.load;
        const [, kind, look, arms] =
          /^(crate|item):([^/]+)(?:[/](1))?$/.exec(lifted ?? "") ?? [];
        Object.assign(state, {
          load: kind && {
            ...{ kind, look, arms: arms ? 1 : 2, pace: 1 },
            key: `review-${++lifts}`,
          },
        });
        world.update({ ...state });
      }
      const floorKey = JSON.stringify(step.floor);
      if (floorKey !== onFloor) {
        onFloor = floorKey;
        layOnFloor(step.floor);
      }
      if (step.outside || state.eva) {
        const { line, hull } = step.outside ?? {},
          eva = step.motion?.eva as VoxelCrewEva | undefined;
        // Each part of a take starts where the body is then.
        const part = JSON.stringify(step.outside);
        if (part !== outsidePart || !startedAt)
          startedAt = { x: state.localX, y: state.localY };
        outsidePart = part;
        const at = (to: { ahead: number; right?: number }) => ({
          x: startedAt!.x + (to.right ?? 0),
          y: startedAt!.y + to.ahead,
        });
        const anchor = line && at(line);
        Object.assign(state, {
          selfCharacterId: "review",
          eva: step.outside &&
            eva && {
              ...{ ...eva, localHeading: 0, elevation: 0.5375 },
              hull: hull && at(hull),
            },
          evaTethers: anchor
            ? [
                {
                  sourceCharacterId: "review",
                  targetKind: "ship_anchor",
                  targetId: construction.layout.id,
                  mode: line.mode ?? "slack",
                  maxLengthM: 14,
                  anchor: { localX: anchor.x, localY: anchor.y },
                },
              ]
            : [],
        });
        if (!step.outside) startedAt = undefined;
        world.update({ ...state });
      }
      if (step.medkit !== using) {
        using = step.medkit;
        if (using) uses++;
        Object.assign(state, {
          selfCharacterId: "review",
          medkitUses: using
            ? [
                {
                  characterId: "review",
                  definitionId: using,
                  startedMicros: uses,
                  finishMicros:
                    uses +
                    BigInt({ "medkit-ampoule": 1, medkit: 2 }[using] ?? 3) *
                      1_000_000n,
                },
              ]
            : [],
        });
        world.update({ ...state });
      }
      // The same finished result the game receives for an accepted reload.
      if (step.reloads !== undefined)
        Object.assign(state, {
          selfCharacterId: "review",
          combatActions: [
            {
              characterId: "review",
              crewItemId: state.heldItem ?? null,
              mode: "beam",
              shotSequence: 0n,
              points: [],
              originX: 0,
              originY: 0,
              landX: 0,
              landY: 0,
              detonated: false,
              blastRadiusM: 0,
              reloadSequence: BigInt(step.reloads),
              stunSequence: 0n,
            },
          ],
        });
      const steps = Math.max(1, Math.round(ms / 16));
      for (let i = 0; i < steps; i++) {
        accepted += 16;
        filmMs += 16;
        while (accepted >= 50) {
          accepted -= 50;
          state.localX += (step.vx ?? 0) * 0.05;
          state.localY += (step.vy ?? 0) * 0.05;
          world.update({ ...state });
        }
        const at = crew()?.root.getAbsolutePosition();
        // The cursor lies on the deck, so a raised weapon needs its own point.
        const stepped = stairs &&
          q.get("steps") !== "off" && { ground: stairs.ground };
        // Outside, the game poses the body from what stands beside it; nothing overrides that.
        const { eva: _, ...own } = step.motion ?? {};
        const motion = step.outside ? own : step.motion;
        crew()?.setMotionOverride(
          pitch === undefined || !at
            ? stepped
              ? { ...motion, ...stepped }
              : motion
            : {
                ...motion,
                aimPoint: at.add(
                  new Vector3(
                    Math.sin(aim) * 6,
                    1.3 + Math.tan((pitch * Math.PI) / 180) * 6,
                    -Math.cos(aim) * 6,
                  ),
                ),
              },
        );
        // Advance everything on every step, but only pay for pixels on the frame being kept.
        const camera = scene!.activeCamera;
        const mask = camera?.layerMask ?? 0x0fffffff;
        if (camera && !(draw && i === steps - 1)) camera.layerMask = 0;
        for (const frame of frozen) frame();
        if (camera) camera.layerMask = mask;
      }
    },
    thaw() {
      scene!.useConstantAnimationDeltaTime = false;
      engine.getDeltaTime = deltaTime;
      for (const f of frozen ?? []) engine.runRenderLoop(f);
      frozen = undefined;
    },
    expression: (id) => crew()?.face.setExpression(id),
    play: (action) => crew()?.play(action),
    struck(fromDeg, item = "compact-carbine") {
      const side = (fromDeg * Math.PI) / 180,
        x = state.localX,
        y = state.localY;
      const row = (n: bigint) => ({
        characterId: item === "stun" ? "review" : "attacker",
        crewItemId: item === "stun" ? null : item,
        mode: item === "baton" ? "melee" : "beam",
        shotSequence: item === "stun" ? 0n : n,
        points: [[x, y, 1, 1.1]] as const,
        originX: x + Math.sin(side) * 4,
        originY: y + Math.cos(side) * 4,
        landX: 0,
        landY: 0,
        detonated: false,
        blastRadiusM: 0,
        reloadSequence: 0n,
        stunSequence: item === "stun" ? n : 0n,
      });
      // The first row of a body is only where it stood; the next one is the shot.
      for (const n of [blows, ++blows]) {
        Object.assign(state, {
          selfCharacterId: "review",
          combatActions: [row(n)],
        });
        world.update({ ...state });
      }
    },
    motion(o) {
      crew()?.setMotionOverride(o);
      const flying = o?.eva as VoxelCrewEva | undefined;
      const body = crew() as unknown as EvaCrewHandle | undefined;
      if (!flying || !body) return stopJets?.();
      // The game drives these from accepted flight; a posed review shows the same pods and flames.
      stopJets?.();
      const jets = createEvaBodyPresentation(scene!, body);
      const frame = scene!.onBeforeRenderObservable.add(() =>
        jets.update(flying, 1 / 60, { reducedMotion: true }),
      );
      stopJets = () => {
        scene!.onBeforeRenderObservable.remove(frame);
        jets.dispose();
        stopJets = undefined;
      };
    },
    walk(speed, sprint = false) {
      walkSpeed = speed;
      state.sprinting = sprint;
      if (!speed) {
        state.localY = walkStart;
        world.update({ ...state });
      }
    },
    scene: scene!,
    crowd(count, { walks = false, behind = false, apartM = 1.1 } = {}) {
      const uniforms = INVENTORY_DEFINITIONS.filter((d) =>
          d.id.startsWith("wardrobe-uniform-"),
        ),
        boots = "wardrobe-basic-deck-boots",
        packs = INVENTORY_DEFINITIONS.filter((d) => d.equipSlot === "back"),
        hands = ["compact-carbine", "compact-pistol", undefined];
      const people = Array.from({ length: count }, (_, i) => {
        const look = appearanceFor(
          [
            uniforms[i % uniforms.length]!.id,
            boots,
            ...(i % 2 ? [packs[i % packs.length]!.id] : []),
          ],
          hands[i % hands.length],
        );
        const wide = Math.ceil(Math.sqrt(count)),
          row = 1 + Math.floor(i / wide);
        return {
          ...{ id: `crowd-${i}`, name: `Person ${i + 1}`, connected: true },
          localX: state.localX + ((i % wide) - (wide - 1) / 2) * apartM,
          localY: state.localY + row * apartM * (behind ? -1 : 1),
          elevation: 0.1875,
          ...{ sprinting: false, seated: false, dead: false },
          ...{ aimActive: false, aimAngle: 0, shotSequence: 0n },
          appearance: look.crewAppearance!,
          heldItem: look.heldItem ?? null,
        };
      });
      let t = 0;
      const say = () => {
        t += 0.05;
        Object.assign(state, {
          crewmates: people.map((p, i) => ({
            ...p,
            localY: p.localY + (walks ? Math.sin(t * 1.2 + i) * 1.5 : 0),
          })),
        });
        world.update({ ...state });
      };
      say();
      // Every third picture, as often as the server says it.
      let n = 0;
      if (walks)
        scene!.onAfterRenderObservable.add(() => {
          if (++n % 3 === 0) say();
        });
    },
    settled() {
      const n = (this.metrics() as { crewMeshes: number }).crewMeshes;
      const now = performance.now();
      if (n !== lastMeshes) [lastMeshes, stableSince] = [n, now];
      return now - stableSince > 1500;
    },
    footTrace(seconds) {
      // Fixed-time rendered frames, measured in the ship frame. Count only consecutive contact
      // samples of the same foot: flight, contact switches and teleports are not stance slip.
      if (!frozen) throw Error("Freeze the review before measuring motion");
      const joints = crew()?.joints;
      const feet = ["foot.L", "foot.R"].map((n) => joints?.get(n));
      if (!feet[0] || !feet[1]) return Promise.resolve(null);
      const body = crew()!.root;
      const frameInv = (body.parent as TransformNode)
        .computeWorldMatrix(true)
        .clone()
        .invert();
      const samples: Vector3[][] = [];
      let supportErrorMax = 0;
      let footErrorMax = 0;
      for (let i = 0; i < Math.ceil(seconds / 0.016); i++) {
        this.advance(16);
        supportErrorMax = Math.max(supportErrorMax, crew()!.supportError);
        footErrorMax = Math.max(footErrorMax, crew()!.footError);
        samples.push(
          feet.map((f) =>
            Vector3.TransformCoordinates(
              f!.computeWorldMatrix(true).getTranslation(),
              frameInv,
            ),
          ),
        );
      }
      const ground = body.position.y + VOXEL_CREW_ANKLE_HEIGHT_M;
      const slips: number[] = [];
      const heights = samples.flatMap((p) => p.map((v) => v.y));
      for (let i = 1; i < samples.length; i++) {
        const [a, b] = [samples[i - 1], samples[i]];
        for (let k = 0; k < 2; k++) {
          if (Math.max(a[k].y, b[k].y) > ground + 0.012) continue;
          slips.push(Math.hypot(b[k].x - a[k].x, b[k].z - a[k].z) / 0.016);
        }
      }
      slips.sort((a, b) => a - b);
      return Promise.resolve({
        frames: samples.length,
        stepMs: 16,
        stanceSamples: slips.length,
        stanceSlipMedian: slips.length
          ? slips[Math.floor(slips.length / 2)]
          : null,
        lowestFootMin: Math.min(...heights) - body.position.y,
        lowestFootMax: Math.max(...heights) - body.position.y,
        supportErrorMax,
        footErrorMax,
        heldItem: state.heldItem,
        supportActive: crew()!.supportActive,
        layers: crew()!.layers,
      });
    },
    visor(open) {
      state.crewAppearance = { ...state.crewAppearance, visorOpen: open };
      world.update({ ...state });
    },
    dress(ids, hand) {
      Object.assign(state, appearanceFor(ids, hand));
      world.update({ ...state });
    },
    metrics() {
      const crewRoot = scene!.getTransformNodeByName("crew-placement");
      const meshes =
        crewRoot
          ?.getChildMeshes()
          .filter((m) => m.isEnabled() && m.isVisible) ?? [];
      return {
        crewMeshes: meshes.length,
        crewMaterials: new Set(meshes.map((m) => m.material?.uniqueId)).size,
        crewTriangles: meshes.reduce((n, m) => n + m.getTotalIndices() / 3, 0),
        names: meshes.map((m) => m.name),
        drawCalls: (
          scene!.getEngine() as unknown as { _drawCalls?: { current: number } }
        )._drawCalls?.current,
      };
    },
  };
  for (let i = 0; i < 40; i++)
    await new Promise((r) =>
      scene!.getEngine().onEndFrameObservable.addOnce(r),
    );
  window.__crewReady = true;
}

main().catch((e) => {
  console.error(e);
  window.__crewError = String(e?.stack ?? e);
  window.__crewReady = true;
});
