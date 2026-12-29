/**
 * Fires, extinguishers and what they leave (#3000) aboard a ship, in the game's own renderer. No server
 * and no sign-in; time only passes when it is told to. For asset-sheet-capture.mjs:
 *   window.__fire.show({ at, angle, hand, rows, zoom, cam, mates, models, forMs })
 *   window.__fire.step(ms, take) plays on without waiting, for a film
 * ?ship= ?w= ?h= ?still=1 (less motion)
 */
import type { SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { BodyLampKind } from "@sidereal/content/body-lamps";
import type { FireSceneRow } from "@sidereal/sim/ship-fire";
import { extinguisherParts } from "../../packages/render/src/crew/extinguisher-hold";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

const q = new URLSearchParams(location.search);
let clock = 1000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}

interface Body {
  at: [x: number, y: number];
  /** Where they look and aim: 0 ahead in the ship, clockwise. */
  angle?: number;
  /** An item of the inventory, with a look after `~` for a gun. */
  hand?: string;
  lamps?: BodyLampKind[];
  /** Is not aiming. */
  rests?: boolean;
  moving?: boolean;
  work?: unknown;
  /** Another body, face or people: parts of the appearance. */
  who?: object;
  /** In plain clothes, not in a suit. */
  plain?: boolean;
}
interface Take extends Body {
  /** `out` is a ship without power. */
  power?: "normal" | "out";
  zoom?: number;
  /** Look at a place from an angle: turn, tilt and distance. */
  cam?: { at: [number, number]; up?: number; view: [number, number, number] };
  mates?: Body[];
  settleMs?: number;
  rows?: Partial<FireSceneRow>[];
  /** Files to stand at a place: metres in the ship, height, turn in radians. */
  models?: {
    file: string;
    at: [number, number];
    up?: number;
    turn?: number;
    /** An extinguisher stands upright, with so much in it. */
    fill?: number;
    broken?: boolean;
  }[];
  /** Time that passes before the picture, once everything is there. */
  forMs?: number;
  /** Only the people, what they hold and `models`: nothing stands in the way. */
  bare?: boolean;
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { characterEquipmentFromInventory, INVENTORY_DEFINITIONS } =
    await import("@sidereal/content/inventory");
  const { prefabConstructionDocument } =
    await import("@sidereal/sim/prefab-construction");
  const { prefabById } = await import("@sidereal/content/prefabs");
  const { defaultPrefabComponentCatalog } =
    await import("@sidereal/content/ship-prefab-catalog");
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = Number(q.get("w") ?? 960);
  canvas.height = Number(q.get("h") ?? 540);
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px;display:block`;
  const built = prefabConstructionDocument(
    prefabById(q.get("ship") ?? "fed.m.wayfarer-plan")!,
    defaultPrefabComponentCatalog(),
  )!;
  let scene: Scene | undefined,
    zooming = false,
    zoomed = 1,
    cam: Take["cam"],
    failed = "",
    rows: FireSceneRow[] = [];
  const pump = setInterval(() => tick(16), 4);
  const world = await createWorld(canvas, () => {}, {
    construction: {
      instanceId: built.layout.id,
      documentJson: JSON.stringify(built),
      deckId: "deck-0",
    },
    blocksCameraInput: () => !zooming,
    onLoadError: (m) => (failed = m),
    onScene: (s) => (scene = s),
    sharedWorld: { bodies: () => [], fireScene: () => rows } as never,
  });
  clearInterval(pump);
  if (failed) throw Error(failed);
  scene!.onBeforeRenderObservable.add(() => {
    const camera = scene!.activeCamera as ArcRotateCamera | null;
    if (!cam || !camera || !("alpha" in camera)) return;
    [camera.alpha, camera.beta, camera.radius] = cam.view;
    camera.target.set(cam.at[0], cam.up ?? 1, -cam.at[1]);
  });
  const worn = characterEquipmentFromInventory(
    ["helmet", "chest", "legs", "boots", "gloves", "belt"].map((part) => ({
      definitionId: `crew-marine-${part}`,
      equipmentSlot: INVENTORY_DEFINITIONS.find(
        (d) => d.id === `crew-marine-${part}`,
      )?.equipSlot,
    })) as never,
  );
  const held = (hand = "") =>
    INVENTORY_DEFINITIONS.find((d) => d.id === hand.split("~")[0]);
  const dressed = ({ lamps = [], hand, who, plain }: Body) => ({
    crewAppearance: {
      bodyType: "male",
      weapon: held(hand)?.pose ?? "none",
      ...(!plain && { equippedComponents: worn }),
      ...who,
      ...(lamps.length && { lamps }),
    } as never,
    heldItem: hand ?? null,
  });
  function zoomTo(part: number) {
    zooming = true;
    for (let left = Math.log(part / zoomed) * 1000; Math.abs(left) > 1;) {
      const deltaY = Math.max(-300, Math.min(300, left));
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      left -= deltaY;
    }
    zoomed = part;
    zooming = false;
  }
  const stateOf = (t: Take): SceneState => ({
    ...{ heading: 0, x: 0, y: 0, localX: t.at[0], localY: t.at[1] },
    ...{ interior: true, inspect: false, grid: false },
    ...{ sprinting: false, seated: false, selfCharacterId: "self" },
    ...{ work: t.work as never, reducedMotion: q.has("still") },
    ...dressed(t),
    combat: {
      drawn: !!t.hand && !t.rests,
      active: !!t.hand && !t.rests,
      angle: t.angle ?? 0,
      range: 30,
    } as SceneState["combat"],
    constructionDeckId: "deck-0",
    shipSystems: {
      shipId: "review",
      revision: 1n,
      lights: t.power ?? "normal",
    },
    crewmates: (t.mates ?? []).map((m, i) => {
      const { crewAppearance, heldItem } = dressed(m);
      return {
        ...{ id: `mate-${i}`, name: "", localX: m.at[0], localY: m.at[1] },
        ...{ elevation: 0, connected: true, sprinting: false, seated: false },
        ...{
          dead: false,
          aimActive: !!m.hand && !m.rests,
          aimAngle: m.angle ?? 0,
          work: m.work,
        },
        ...{ shotSequence: 0n, appearance: crewAppearance, heldItem },
      };
    }) as never,
  });
  const stood = new Map<string, TransformNode>();
  async function stand(models: Take["models"] = []) {
    for (const node of stood.values()) node.setEnabled(false);
    for (const { file, at, up = 0, turn = 0, fill, broken } of models) {
      const key = file + at;
      let node = stood.get(key);
      if (!node) {
        node = new TransformNode(key, scene!);
        const got = await SceneLoader.LoadAssetContainerAsync(
          "/assets/",
          file,
          scene!,
        );
        got.addAllToScene();
        const upright = new TransformNode("upright", scene!);
        upright.parent = node;
        for (const root of got.rootNodes) root.parent = upright;
        if (fill !== undefined) {
          upright.rotation.x = -Math.PI / 2;
          extinguisherParts(upright).fill(fill, broken);
        }
        stood.set(key, node);
      }
      node.setEnabled(true);
      node.position.set(at[0], up + 0.02, -at[1]);
      node.rotation.y = turn;
    }
  }
  /** Hides the ship, or shows it again. */
  function strip(bare = false) {
    for (const mesh of scene!.meshes) {
      let own = false;
      for (let n = mesh.parent; n && !own; n = n.parent)
        own = stood.has(n.name) || /crew|room-fire|avatar|prop\./i.test(n.name);
      if (bare && !own && mesh.isVisible) {
        mesh.isVisible = false;
        hidden.add(mesh);
      }
    }
    if (bare) return;
    for (const mesh of hidden) mesh.isVisible = true;
    hidden.clear();
  }
  const hidden = new Set<Scene["meshes"][number]>();
  const burn = (t: Take) =>
    (rows = (t.rows ?? []).map((row, i) => ({
      ...{ id: `${row.kind}-${i}`, kind: "fire", roomId: "", stationId: "" },
      ...{ shipId: built.layout.id, deckId: "deck-0", characterId: "" },
      ...{ x: 0, y: 0, dx: 0, dy: 1, strength: 1 },
      ...row,
    })));
  const lamps = {
    world,
    /** One picture this much later, drawn to its end. */
    async step(ms: number, t: Take) {
      cam = t.cam;
      burn(t);
      world.update(stateOf(t));
      tick(ms);
      await scene!.getEngine().readPixels(0, 0, 1, 1);
      return true;
    },
    scene: () => scene!,
    async show(t: Take) {
      cam = t.cam;
      burn(t);
      await stand(t.models);
      zoomTo(t.zoom ?? 1);
      const from = Date.now(),
        engine = scene!.getEngine(),
        people = () =>
          scene!.meshes.filter((m) => m.metadata?.role === "crew").length;
      // Software draws slowly: small until the end.
      engine.setSize(160, 90);
      const late = () => Date.now() - from;
      let drawn = 0;
      // One frame, drawn to its end: software falls behind without it.
      const draw = async (ms = 33) => {
        world.update(stateOf(t));
        tick(ms);
        await engine.readPixels(0, 0, 1, 1);
        Object.assign(window, { __drawn: [++drawn, late(), people()] });
      };
      strip(t.bare);
      // Models and shaders arrive in real time.
      do {
        await draw();
        await new Promise((r) => setTimeout(r, 200));
      } while (
        late() < (t.settleMs ?? 9000) ||
        (people() < 1 && late() < 90_000)
      );
      for (let i = 0; i < (t.forMs ?? 800) / 90; i++) await draw(90);
      if (t.bare) strip(true);
      engine.setSize(canvas.clientWidth, canvas.clientHeight);
      for (let i = 0; i < 2; i++) await draw();
      // The page is pictured later; what was drawn last must still be there.
      await new Promise((r) => setTimeout(r, 50));
      return [people(), late()];
    },
  };
  Object.assign(window, { __fire: lamps, __ready: true });
}
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
