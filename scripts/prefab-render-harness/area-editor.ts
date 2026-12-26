/**
 * The systems room of developer mode as a player with the right to design sees it, with the dark field on
 * the kept map. No server: drafts are kept in this page.
 *   __editor.press(id of a control)
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DARK_FIELD, DARK_FIELD_AREA } from "@sidereal/content/mapped-fields";
import home from "../../packages/content/src/systems/home.json";
import {
  editSystemMap,
  systemStepWords,
} from "../../packages/sim/src/system-draft";
import { sceneSurface } from "../../packages/canvas-ui/src/scene-surface";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { createSystemsRoom } from "../../apps/client/src/developer/systems";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/600.css";

const canvas = document.getElementById("view") as HTMLCanvasElement;
canvas.style.cssText = "width:100vw;height:100vh;display:block";
canvas.width = innerWidth;
canvas.height = innerHeight;
const KEYSTONE = { x: 599_880, y: 554_185 },
  at = { x: KEYSTONE.x + DARK_FIELD.x, y: KEYSTONE.y + DARK_FIELD.y },
  first = {
    ...home,
    fields: [...home.fields, { ...DARK_FIELD, ...at }],
    zones: [
      ...((home as { zones?: unknown[] }).zones ?? []),
      { ...DARK_FIELD_AREA, ...at },
    ],
  };
/* eslint-disable @typescript-eslint/no-explicit-any -- a stand-in for the server */
const live = {
  ...{ id: `live:system:${home.id}`, kind: "system", name: "Home" },
  ...{ from: "home@1", revision: "0", by: "", micros: "0", dropped: false },
  ...{ document: first, steps: [], problems: [] },
};
const drafts = new Map<string, any>();
const calls = {
  draftList: async () =>
    JSON.stringify({
      drafts: [...drafts.values()],
      designs: [{ id: home.id, name: "Home", detail: "", plan: false }],
    }),
  draft: async ({ id }: { id: string }) =>
    JSON.stringify(drafts.get(id) ?? live),
  draftChange: async (a: any) => {
    const c = JSON.parse(a.changeJson),
      was = drafts.get(a.draftId) ?? live,
      revision = String(a.expectedRevision + 1n);
    if (c.do === "open")
      drafts.set(a.draftId, { ...live, id: a.draftId, name: c.name, revision });
    if (c.do !== "edit") return;
    const { document } = editSystemMap(was.document, c.commands, true);
    drafts.set(a.draftId, {
      ...{ ...was, document, revision },
      steps: [
        ...was.steps,
        {
          ...{ n: was.steps.length, by: "", undone: false },
          micros: String(Date.now() * 1000),
          words: systemStepWords(was.document, document),
        },
      ],
    });
  },
};
const engine = new Engine(canvas, true),
  scene = new Scene(engine);
new ArcRotateCamera("fixture", 0.8, 0.8, 9, Vector3.Zero(), scene);
const ui = new CanvasUI(canvas, sceneSurface(scene)),
  room = createSystemsRoom(ui, {
    ask: async (question: any) => JSON.parse(await question(calls)),
    may: () => true,
    live: () => {},
    ...{ choose: () => {}, visit: () => {}, systemId: () => home.id },
    ...{ things: async () => [], show: () => {} },
  } as never);
ui.draw = () =>
  room.draw({ x: 0, y: 0, w: canvas.clientWidth, h: canvas.clientHeight });
room.open();
engine.runRenderLoop(() => {
  ui.invalidate();
  scene.render();
});
const settle = () => new Promise((r) => setTimeout(r, 700));
Object.assign(window, {
  __editor: {
    names: () => ui.hits.map((h) => `${h.id} | ${h.label}`),
    async press(name: string) {
      const hit = [...ui.hits]
        .reverse()
        .find((h) => h.id === name || h.label === name);
      if (!hit) throw Error(`No control named ${name}`);
      const { x, y, w, h } = hit.rect;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      for (const type of ["pointermove", "pointerdown", "pointerup"])
        canvas.dispatchEvent(
          new PointerEvent(type, {
            ...{ clientX: x + w / 2, clientY: y + h / 2, button: 0 },
            ...{ pointerId: 1, pointerType: "mouse", bubbles: true },
          }),
        );
      await settle();
    },
  },
});
void settle().then(() => Object.assign(window, { __ready: true }));
