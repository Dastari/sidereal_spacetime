import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { crewItem } from "@sidereal/content/crew-items";
import { weaponFeel, weaponFeelId } from "@sidereal/content/weapon-feel";
import { createVoxelFxPlayer } from "../equipment/voxel-item-fx";
import { createLocalLightBudget } from "../local-light-budget";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CHARACTER_MAX_HEALTH } from "@sidereal/sim/combat-damage";
import { arenaOutfit, arenaOutfits, hasVisor } from "./arena-outfits";
import type { CharacterPreviewAppearance } from "../character-preview";
import { createArenaCrew } from "../crew-arena";
import { createCrewDisplay } from "../crew-displays";
import {
  fitPracticeOutfit,
  cover,
  dummies,
  nearestStore,
  stores,
  displays,
} from "./crew-arena";
import { createPractice, practiceItems, racks } from "./arena-practice";

type Actor = Awaited<ReturnType<typeof createArenaCrew>>;
type Point = { x: number; y: number };
type Stock = ReturnType<typeof createPractice>;
export type Reading = {
  hp: number[];
  supply: ReturnType<Stock["status"]>;
  near: number;
  count: number;
  notice: string;
  outfit: string;
  worn: string;
  /** The helmet has a visor that opens. */
  visor: boolean;
};
export function storeItems(store: (typeof stores)[number]) {
  if (!("index" in store)) return [];
  const list = racks[store.index];
  return store.model === "gear-rack"
    ? list.slice(0, 3)
    : list.slice(3).concat(store.index === 1 ? list.slice(-1) : []);
}
export function createRange(
  scene: Scene,
  initial: CharacterPreviewAppearance,
  report: (reading: Reading) => void,
) {
  let state = createPractice(dummies, cover);
  const suits = ["marine", "engineer", "uniform-medical"];
  let worn = "original";
  function layer(next: CharacterPreviewAppearance) {
    return {
      ...fitPracticeOutfit(next, arenaOutfit(worn, initial)),
      visorOpen: !!next.visorOpen,
    };
  }
  const mannequins: Actor[] = [];
  const props: NonNullable<Awaited<ReturnType<typeof createCrewDisplay>>>[] =
    [];
  let closed = false;
  const place = (index: number) => {
    const actor = mannequins[index];
    if (!actor) return;
    const { x, y } = displays[index];
    actor.setAppearance({
      ...fitPracticeOutfit(
        { skin: "#617382", hairStyle: "none" },
        arenaOutfit(suits[index], initial),
      ),
      equipmentItem: undefined,
    });
    actor.update({
      x,
      y: 0.1,
      z: -y,
      dt: 0,
      time: 0,
      speed: 0,
      yaw: Math.PI,
      travelYaw: Math.PI,
      sprinting: false,
      crouching: false,
      combat: false,
    });
  };
  const bars = dummies.map(({ x, y }) => {
    const mat = new StandardMaterial("target status", scene);
    mat.disableLighting = true;
    mat.emissiveColor = Color3.FromHexString("#74e5bd");
    const mesh = CreateBox(
      "target health",
      { width: 1, height: 0.065, depth: 0.08 },
      scene,
    );
    mesh.position.set(x, 2.05, -y);
    mesh.material = mat;
    return { mesh, mat, hp: CHARACTER_MAX_HEALTH };
  });
  const ready = Promise.allSettled([
    ...[...dummies, ...stores].map(async (s, i) => {
      const store = stores[i - dummies.length];
      const stock =
        store?.model === "gear-rack"
          ? storeItems(store).map((id) => practiceItems.get(id)!.crewItemId!)
          : [];
      const prop = await createCrewDisplay(
        scene,
        store?.model ?? "practice-dummy",
        s.x,
        -s.y,
        Math.PI,
        stock,
      );
      if (prop) props[i] = prop;
    }),
    ...suits.map(async (suit, index) => {
      mannequins[index] = await createArenaCrew(
        scene,
        arenaOutfit(suit, initial),
        { mannequin: true },
      );
      if (!closed) place(index);
    }),
  ]).then((results) => results.every((r) => r.status === "fulfilled"));
  let notice = "",
    until = 0,
    last = "",
    near = -1;
  function announce(text: string) {
    notice = text;
    until = performance.now() + 1650;
  }
  let lastPoll = -Infinity,
    lastNear = -1;
  const effectsRoot = new TransformNode("practice effects", scene);
  const effects = createVoxelFxPlayer(scene, effectsRoot, {
    maxLive: 48,
    maxIdle: 24,
  });
  const lights = createLocalLightBudget();
  return {
    ready,
    layer,
    wear(
      actor: Actor | undefined,
      look: CharacterPreviewAppearance,
      id: string,
    ) {
      if (!arenaOutfits.some((o) => o.id === id)) return;
      worn = id;
      actor?.setAppearance(layer(look));
    },
    advance(p: Point, dt: number, rate: number) {
      state.advanceTargets(dt, rate, p);
      return state.obstacles;
    },
    update(p: Point, id: string, time: number) {
      // Geometry follows every simulation step, independently of the slower
      // HUD readout and even if a display finishes loading while paused.
      state.targets.forEach(({ x, y }, i) => {
        const bar = bars[i];
        bar.mesh.position.set(x, 2.05, -y);
        props[i]?.root.position.set(x, state.hp[i] ? 0 : -1.65, -y);
        if (bar.hp !== state.hp[i]) {
          bar.hp = state.hp[i];
          bar.mesh.scaling.x = Math.max(0.04, bar.hp / CHARACTER_MAX_HEALTH);
          bar.mat.emissiveColor = Color3.FromHexString(
            bar.hp > CHARACTER_MAX_HEALTH / 2 ? "#74e5bd" : "#ff8758",
          );
        }
      });
      near = nearestStore(p.x, p.y);
      const store = stores[near];
      lights.update(effects.getLocalLightSources(scene.lightsEnabled), {
        focus: { x: p.x, y: 1.08, z: -p.y },
      });
      if (time - lastPoll < 50 && near === lastNear) return;
      lastPoll = time;
      lastNear = near;
      const reading: Reading = {
        hp: [...state.hp],
        near,
        supply: state.status(id, time),
        count: store?.model === "supply-crate" ? state.crates[store.index] : 0,
        notice: time < until ? notice : "",
        outfit: arenaOutfits.find((o) => o.id === suits[near])?.label ?? "",
        worn,
        visor: hasVisor(arenaOutfit(worn, initial)),
      };
      const stamp = JSON.stringify(reading);
      if (stamp === last) return;
      last = stamp;
      report(reading);
    },
    use(
      actor: Actor | undefined,
      p: Point,
      id: string,
      look: CharacterPreviewAppearance,
      mode: "use" | "supply",
      choose: (id: string) => void,
      choice?: string,
    ) {
      const i = nearestStore(p.x, p.y);
      const store = stores[i];
      if (!actor || !store || i !== near) return;
      if (!("index" in store)) {
        const old = worn;
        worn = suits[i];
        suits[i] = old;
        actor.setAppearance(layer(look));
        place(i);
        announce("Wearing " + arenaOutfits.find((o) => o.id === worn)!.label);
      } else if (store.model === "supply-crate" && mode === "supply") {
        announce(
          state.take(id, store.index)
            ? "Spare collected"
            : state.crates[store.index]
              ? "Choose compatible gear first"
              : "Crate empty",
        );
      } else {
        const ids = storeItems(store);
        const next = choice ?? ids[(ids.indexOf(id) + 1) % ids.length];
        if (ids.includes(next)) {
          choose(next);
          announce(practiceItems.get(next)!.name);
        }
      }
    },
    /** Whether the gun cannot take another shot before a reload. */
    spent(id: string, time: number) {
      const supply = state.status(id, time);
      return !!supply && supply.loaded < supply.shotCost;
    },
    reload(actor: Actor | undefined, id: string) {
      if (state.reload(id, performance.now())) actor?.reload();
      else announce("Check reserve and capacity");
    },
    fire(
      actor: Actor | undefined,
      p: Point,
      id: string,
      dir: Point,
      height: number,
    ) {
      if (!actor) return;
      const time = performance.now(),
        supply = state.status(id, time);
      if (!supply) return announce("Select range gear");
      const result = state.fire(id, time, p, dir);
      if (!result.length) {
        if (supply.loaded < supply.shotCost)
          announce(
            supply.reserve ? "R  ·  Reload" : "Collect a spare from the crate",
          );
        return;
      }
      const origin = actor.fire() ?? new Vector3(p.x, height + 1.08, -p.y);
      const item = crewItem(practiceItems.get(id)!.crewItemId!);
      effects.shot(
        item,
        {
          position: origin,
          follow: () => actor.muzzle(item.id),
          direction: new Vector3(dir.x, 0, -dir.y).normalize(),
        },
        result.map(({ x, y, struck, target }) => ({
          end: new Vector3(x, 1.08, -y),
          struck,
          deckY: height,
          surface: target === undefined ? "structure" : "body",
        })),
        { shooterId: "trainee", definitionId: id, eject: actor.eject },
      );
      const profile = weaponFeelId(item, id);
      if (profile) actor.recoil(weaponFeel(profile));
      const hit = result.find((r) => r.target !== undefined);
      if (hit?.target !== undefined)
        announce(
          "Target " +
            (hit.target + 1) +
            "   ·   " +
            result.reduce((sum, r) => sum + r.damage, 0) +
            " damage",
        );
      else announce("Miss");
    },
    reset(full: boolean, p: Point) {
      if (full) state = createPractice(dummies, cover);
      else state.resetTargets();
      announce(full ? "Range restocked" : "Targets reset");
      return state.clearTargets(p);
    },
    dispose() {
      closed = true;
      lights.dispose();
      effects.dispose();
      effectsRoot.dispose();
      for (const actor of mannequins) actor?.dispose();
      for (const prop of props) prop?.dispose();
    },
  };
}
