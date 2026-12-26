import { afterEach, expect, it, vi } from "vitest";
import { BLUEPRINTS, orderLength } from "@sidereal/content/research";
import { kitFixture } from "./kit/test-fixture";
import {
  createResearchDesk,
  orderChoices,
  type ResearchView,
  workTime,
} from "./research-desk";
import { sampleResearch } from "./research-gallery";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const [first, second] = BLUEPRINTS;
function desk(change: (view: ResearchView) => ResearchView = (v) => v) {
  const f = kitFixture(1280, 900);
  vi.stubGlobal("Image", class {});
  const { view } = sampleResearch(f.ui),
    actions = {
      study: vi.fn(),
      studyPlan: vi.fn(),
      make: vi.fn(),
      order: vi.fn(),
      collect: vi.fn(),
      close: vi.fn(),
    },
    window = createResearchDesk(() => change(view()), actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return { ...f, actions };
}
const filled = (view: ResearchView): ResearchView => {
  const enough = (needs: ResearchView["study"]["needs"]) =>
    needs.map((n) => ({ ...n, have: n.units }));
  return {
    ...view,
    study: { ...view.study, needs: enough(view.study.needs) },
    blueprints: view.blueprints.map((b) => ({
      ...b,
      pieces: b.pieces.map((p) => ({ ...p, needs: enough(p.needs) })),
    })),
  };
};

it("studies the spare piece it names, and makes a piece of a known set", () => {
  const f = desk(filled);
  f.click(`research-study-${second!.id}`);
  // The piece is lost: the desk asks first.
  expect(f.actions.study).not.toHaveBeenCalled();
  f.paint();
  f.click("Take it apart");
  expect(f.actions.study).toHaveBeenCalledWith(second!.id);
  f.click(`research-open-${first!.id}`);
  f.paint();
  const { definitionId } = first!.pieces[0]!;
  f.click(`research-make-${definitionId}`);
  expect(f.actions.make).toHaveBeenCalledWith(definitionId);
});
it("takes the spare part it names apart for the plan of a better one", () => {
  const f = desk(filled);
  f.click("research-page-parts");
  f.paint();
  f.click("research-plan-reactor-2");
  expect(f.actions.studyPlan).not.toHaveBeenCalled();
  f.paint();
  f.click("Take it apart");
  expect(f.actions.studyPlan).toHaveBeenCalledWith("reactor-2", "reactor");
  // Too low a level, and no spare part.
  f.click("research-plan-shield-generator-3");
  f.click("research-plan-ion-drive-2");
  f.paint();
  expect(f.actions.studyPlan).toHaveBeenCalledTimes(1);
});
it("starts nothing without material, without the level, or while the desk works", () => {
  const work = {
    ...{ text: "Studying", done: 0.5, leftMs: 60_000 },
    definition: sampleResearch({ invalidate() {} }).view().blueprints[0]!
      .picture,
  };
  for (const change of [
    (v: ResearchView) => v,
    (v: ResearchView) => ({ ...filled(v), barred: "Research needs level 10" }),
    (v: ResearchView) => ({ ...filled(v), job: work }),
  ]) {
    const f = desk(change);
    f.click(`research-study-${second!.id}`);
    expect(f.actions.study).not.toHaveBeenCalled();
  }
  const studied = desk((v) => ({
    ...filled(v),
    job: work,
    blueprints: v.blueprints.map((b) => ({
      ...b,
      studying: b.id === second!.id,
    })),
  }));
  expect(
    studied.ui.hits.some((h) => h.id === `research-study-${second!.id}`),
  ).toBe(false);
  const busy = desk((v) => ({ ...v, job: work }));
  busy.click("research-collect");
  expect(busy.actions.collect).not.toHaveBeenCalled();
  const ready = desk((v) => ({ ...v, job: { ...work, leftMs: 0 } }));
  ready.click("research-collect");
  expect(ready.actions.collect).toHaveBeenCalledOnce();
});
it("names the stats of a piece in the order they were picked, once Custom Order is learned", () => {
  const { definitionId } = first!.pieces[0]!,
    plain = desk((v) => ({
      ...filled(v),
      blueprints: v.blueprints.map((b) => ({
        ...b,
        pieces: b.pieces.map(({ order: _, ...p }) => p),
      })),
    })),
    f = desk(filled);
  for (const d of [plain, f]) {
    d.click(`research-open-${first!.id}`);
    d.paint();
  }
  expect(plain.ui.hits.some((h) => h.id.startsWith("research-stats-"))).toBe(
    false,
  );
  f.click(`research-stats-${definitionId}`);
  f.paint();
  const picks = orderChoices(definitionId)
    .slice(0, orderLength(definitionId))
    .map((s) => s.id)
    .reverse();
  for (const id of picks) {
    f.click(`research-order-${definitionId}`);
    expect(f.actions.order).not.toHaveBeenCalled();
    f.click(`research-stat-${id}`);
    f.paint();
  }
  f.click(`research-order-${definitionId}`);
  expect(f.actions.order).toHaveBeenCalledExactlyOnceWith(definitionId, picks);
});
it("shows the whole bill of a piece beside its two buttons", () => {
  const f = desk(filled);
  const seen = vi.fn();
  (f.ui.ctx as unknown as { fillText: unknown }).fillText = seen;
  f.click(`research-open-${first!.id}`);
  f.paint();
  const said = seen.mock.calls.map(([text]) => String(text));
  expect(said.join(" ")).toMatch(/Metal +frame/);
  // The two of wiring are for a study, in a row of its own.
  expect(
    said.filter((text) => text.includes("…") && !text.includes("2 Wiring")),
  ).toEqual([]);
});
it("says how long work takes", () => {
  expect([7_200_000, 6_000_000, 540_000, 40_000, -5].map(workTime)).toEqual([
    ...["2 h", "1 h 40 min", "9 min", "40 s", "0 s"],
  ]);
});
