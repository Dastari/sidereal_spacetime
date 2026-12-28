import { nameText } from "./kit/display/text";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TALENTS, talentLive } from "@sidereal/content/progression";
import { kitFixture } from "./kit/test-fixture";
import {
  createGainMessage,
  createSkillsWindow,
  progressSummary,
  type ProgressState,
} from "./skills-window";

const fresh: ProgressState = {
  characterId: "me",
  experience: 0,
  skills: {},
  owned: [],
  dayBonusLeft: 1000,
};
let kit: ReturnType<typeof kitFixture>;
const mount = (state: ProgressState, width = 960, height = 3200) => {
  kit = kitFixture(width, height);
  const actions = { learnTalent: vi.fn(), resetTalents: vi.fn() };
  const view = { state, pending: false, error: "" };
  const window = createSkillsWindow(kit.ui, actions);
  const text = vi.spyOn(kit.ui, "text");
  kit.ui.draw = () => {
    if (window.open) window.draw(view.state, view.pending, view.error);
  };
  window.show();
  const read = () => {
    text.mockClear();
    kit.paint();
    return text.mock.calls.map(([value]) => String(value).trim()).join(" | ");
  };
  read();
  /** The tree is longer than the window: look at one screen after the other, until `stop`. */
  const scrollThrough = (stop: () => boolean = () => false) => {
    window.scroll(-1e6);
    const ids = new Set<string>();
    let words = "";
    for (let n = 0; n < 30; n++) {
      words += read() + " | ";
      for (const hit of kit.ui.hits) ids.add(hit.id);
      if (stop()) break;
      window.scroll(300);
    }
    return { ids, words };
  };
  const click = (id: string) => {
    scrollThrough(() => {
      const hit = kit.ui.hits.find((h) => h.id === id);
      // Whole inside the window, not cut by its edge.
      return !!hit && hit.rect.h >= 40;
    });
    kit.click(id);
  };
  return { window, actions, view, read, scrollThrough, click };
};
beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("counts points from the level and what was bought", () => {
  expect(progressSummary(fresh)).toMatchObject({ level: 1, free: 1, spent: 0 });
  expect(
    progressSummary({ ...fresh, experience: 380, owned: ["patch-up"] }),
  ).toMatchObject({ level: 2, free: 1, spent: 1, into: 0 });
});

test("a node with an effect can be learned; a waiting one has no button and says so", () => {
  const { actions, scrollThrough } = mount(fresh);
  kit.click("learn-patch-up");
  expect(actions.learnTalent).toHaveBeenCalledExactlyOnceWith("patch-up");
  const { ids, words } = scrollThrough();
  for (const node of TALENTS)
    if (!node.masters)
      expect(ids.has("learn-" + node.id), node.id).toBe(talentLive(node));
  for (const node of TALENTS)
    if (!node.masters) expect(words).toContain(nameText(node.name));
  expect(words).toContain("1 point to spend");
});

test.each([
  [960, 540],
  [390, 844],
])(
  "paints nearby skills and scrolls to a distant link on focus at %ix%i",
  (width, height) => {
    const { read, actions } = mount(
      {
        ...fresh,
        experience: 1e6,
        owned: ["brace", "half-load", "patch-up", "slow-dose"],
      },
      width,
      height,
    );
    const top = read();
    expect(top).not.toContain("Combat and Medicine");
    expect(top.split(" | ").length).toBeLessThan(3 * 150); // Three paints.
    const id = "learn-shield-patient";
    expect(kit.find(id).home).toBeDefined();
    kit.ui.keyboard = true;
    kit.ui.inputModality = "gamepad";
    kit.ui.focus = id;
    expect(read()).toContain("Combat and Medicine");
    expect(kit.find(id).rect.h).toBe(44);
    kit.click(id);
    expect(actions.learnTalent).toHaveBeenCalledExactlyOnceWith(
      "shield-patient",
    );
  },
);

test("a card says what the ship lacks for its skill, and where to get it", () => {
  // The lines of a card break: read them in one piece.
  const words = (shipParts: ProgressState["shipParts"]) =>
    mount({ ...fresh, shipParts })
      .scrollThrough()
      .words.replaceAll(" | ", " ");
  const none = "Needs a shield. Your ship has none.";
  const wren = words(["guns"]);
  expect(wren).toContain(none);
  expect(wren).toContain("For sale at Guns and shields.");
  expect(wren).toContain("Needs a drone bay. Your ship has none.");
  expect(wren).not.toContain("Needs ship guns");
  expect(words(["guns", "shield"])).not.toContain("Needs a shield");
  // Before the ship is known there is no telling what it lacks.
  const unknown = words(undefined);
  expect(unknown).toContain("Needs a shield.");
  expect(unknown).not.toContain("Your ship has none");
});

test("a learned skill offers its mastery, and its key can be chosen", () => {
  const readyAbility = vi.fn();
  const { actions, read } = mount({
    ...fresh,
    experience: 5000,
    owned: ["brace", "half-load", "patch-up", "slow-dose"],
    abilities: [
      { id: "brace", slot: 0, readyAt: 0 },
      { id: "slow-dose", slot: 1, readyAt: 0 },
    ],
  });
  Object.assign(actions, { readyAbility });
  read();
  kit.click("learn-slow-dose+");
  expect(actions.learnTalent).toHaveBeenCalledExactlyOnceWith("slow-dose+");
  kit.click("ability-key-brace-2");
  expect(readyAbility).toHaveBeenCalledExactlyOnceWith("brace", 2);
  // The key it lies on is lit, not greyed out like one that cannot be chosen.
  const chosen = kit.find("ability-key-brace-0");
  expect(chosen.disabled).toBeFalsy();
  chosen.action?.();
  expect(readyAbility).toHaveBeenCalledOnce();
});

test("a link stands on its own card, and needs points in both of its skills", () => {
  const link = (owned: string[]) => {
    const { actions, scrollThrough, click } = mount({
      ...fresh,
      experience: 1e6,
      owned,
    });
    const { words } = scrollThrough();
    expect(words).toContain("Combat and Medicine");
    click("learn-shield-patient");
    return actions.learnTalent.mock.calls.length;
  };
  expect(link(["brace", "half-load"])).toBe(0);
  expect(link(["brace", "half-load", "patch-up", "slow-dose"])).toBe(1);
});

test("says which skill comes first while there are points for it", () => {
  const { scrollThrough, view } = mount(fresh);
  expect(scrollThrough().words).toContain("Learn Brace first.");
  view.state = { ...fresh, owned: ["brace"] };
  const { words } = scrollThrough();
  expect(words).not.toContain("Learn Brace first.");
  expect(words).toContain("Level 2 brings the next one");
});

test("the end of a path is a choice of one of two", () => {
  const { actions, scrollThrough, click } = mount({
    ...fresh,
    experience: 50_000,
    owned: ["brace", "cover-me", "cover-me+", "half-load", "half-load+"],
  });
  expect(scrollThrough().words).toContain("Final skill: choose one of two");
  click("learn-rally-point");
  expect(actions.learnTalent).toHaveBeenCalledExactlyOnceWith("rally-point");
});

test("without points nothing more can be learned, and taking back asks first", () => {
  const { actions, read, view, scrollThrough, click } = mount({
    ...fresh,
    owned: ["patch-up"],
  });
  expect(read()).toContain("No points to spend");
  click("learn-cool-hands");
  expect(scrollThrough().ids.has("learn-patch-up")).toBe(false);
  expect(actions.learnTalent).not.toHaveBeenCalled();
  click("skills-reset");
  expect(actions.resetTalents).not.toHaveBeenCalled();
  expect(read()).toContain("Take back your points?");
  kit.click("Take back 1 point");
  expect(actions.resetTalents).toHaveBeenCalledOnce();
  view.state = fresh;
  kit.paint();
  kit.click("skills-reset");
  expect(actions.resetTalents).toHaveBeenCalledOnce();
});

test("waits while a request is on its way, and shows why the server refused", () => {
  const { actions, view, read } = mount(fresh);
  view.pending = true;
  view.error = "Take points back in 50 s";
  expect(read()).toContain("Take points back in 50 s");
  kit.click("learn-patch-up");
  expect(actions.learnTalent).not.toHaveBeenCalled();
});

test.each([
  [390, 844],
  [360, 640],
  [844, 390],
  [1280, 720],
])("stays on a %i x %i screen, with 44 pixel buttons", (w, h) => {
  mount(fresh, w, h);
  const frame = kit.find("skills-surface").rect;
  expect(frame.x).toBeGreaterThanOrEqual(0);
  expect(frame.x + frame.w).toBeLessThanOrEqual(w);
  expect(frame.y + frame.h).toBeLessThanOrEqual(h);
  expect(kit.find("skills-reset").rect.h).toBeGreaterThanOrEqual(40);
});

test("announces each new gain once, a new level first, and nothing from before", () => {
  const messages = createGainMessage();
  const at = (sequence: number, experience: number, now: number) =>
    messages.read(
      {
        ...fresh,
        experience,
        gain: { sequence, deed: "Sentinel", skill: "gunnery", amount: 340 },
      },
      now,
    );
  expect(at(3, 0, 0)).toBeUndefined();
  expect(at(4, 340, 10)).toMatchObject({
    title: "Sentinel",
    detail: "+340 experience · Gunnery",
  });
  expect(at(4, 340, 100)).toBeDefined();
  expect(at(4, 340, 9000)).toBeUndefined();
  expect(at(5, 680, 9001)).toMatchObject({
    title: "Level 2. You have a new skill point",
    detail: "Sentinel. +340 experience · Gunnery",
  });
  // Another character's old gain is not news.
  expect(
    messages.read({ ...fresh, characterId: "alt", gain: undefined }, 9002),
  ).toBeUndefined();
});
