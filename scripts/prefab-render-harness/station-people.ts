/**
 * Review page for the people of a station (#877): the game's own renderer on
 * Keystone with a player who walks a given way. No server, no sign-in, and a
 * clock of its own, so that a film is the same at every speed of the machine.
 *   window.__people.go({ at, zoom }) puts the player somewhere
 *   window.__people.step(ms, { at, speed, busy, sold }) one frame
 *   window.__people.costs() what a frame takes now
 */
import type { SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import type { CanvasUI as CanvasUIType } from "../../packages/canvas-ui/src/toolkit";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow-condensed/600.css";

let clock = 1000;
const waiting: FrameRequestCallback[] = [];
const wall = performance.now.bind(performance);
performance.now = () => clock;
/** Chance is the same in every run, so parts of a film fit together. */
let dice = 1;
Math.random = () => {
  dice = Math.imul(dice ^ (dice >>> 15), 0x2c1b3c6d) + 0x6d2b79f5;
  return ((dice ^ (dice >>> 13)) >>> 0) / 0x100000000;
};
/** The clock that everybody on a station shares goes with it. */
let shared = Date.UTC(2026, 11, 24, 9);
Date.now = () => shared + clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}

interface Moment {
  at?: [x: number, y: number];
  /** A window of the interface is open. */
  busy?: boolean;
  quiet?: boolean;
  /** Everybody stays still, as before #877: to compare what it costs. */
  reducedMotion?: boolean;
  /** Units left on the shelves, as the server tells them. */
  stock?: { shopId: string; definitionId: string; left: number }[];
  /** What the player bought last, once the server has said yes. */
  purchase?: SceneState["shopPurchase"];
  /** Other players, in the same clothes as the own one. */
  mates?: SceneState["crewmates"];
  /** Doors that stand open; all others are shut. With it `mates` are sent by the server's own rule:
   * those in rooms in sight, and a little ahead of it (#1841). */
  open?: readonly string[];
  /** Where something happened, for the alarm (#879). */
  alarm?: SceneState["stationAlarm"];
}
/** A camera of the film, on the deck: where it looks, and from where. */
interface Shot {
  at: [x: number, y: number];
  up?: number;
  alpha?: number;
  beta?: number;
  radius: number;
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { CanvasUI } = await import("../../packages/canvas-ui/src/toolkit");
  const { sceneSurface } =
    await import("../../packages/canvas-ui/src/scene-surface");
  const { characterEquipmentFromInventory, inventoryDefinition } =
    await import("@sidereal/content/inventory");
  const { KEYSTONE_PLAN } = await import("@sidereal/content/station-plan");
  const { STATION_SEND_SIGHT_M, visibleStationRooms } =
    await import("@sidereal/sim/station-visibility");
  const { stationDeckId, stationStructure } =
    await import("@sidereal/sim/station-structure");

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const size = [canvas.width, canvas.height] as const;
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px`;
  const pump = setInterval(() => tick(16), 4);
  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  let ui: InstanceType<typeof CanvasUI> | undefined,
    scene: Scene | undefined,
    zooming = false,
    zoomed = 1,
    shot: Shot | undefined,
    failed = "";
  const world = await createWorld(canvas, () => {}, {
    station: {
      id: "review",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    },
    blocksCameraInput: () => !zooming,
    onFrameCamera(camera) {
      if (!shot) return;
      const { at, up = 1.2, alpha, beta, radius } = shot;
      camera.target.set(
        at[0],
        station.decks.get(now.deck)!.elevationM + up,
        -at[1],
      );
      if (alpha !== undefined) camera.alpha = alpha;
      if (beta !== undefined) camera.beta = beta;
      camera.radius = radius;
    },
    onLoadError: (m) => (failed = m),
    onScene: (s) => {
      scene = s;
      ui = new CanvasUI(canvas, sceneSurface(s));
    },
  });
  if (failed) throw Error(failed);
  const { sampleShop } =
    await import("../../packages/canvas-ui/src/shop-gallery");
  const { createShopWindow } =
    await import("../../packages/canvas-ui/src/shop-window");
  const { drawSpeechBubble } =
    await import("../../packages/canvas-ui/src/speech-bubble");
  /** What the film shows on top: the bubbles, and a shop's window. */
  let above: ((ui: CanvasUIType) => void) | undefined;
  ui!.draw = () => {
    for (const bubble of now.busy ? [] : world.speech())
      drawSpeechBubble(ui!, bubble, {
        bounds: { x: 0, y: 0, w: ui!.width, h: ui!.height },
      });
    above?.(ui!);
    // The game always shows something. This browser keeps the last picture of a
    // layer that has nothing at all on it.
    ui!.ctx.fillStyle = "rgba(0, 0, 0, 0.01)";
    ui!.ctx.fillRect(0, 0, 1, 1);
  };
  const worn = characterEquipmentFromInventory(
    ["chest", "legs", "boots", "gloves", "belt"].map((part) => {
      const definitionId = `crew-marine-${part}`;
      return {
        definitionId,
        equipmentSlot: inventoryDefinition(definitionId)?.equipSlot,
      };
    }) as never,
  );
  const now: Moment & { deck: number } = { at: [0, 0], deck: 2 };
  const doors = new Map<
    string,
    NonNullable<SceneState["stationWays"]>["doors"][number]
  >();
  const push = () => {
    const [x, y] = now.at!,
      open = now.open && new Set(now.open);
    for (const wayId of new Set([...doors.keys(), ...(open ?? [])]))
      if (doors.get(wayId)?.open !== open?.has(wayId))
        doors.set(wayId, {
          ...{
            wayId,
            open: !!open?.has(wayId),
            fromOpen: open?.has(wayId) ? 0 : 1,
          },
          ...{ sinceMicros: BigInt(Math.round(Date.now() * 1000)) },
          ...{ locked: false, refused: false },
        });
    const look = {
      bodyType: "male",
      weapon: "none",
      equippedComponents: worn,
    } as never;
    const mates = now.mates?.map((mate) => ({ ...mate, appearance: look }));
    const rooms =
      open &&
      visibleStationRooms(station, now.deck, x, y, open, STATION_SEND_SIGHT_M);
    world.update({
      heading: 0,
      x: 0,
      y: 0,
      localX: x,
      localY: y,
      interior: true,
      inspect: false,
      grid: false,
      sprinting: false,
      seated: false,
      selfCharacterId: "self",
      heldItem: null,
      crewAppearance: look,
      constructionDeckId: stationDeckId("review", now.deck),
      constructionSupportElevation: station.decks.get(now.deck)!.elevationM,
      reducedMotion: now.reducedMotion,
      shopStock: now.stock,
      shopPurchase: now.purchase ?? { shopId: "", count: 0 },
      stationTalk: { busy: now.busy, quiet: now.quiet },
      crewmates: rooms
        ? mates?.filter(({ localX, localY }) =>
            rooms.has(station.roomAt(now.deck, localX, localY)?.id ?? ""),
          )
        : mates,
      stationWays: open && {
        ...{ visit: "review", deck: now.deck },
        ...{ doors: [...doors.values()], lifts: [], gates: [] },
      },
      stationAlarm: now.alarm,
    });
  };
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
  const breath = () => new Promise((done) => setTimeout(done, 5));
  const people = {
    scene: () => scene!,
    ui: () => ui!,
    world,
    /** The player stands here, and everything around is loaded and calm. The
     * clock stands still for it, so everybody starts the same in every run. */
    async go(
      {
        zoom = 1,
        deck = 2,
        people = 1,
        posts = [],
        sharedMs,
        ...next
      }: Moment & {
        zoom?: number;
        deck?: number;
        /** So many must be awake. */
        people?: number;
        /** And these, of station-posts.ts, must be in their places. */
        posts?: string[];
        /** The shared clock when it is calm, for talks that begin by it. */
        sharedMs?: number;
      },
      wallMs = 8000,
      calm = 60,
    ) {
      clock = 1e5;
      tick(0);
      Object.assign(now, next, { deck });
      push();
      tick(0);
      zoomTo(zoom);
      // Until the people near by are awake, however slow it loads.
      const awake = () =>
        scene!.meshes.filter(({ name }) => name === "station-person:lit")
          .length >= people &&
        posts.every((id) =>
          scene!.getTransformNodeByName(`station-post:${id}`),
        );
      for (
        const from = wall();
        wall() - from < wallMs || (!awake() && wall() - from < 150_000);
      ) {
        tick(0);
        await breath();
      }
      dice = 1;
      if (sharedMs !== undefined) shared = sharedMs - clock - calm * 33;
      for (let i = 0; i < calm; i++) tick(33);
    },
    shot: (next?: Shot) => (shot = next),
    /** The real window of a shop, with goods and money of its own. */
    shop(shopId: string, definitionId?: string) {
      const sample = sampleShop(ui!, shopId),
        window = createShopWindow(sample.view, sample.actions, {
          definitionId,
        });
      return {
        show: () => (above = (ui) => window.draw(ui)),
        hide: () => (above = undefined),
        buy() {
          const good = sample
            .view()
            .goods.find((g) => g.definition.id === definitionId)!;
          sample.actions.buy(definitionId!, 1, good.price, good.quality);
        },
      };
    },
    say: () => world.speech(),
    above: (draw: typeof above) => (above = draw),
    /** One frame, and its picture when asked for. */
    async step(ms: number, next: Moment = {}, picture = true) {
      Object.assign(now, next);
      push();
      // Between two pictures nobody looks: software would draw them slowly.
      const [w, h] = picture ? size : [160, 90],
        engine = scene!.getEngine();
      if (engine.getRenderWidth() !== w) engine.setSize(w, h);
      ui!.invalidate();
      tick(ms);
      const url = picture ? canvas.toDataURL("image/jpeg", 0.95) : "";
      // Files that were asked for may arrive.
      await breath();
      return url;
    },
    /** Middle time of a frame on the processor, and what it draws. The picture
     * is made very small for it: here software does the graphics card's work. */
    costs(frames = 60) {
      const engine = scene!.getEngine() as unknown as {
          setSize(w: number, h: number): void;
          _drawCalls: { current: number };
        },
        [width, height] = size,
        took: number[] = [];
      engine.setSize(160, 90);
      let draws = 0;
      for (let i = 0; i < frames + 5; i++) {
        const from = wall(),
          before = engine._drawCalls.current;
        tick(16);
        draws = engine._drawCalls.current - before;
        if (i >= 5) took.push(wall() - from);
      }
      engine.setSize(width, height);
      took.sort((a, b) => a - b);
      const active = scene!.getActiveMeshes(),
        names = active.data.slice(0, active.length).map((m) => m.name);
      return {
        frameMs: took[frames >> 1],
        best: took[frames >> 3],
        draws,
        meshes: active.length,
        people: names.filter((n) => /shop-keeper|station-person/.test(n))
          .length,
        geometries: scene!.geometries.length,
        materials: scene!.materials.length,
        nodes: scene!.transformNodes.length,
        heapMb: Math.round(
          (performance as unknown as { memory: { usedJSHeapSize: number } })
            .memory.usedJSHeapSize / 1e6,
        ),
      };
    },
  };
  clearInterval(pump);
  Object.assign(window, { __people: people, __ready: true });
}
main().catch((error) => {
  console.error(error);
  Object.assign(window, { __error: String(error?.stack ?? error) });
});
