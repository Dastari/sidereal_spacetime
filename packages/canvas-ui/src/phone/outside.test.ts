import { expect, it, vi } from "vitest";
import {
  fixtureActions,
  states,
} from "../../../../scripts/game-ui-review/fixtures";
import { targets } from "../../../../scripts/game-ui-review/targets";
import type { GameUIState } from "../index";
import { createPlayerControls } from "../input/controls";
import { kitFixture } from "../kit/test-fixture";
import { onPicture } from "../kit/display/hud";
import { overlaps, type Rect } from "../layout";
import { foot, playing } from "./foot";
import { goalLine } from "./goal";
import { chatRect, driftRect, ownPlace, pads, type Play } from "./play";
import { room } from "../kit/phone/frame";
import type { QuestView } from "../talk/quest-log";

const GOAL = {
  ...{ id: "goal", name: "Goal", level: 1, giver: "", place: "", parts: [] },
  steps: [{ text: "Go to the airlock of the station", done: false }],
  ...{ reward: { credits: 0, items: [] }, ready: false, tracked: true },
} as unknown as QuestView;

function outside(w: number, h: number, change: Partial<GameUIState> = {}) {
  const f = kitFixture(w, h),
    words: string[] = [],
    state = { ...states.eva!, objectDetails: undefined, ...change },
    controls = createPlayerControls(),
    actions = fixtureActions(
      () => state,
      () => {},
      () => {},
    );
  const p = {
    ...{ ui: f.ui, controls, state, actions, menu: vi.fn(), map: vi.fn() },
    say: () => false,
    goal: (area: Rect) => void goalLine(f.ui, area, GOAL, vi.fn()),
    tip: {
      name: "Hull button",
      rows: [{ id: "open", label: "Open outer door", allowed: true }],
    },
  } as unknown as Play;
  f.ui.ctx.fillText = (text: string) => void words.push(text);
  f.ui.draw = () => {
    words.length = 0;
    onPicture(f.ui, undefined, () => foot(p));
  };
  f.paint();
  return { f, p, words, actions, controls };
}
const PHONES = [
  [320, 568],
  [360, 640],
  [390, 844],
  [568, 320],
  [667, 375],
  [844, 390],
] as const;

it("shows what the suit has left and how the body drifts, on every phone and clear of each other", () => {
  for (const [w, h] of PHONES)
    for (const armed of [false, true])
      for (const target of [undefined, targets.ship!.details])
        for (const tip of [true, false]) {
          const { f, p, words } = outside(w, h, {
            combat: { ...states.combat!.combat!, enabled: armed },
            objectDetails: target,
          });
          if (!tip) {
            Object.assign(p, { tip: undefined });
            f.paint();
          }
          const where = `${w} x ${h} ${armed ? "armed" : ""} ${tip ? "door" : ""} ${target ? "target" : ""}`;
          expect(playing(p.state), where).toBe(true);
          for (const text of ["104", "69%", "32%", "18%"])
            expect(words, where).toContain(text);
          expect(words.join(" "), where).toContain("Drifting");
          const a = room(f.ui),
            { stick } = pads(a, false, 1),
            still = [
              ownPlace(f.ui),
              chatRect(f.ui, false),
              driftRect(a),
              { x: stick.x - stick.r, y: stick.y - stick.r, w: 108, h: 108 },
            ],
            hits = f.ui.hits;
          for (const [i, { id, rect }] of hits.entries()) {
            expect(rect.x, `${where} ${id}`).toBeGreaterThanOrEqual(0);
            expect(rect.x + rect.w, `${where} ${id}`).toBeLessThanOrEqual(w);
            expect(rect.y + rect.h, `${where} ${id}`).toBeLessThanOrEqual(h);
            expect(
              [
                ...still,
                ...hits.slice(i + 1).map((q) => ({ id: q.id, ...q.rect })),
              ].filter((other) => overlaps(rect, other)),
              `${where} ${id} ${JSON.stringify(rect)}`,
            ).toEqual([]);
          }
        }
});

it("offers the way home only to whoever is lost, and lets go of what is selected", () => {
  const { f, p, controls, actions } = outside(390, 844, {
      objectDetails: targets.ship!.details,
    }),
    pressed: string[] = [],
    has = (id: string) => f.ui.hits.some((q) => q.id === id);
  controls.touchDown = (id) => {
    pressed.push(id);
    return true;
  };
  f.click("phone-beacon");
  f.click("phone-steady");
  expect(pressed).toEqual(["beacon", "stabilise"]);
  const close = vi.fn();
  actions.objectDetails!.close = close;
  f.click("phone-strip");
  expect(close).toHaveBeenCalledOnce();
  Object.assign(p.state, { eva: { ...p.state.eva!, stranded: false } });
  f.paint();
  expect(has("phone-beacon")).toBe(false);
  expect(has("phone-steady")).toBe(true);
});

it("keeps the entire way to a suit airlock on screen without a button", () => {
  for (const [w, h] of PHONES) {
    const { f, p, words } = outside(w, h);
    for (const label of ["No way in here", "Bay closed", "Bay busy"]) {
      Object.assign(p, {
        tip: {
          name: "Bay",
          brief: true,
          rows: [{ id: "airlock", label, allowed: false, why: "EVA 171 m NE" }],
        },
      });
      f.paint();
      expect(words, w + " x " + h).toContain(label);
      expect(words, w + " x " + h).toContain("EVA 171 m NE");
      expect(f.ui.hits.some(({ id }) => id === "phone-use")).toBe(false);
    }
  }
});
