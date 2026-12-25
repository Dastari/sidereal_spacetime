/** The real game HUD over a still picture, on invented data: no sign-in, server or world.
 *
 * ?kit=full|empty|bare|none  ?pending  ?offline  ?touch  ?reject  ?error=text
 * ?loot  ?object=crate|couch|engine|gun|contact|placing|failed  ?menu
 * ?bay=working|parts|paused|ready|full|stalled   a repair bay; review.openBay() opens it
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createGameUI, type GameUIState } from "@sidereal/canvas-ui";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  kitSections,
  mountKitGallery,
} from "../../packages/canvas-ui/src/kit/gallery";
import { fixtureBay, fixtureInventory, LOOT, OBJECTS, RHEA } from "./fixtures";

const query = new URLSearchParams(location.search);
const log: string[] = [];
let toolkit: CanvasUI | undefined;
const paint = CanvasUI.prototype.paint;
CanvasUI.prototype.paint = function (this: CanvasUI) {
  // A phone has always been tapped before a window is open.
  if (!toolkit && query.has("touch")) this.pointerType = "touch";
  toolkit = this;
  return paint.call(this);
};
let inventory = fixtureInventory(query.get("kit") ?? "full");
if (query.has("bay"))
  inventory = {
    ...inventory,
    ...fixtureBay(query.get("bay")!, inventory),
  };
let error = query.get("error") ?? "";
const connected = !query.has("offline");
let object = OBJECTS[query.get("object") ?? ""];
/** Around the middle of the picture, where the player stands. */
const loot = () =>
  LOOT.map(({ dx, dy, far, ...row }) => ({
    ...row,
    x: innerWidth / 2 + dx,
    y: innerHeight * 0.42 + dy,
    localX: 0,
    localY: 0,
    reachable: !far,
  })) as never;
const comfort = {
  reducedMotion: query.has("still"),
  reducedFlash: query.has("still"),
};
const state = (): GameUIState => ({
  inventory,
  error,
  connected,
  pending: query.has("pending"),
  status: "ready",
  modelStatus: "Loaded",
  hasActor: true,
  actorName: RHEA.name,
  shipName: RHEA.ship,
  characterAppearance: RHEA.look,
  seated: false,
  interior: true,
  receipts: 0,
  vistaId: "default",
  ...comfort,
  destinations: [],
  objectDetails: object,
  objectMenuAt:
    object && query.has("menu")
      ? { x: innerWidth * 0.5, y: innerHeight * 0.4 }
      : undefined,
  vesselServices: [
    { id: "inventory-operations", label: "Inventory operations" },
    { id: "eva-suit", label: "EVA suit" },
  ],
  vitals: {
    health: 78,
    maxHealth: 100,
    state: "alive",
    downedUntilMicros: 0n,
    hitSequence: 0n,
    lastHitDamage: 0,
  },
  suit: {
    reserves: {
      oxygenLitres: { current: 412, max: 480 },
      batteryKJ: { current: 610, max: 900 },
      propellantKg: { current: 5.2, max: 8 },
    },
    helmetSealed: false,
    canToggleBoots: true,
    sealIntegrity: 1,
    maglockActive: false,
    maglockRequested: false,
  } as GameUIState["suit"],
});
/** Stand in for the server: accept the move and publish a new revision. */
const commit = (name: string, change: () => void) => {
  log.push(name);
  setTimeout(() => {
    if (query.has("reject")) error = "Another crew member moved this item.";
    else {
      change();
      inventory = {
        ...inventory,
        items: [...inventory.items],
        revision: String(Number(inventory.revision) + 1),
      };
    }
    game.update(state());
  }, 60);
};
const patch = (id: string, next: object) => {
  inventory.items = inventory.items.map((i) =>
    i.id === id ? { ...i, ...next } : i,
  );
};
const canvas = document.createElement("canvas");
canvas.tabIndex = 0;
canvas.style.cssText =
  "position:fixed;inset:0;width:100%;height:100%;touch-action:none;outline:none";
document.body.append(canvas);
const nothing = () => {};
// The interface is a layer over a scene, here one without anything in it.
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true }),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.clearColor.set(0.02, 0.05, 0.1, 1);
new FreeCamera("review", Vector3.Zero(), scene);
engine.runRenderLoop(() => scene.render());
const game = createGameUI(
  canvas,
  scene,
  state(),
  {
    view: nothing,
    enter: nothing,
    rename: nothing,
    vista: nothing,
    motion: (reducedMotion) => {
      Object.assign(comfort, { reducedMotion });
      game.update(state());
    },
    flash: (reducedFlash) => {
      Object.assign(comfort, { reducedFlash });
      game.update(state());
    },
    camera: nothing,
    focusDestination: nothing,
    crew: nothing,
    retry: nothing,
    dismiss: () => {
      error = "";
      game.update(state());
    },
    openService: (id) => log.push("service:" + id),
    groundItems: query.has("loot") ? loot : undefined,
    objectDetails: {
      action: (id) => log.push("object:" + id),
      inspect: () => log.push("object:inspect"),
      assignGroup: (id, n) => log.push(`group:${id}:${n}`),
      fireMode: (id, mode) => log.push(`mode:${id}:${mode}`),
      close: () => {
        object = undefined as never;
        game.update(state());
      },
    },
    inventory: {
      claimKit: () => log.push("claim-kit"),
      moveItem: ({ itemId, ...to }) =>
        commit("move:" + itemId, () =>
          patch(itemId, { ...to, equipmentSlot: "" }),
        ),
      equipItem: (id) =>
        commit("equip:" + id, () => {
          const slot = itemDefinitionOf(
            inventory.items.find((i) => i.id === id),
          )?.equipSlot;
          patch(id, { equipmentSlot: slot, containerId: "" });
        }),
      transferItem: (id, to) => log.push(`transfer:${id}:${to}`),
      swapOutfit: (id) =>
        commit("swap-outfit:" + id, () => {
          const slots = inventory.containers.find((c) => c.id === id)!
            .slotPolicy!.slots;
          inventory.items = inventory.items.map((i) => {
            const slot = slots.find((s) =>
              i.containerId === id
                ? s.x === i.x && s.y === i.y
                : s.slotId === i.equipmentSlot,
            );
            if (!slot) return i;
            return i.containerId === id
              ? {
                  ...i,
                  containerId: "",
                  x: 0,
                  y: 0,
                  equipmentSlot: slot.slotId as typeof i.equipmentSlot,
                }
              : {
                  ...i,
                  containerId: id,
                  x: slot.x,
                  y: slot.y,
                  equipmentSlot: "" as const,
                };
          });
        }),
      takeAll: (id) => log.push("take-all:" + id),
      storeAll: (id) => log.push("store-all:" + id),
      dropItem: (id) => log.push("drop:" + id),
      assignHotbar: (slot, id) => log.push(`hotbar:${slot}:${id}`),
      activateHotbar: (slot) => log.push("activate:" + slot),
      transferRepairStock: ({ definitionId, itemId, quantity }) =>
        commit("repair-stock:" + definitionId, () => {
          const bay = inventory.repairBays![0];
          const stock = JSON.parse(bay.stockJson);
          stock[definitionId] =
            (stock[definitionId] ?? 0) + (itemId ? quantity : -quantity);
          inventory.repairBays = [
            {
              ...bay,
              revision: bay.revision + 1n,
              stockJson: JSON.stringify(stock),
            },
          ];
          if (itemId)
            inventory.items = inventory.items.filter((i) => i.id !== itemId);
        }),
      openSupply: (id) => log.push("supply:" + id),
      openOperation: (section, id) => log.push(`operation:${section}:${id}`),
      setSuitGear: (id, slot, value) => log.push(`suit:${id}:${slot}:${value}`),
    },
  },
  [],
);
canvas.setPointerCapture = nothing;
canvas.hasPointerCapture = () => false;
const pointer = (type: string, x: number, y: number, button = 0) =>
  canvas.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      pointerId: 1,
      button,
      buttons: type === "pointerup" ? 0 : 1,
      bubbles: true,
      pointerType: query.has("touch") ? "touch" : "mouse",
    }),
  );
const ui = () => {
  if (!toolkit) throw Error("Nothing has painted yet");
  return toolkit;
};
const find = (id: string) => {
  const hit = [...ui().hits].reverse().find((h) => h.id === id);
  if (!hit)
    throw Error(
      `No control ${id}. Present: ${ui()
        .hits.map((h) => h.id)
        .join(" ")}`,
    );
  const k = canvas.clientWidth / ui().width;
  return {
    x: (hit.rect.x + hit.rect.w / 2) * k,
    y: (hit.rect.y + hit.rect.h / 2) * k,
  };
};
const review = {
  game,
  log,
  get ui() {
    return ui();
  },
  ready: () => !!toolkit && document.fonts.status === "loaded",
  async run(ms = 0, frames = 3) {
    for (let i = 0; i < frames; i++) {
      game.invalidate();
      await new Promise(requestAnimationFrame);
      if (ms) await new Promise((r) => setTimeout(r, ms / frames));
    }
    await new Promise((r) => setTimeout(r, 40));
    await new Promise(requestAnimationFrame);
  },
  /** Open windows by ID, then wait for the pictures and the portrait. */
  async open(...ids: string[]) {
    for (const id of ids) {
      if (id === "inventory") await this.key("KeyI");
      else if (id === "character") await this.key("KeyC");
      else game.openContainer(id);
      await this.run(0, 2);
    }
    if (ids.includes("character"))
      for (let i = 0; i < 200; i++) {
        if (this.has("character-rotate")) break;
        await this.run(60, 2);
      }
    await this.run(500, 8);
  },
  /** Open the repair fabricator, as its object panel does. */
  async openBay() {
    game.openRepairStock("bay");
    await this.run(500, 8);
  },
  /** Swap the game for the kit gallery and open one of its pages, by its title. */
  async gallery(name: string) {
    game.dispose();
    const path = kitSections
      .flatMap((s) =>
        s.pages.map((p) => ({ title: p.title, at: `${s.id}/${p.id}` })),
      )
      .find((p) => p.title === name)?.at;
    if (!path) throw new Error(`No gallery page ${name}`);
    mountKitGallery(canvas, nothing, { initial: path });
    for (let i = 0; i < 16; i++) {
      ui().invalidate();
      await new Promise((r) => setTimeout(r, 60));
    }
  },
  has: (id: string) => ui().hits.some((h) => h.id === id),
  async hover(id: string) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
    await this.run(500, 6);
  },
  async press(id: string, button = 0) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
    pointer("pointerdown", x, y, button);
    pointer("pointerup", x, y, button);
    if (button === 2)
      canvas.dispatchEvent(
        new MouseEvent("contextmenu", {
          clientX: x,
          clientY: y,
          button,
          bubbles: true,
          cancelable: true,
        }),
      );
    await this.run(400, 5);
  },
  /** Drag from one control to another and keep holding, unless `drop` is set. */
  async drag(from: string, to: string, drop = false) {
    const a = find(from),
      b = find(to);
    pointer("pointermove", a.x, a.y);
    pointer("pointerdown", a.x, a.y);
    for (let i = 1; i <= 6; i++) {
      pointer(
        "pointermove",
        a.x + ((b.x - a.x) * i) / 6,
        a.y + ((b.y - a.y) * i) / 6,
      );
      await this.run(0, 1);
    }
    if (drop) pointer("pointerup", b.x, b.y);
    await this.run(300, 4);
  },
  async key(code: string, init: KeyboardEventInit = {}) {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: code, code, ...init }),
    );
    await this.run(0, 2);
  },
  async wheel(id: string, deltaY: number) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
    canvas.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: x,
        clientY: y,
        deltaY,
        bubbles: true,
        cancelable: true,
      }),
    );
    await this.run(200, 4);
  },
  away: () => pointer("pointermove", 1, 1),
};
Object.assign(window, { review });
