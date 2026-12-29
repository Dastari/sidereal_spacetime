/**
 * The inspect card and the tooltip of a piece aboard a ship, made by the code of the game: the
 * renderer, the canvas UI, the names and the actions. No account and no database.
 *
 * Query: ?prefab=<id>&object=<id without "prefab:">&at=<x>,<y> (crew, metres of the plan)
 *   &cam=alpha,beta,radius[,x,y] holds the camera (x, y: metres of the plan). Every storage piece has a container in reach
 *   while the crew stands within 2.5 m of it.
 *   &guns=<item>,<item>,... hangs these in the gun lockers, one after another and again from
 *   the first; an empty name leaves a place empty.
 * &view=flight shows the ship from outside, with the parts of its hull and roof.
 * window.__inspect.sheet(ids?) answers a PNG with the previews of these pieces, or of every
 * different piece aboard.
 */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createGameUI, type GameUIState } from "@sidereal/canvas-ui";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createWorld, type SceneState } from "@sidereal/render";
import { GUN_LOCKER_DESIGN, GUN_LOCKER_HOOKS } from "@sidereal/sim/gun-locker";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  containerSelectionForShip,
  placedName,
  storageObjectDetails,
} from "../../apps/client/src/container-selection";
import { readObjectTip } from "../../apps/client/src/object-tip";
import { prefabObjectDetails } from "../../apps/client/src/prefab-objects";
import { shipTips } from "../../apps/client/src/ship-tips";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow-condensed/600.css";

const canvas = document.createElement("canvas");
canvas.style.cssText =
  "position:fixed;inset:0;width:100%;height:100%;display:block";
canvas.tabIndex = 0;
document.body.style.margin = "0";
document.body.appendChild(canvas);
const query = new URLSearchParams(location.search),
  doc = prefabById(query.get("prefab") ?? "fed.l.bastion-plan")!,
  catalog = defaultPrefabComponentCatalog(),
  definition = prefabConstructionDocument(doc, catalog),
  shipId = definition.layout.id,
  deckId = definition.layout.decks[0].id,
  objects = prefabShipObjects(doc, catalog),
  [x, y] = prefabToShipMetres(doc)(
    (query.get("at") ?? "0,0").split(",").map(Number) as [number, number],
  ),
  outside = query.get("view") === "flight",
  cam = query.get("cam")?.split(",").map(Number);
if (cam && cam.length >= 5)
  cam.splice(3, 2, ...prefabToShipMetres(doc)([cam[3], cam[4]]));
let selected = query.has("object")
    ? `prefab:${query.get("object")}`
    : undefined,
  scene!: Scene,
  gui: ReturnType<typeof createGameUI> | undefined;
const ship = { doc, catalog, furnishings: {} };
const containers = prefabCargoSockets(doc, 0, catalog)
  .filter(({ centreM }) => Math.hypot(centreM[0] - x, centreM[1] - y) < 2.5)
  .map(({ key }, i) => ({
    id: `box-${i}`,
    kind: "grid",
    name: "Storage locker",
    placedObjectId: `${shipId}:${deckId}:${key}`,
    placementId: `${shipId}:${deckId}:${key}`,
  }))
  // As the server names every one of them; the window of the contents shows this name.
  .map((row) => ({ ...row, name: placedName(row) }));
const details = (id: string) => {
  const found = prefabObjectDetails(
    id,
    doc,
    catalog,
    "passenger",
    {},
    {
      localX: x,
      localY: y,
    },
  );
  return (
    found &&
    storageObjectDetails(
      found,
      containerSelectionForShip(id, containers, {
        instanceId: shipId,
        deckId,
        ship,
      }),
    )
  );
};
const tips = shipTips({
  at: { x, y },
  ship,
  place: `${shipId}:${deckId}:`,
  interactions: [],
  shipId,
  containers,
  cargo: [],
  ground: [],
  machines: [],
  details,
});
const tip = () =>
  readObjectTip({
    near: tips.near,
    object: tips.object,
    actor: { pose: "standing", dead: false },
    at: { x, y },
    facing: 0,
    selected,
  });
const ui = (): GameUIState => ({
  status: "ready",
  error: "",
  modelStatus: "",
  hasActor: true,
  connected: true,
  actorName: "Illustrative character",
  shipName: doc.name,
  seated: false,
  interior: !outside,
  receipts: 0,
  pending: false,
  vistaId: "frontier",
  reducedMotion: false,
  reducedFlash: false,
  destinations: [],
  objectDetails: selected ? details(selected) : undefined,
});
const nothing = () => {};
/** Hangs these in the gun lockers of the ship, three in each. */
const hang = (guns: readonly string[]) =>
    prefabCargoSockets(doc, 0, catalog)
      .filter(({ designId }) => designId === GUN_LOCKER_DESIGN)
      .flatMap(({ key }, i) =>
        GUN_LOCKER_HOOKS.map((slotId, j) => ({
          rackId: `${shipId}:${deckId}:${key}`,
          slotId,
          definitionId: guns[(i * 3 + j) % guns.length]!,
        })),
      )
      .filter((row) => row.definitionId),
  guns = query.get("guns");
const state: SceneState = {
  heading: 0,
  x: 0,
  y: 0,
  localX: x,
  localY: y,
  interior: !outside,
  inspect: false,
  grid: false,
  selectedObject: selected,
  constructionDeckId: deckId,
  rackSlots: guns === null ? undefined : hang(guns.split(",")),
};
const world = await createWorld(canvas, nothing, {
  construction: {
    instanceId: shipId,
    documentJson: JSON.stringify(definition),
    deckId,
  },
  onScene(value) {
    scene = value;
    gui = createGameUI(
      canvas,
      scene,
      ui(),
      {
        view: nothing,
        enter: nothing,
        rename: nothing,
        vista: nothing,
        motion: nothing,
        flash: nothing,
        camera: nothing,
        focusDestination: nothing,
        crew: nothing,
        dismiss: nothing,
        retry: nothing,
        objectDetails: {
          action: nothing,
          close: nothing,
          preview: (id, refresh) => world?.objectPreview(id, refresh),
        },
        objectAction: nothing,
        objectTip() {
          const now = tip();
          return (
            now && {
              id: now.object.id,
              name: now.object.name,
              rows: now.rows,
              brief: now.by === "near",
              anchor: world?.objectOnScreen(now.object).object,
            }
          );
        },
      },
      [],
    );
  },
  onLoadError(message) {
    Object.assign(window, { __inspectError: message });
  },
});
if (cam)
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera as ArcRotateCamera;
    if (cam.length >= 5) camera.target = new Vector3(cam[3], 1.2, -cam[4]);
    [camera.alpha, camera.beta, camera.radius] = cam as [
      number,
      number,
      number,
    ];
  });
world.update(state);
gui?.update(ui());
const frames = (n: number) =>
  new Promise<void>((done) => {
    const wait = () => (n-- > 0 ? requestAnimationFrame(wait) : done());
    wait();
  });
async function select(id: string | undefined, wait = 3) {
  selected = id;
  state.selectedObject = id;
  world.update({ ...state });
  gui?.update(ui());
  await frames(wait);
}
const kinds = () => {
  const seen = new Set<string>();
  return objects
    .filter(({ view }) => view !== (outside ? "deck" : "flight"))
    .filter(({ designId, componentId, kind }) => {
      const what = designId ?? componentId ?? kind;
      return !seen.has(what) && !!seen.add(what);
    })
    .map(({ id }) => id);
};
async function sheet(ids: readonly string[] = kinds(), columns = 5) {
  const w = 272,
    h = 172,
    out = document.createElement("canvas"),
    c = out.getContext("2d")!;
  out.width = w * columns;
  out.height = h * Math.ceil(ids.length / columns);
  c.fillStyle = "#0b1420";
  c.fillRect(0, 0, out.width, out.height);
  c.font = "15px Barlow";
  // The room itself is not on the sheet: hardly a pixel of it is enough.
  canvas.style.width = "64px";
  canvas.style.height = "36px";
  dispatchEvent(new Event("resize"));
  for (const [i, id] of ids.entries()) {
    await select(`prefab:${id}`, 1);
    // Wait for the worker's first frame, including a cold worker launch.
    const picture = world.objectPreview(`prefab:${id}`, nothing);
    const context = picture?.getContext("2d");
    if (picture && context) {
      const until = performance.now() + 3000;
      while (performance.now() < until) {
        await frames(2);
        const { data } = context.getImageData(
          0,
          0,
          picture.width,
          picture.height,
        );
        if (new Uint32Array(data.buffer).some(Boolean)) break;
      }
    }
    const left = (i % columns) * w,
      top = Math.floor(i / columns) * h;
    if (picture) c.drawImage(picture, left, top + 24, 272, 144);
    c.fillStyle = "#e8f2ff";
    c.fillText(
      picture ? (details(`prefab:${id}`)?.name ?? id) : `${id}: no preview`,
      left + 8,
      top + 18,
    );
  }
  return out.toDataURL("image/png");
}
/** Draws and triangles of a frame with these guns in the lockers. */
async function cost(names: readonly string[], over = 20) {
  state.rackSlots = hang(names);
  world.update({ ...state });
  await new Promise((done) => setTimeout(done, 6000));
  const engine = scene.getEngine() as unknown as {
    _drawCalls: { current: number };
  };
  await frames(2);
  const before = engine._drawCalls.current;
  await frames(over);
  return {
    draws: (engine._drawCalls.current - before) / over,
    triangles: scene.getActiveIndices() / 3,
    racks: scene.meshes
      .filter((m) => m.name.startsWith("ship-racks:"))
      .map((m) => [m.name, m.isEnabled(), m.getTotalIndices() / 3]),
  };
}
Object.assign(window, {
  __inspect: { objects, sheet, select, tip, scene, world, kinds, cost },
});
