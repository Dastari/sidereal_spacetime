import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CHARACTER_COMPONENT_SETS } from "@sidereal/content/character-components";
import type { CharacterPreviewAppearance } from "@sidereal/render/character-preview";
import { createArenaCrew } from "@sidereal/render/crew-arena";
import { createCrewDisplay } from "@sidereal/render/crew-displays";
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
};
const practiceSuit = (
  outfit: "marine" | "engineer" | "medic",
): CharacterPreviewAppearance => ({
  outfit,
  equippedComponents:
    outfit === "medic"
      ? { uniform: "wardrobe-uniform-medical" }
      : CHARACTER_COMPONENT_SETS[outfit],
  civilianBase: true,
});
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
  const suits = [
    practiceSuit("marine"),
    practiceSuit("engineer"),
    practiceSuit("medic"),
  ];
  let worn: CharacterPreviewAppearance = initial;
  function layer(next: CharacterPreviewAppearance) {
    return fitPracticeOutfit(next, worn);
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
        suits[index],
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
    return { mesh, mat };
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
      mannequins[index] = await createArenaCrew(scene, suit);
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
  const lines = new Map<ReturnType<typeof CreateLines>, number>();
  return {
    ready,
    layer,
    update(p: Point, id: string, time: number) {
      near = nearestStore(p.x, p.y);
      const store = stores[near];
      for (const [l, expiry] of lines)
        if (time > expiry) {
          l.dispose();
          lines.delete(l);
        }
      if (time - lastPoll < 50 && near === lastNear) return;
      lastPoll = time;
      lastNear = near;
      const reading: Reading = {
        hp: [...state.hp],
        near,
        supply: state.status(id, time),
        count: store?.model === "supply-crate" ? state.crates[store.index] : 0,
        notice: time < until ? notice : "",
        outfit: suits[near]?.outfit ?? "Custom",
      };
      const stamp = JSON.stringify(reading);
      if (stamp === last) return;
      last = stamp;
      report(reading);
      bars.forEach(({ mesh, mat }, i) => {
        const health = state.hp[i] / 100;
        mesh.scaling.x = Math.max(0.04, health);
        mat.emissiveColor = Color3.FromHexString(
          health > 0.5 ? "#74e5bd" : "#ff8758",
        );
        props[i]?.root.position.set(
          dummies[i].x,
          health ? 0 : -1.65,
          -dummies[i].y,
        );
      });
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
        announce("Wearing " + (worn.outfit ?? "custom outfit"));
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
      for (const hit of result) {
        const line = CreateLines(
          "practice trace",
          { points: [origin, new Vector3(hit.x, 1.08, -hit.y)] },
          scene,
        );
        line.color = Color3.FromHexString(
          supply.supply === "ammo" ? "#ffc970" : "#56efff",
        );
        lines.set(line, time + 105);
      }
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
    reset(full: boolean) {
      if (full) state = createPractice(dummies, cover);
      else state.resetTargets();
      announce(full ? "Range restocked" : "Targets reset");
    },
    dispose() {
      closed = true;
      for (const actor of mannequins) actor?.dispose();
      for (const prop of props) prop?.dispose();
    },
  };
}
