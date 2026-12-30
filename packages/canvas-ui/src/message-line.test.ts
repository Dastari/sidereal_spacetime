import { expect, it } from "vitest";
import { gameMessages } from "./game-messages";
import { createMessageMemory, saidOf, type Message } from "./message-line";

const say = (id: string, more: Partial<Message> = {}): Message => ({
  ...{ id, icon: "info", title: id },
  ...more,
});
const step = say("step", { event: true, seconds: 5 }),
  pirate = say("pirate", { rank: 2, folds: true }),
  full = say("full", { seconds: 10, knownS: 180 });

it("shows one at a time, the pressing one first, and an event waits for its turn", () => {
  const said = createMessageMemory(),
    line = (messages: Message[], t: number) => said.read(messages, t).line?.id;
  expect(line([full], 0)).toBe("full");
  // It breaks in. The step has happened by now, and its source forgets it.
  expect(line([full, step, pirate], 2000)).toBe("pirate");
  expect(line([full, pirate], 9000)).toBe("pirate");
  // The full hold was cut short and goes on for its other 8 seconds.
  expect(line([full], 10_000)).toBe("full");
  expect(line([full], 17_900)).toBe("full");
  expect(line([full], 18_100)).toBe("step");
  expect(line([full], 23_000)).toBe("step");
  expect(line([full], 23_200)).toBeUndefined();
  // An event nobody had room for in 20 seconds is no news.
  line([step, pirate], 30_000);
  expect(line([pirate], 51_000)).toBe("pirate");
  expect(line([], 51_500)).toBeUndefined();
});

it("shows three at a time, the newest last, and lets each run out by itself", () => {
  const said = createMessageMemory(),
    lines = (messages: Message[], t: number) =>
      said.read(messages, t, false, 3).lines.map((m) => m.id);
  expect(lines([full], 0)).toEqual(["full"]);
  expect(lines([full, step], 1000)).toEqual(["full", "step"]);
  const tip = say("tip", { rank: 0 });
  expect(lines([full, tip, pirate], 2000)).toEqual(["full", "step", "pirate"]);
  // One is over: the tip that waited has its turn, and nothing else moves.
  expect(lines([full, tip, pirate], 6100)).toEqual(["full", "pirate", "tip"]);
  expect(lines([full, tip, pirate], 10_100)).toEqual(["pirate", "tip"]);
});

it("does not say again what is known, and says what has come back", () => {
  const said = createMessageMemory(),
    line = (messages: Message[], t: number) => said.read(messages, t).line?.id;
  line([full], 0);
  said.dismiss("full");
  expect(line([full], 100)).toBeUndefined();
  // The hold had room for a moment.
  line([], 60_000);
  expect(line([full], 100_000)).toBeUndefined();
  line([], 110_000);
  line([], 300_000);
  expect(line([full], 300_100)).toBe("full");
});

it("folds what is still true into a sign, and a press opens it again", () => {
  const said = createMessageMemory();
  said.read([pirate], 0);
  said.dismiss("pirate");
  expect(said.read([pirate], 100)).toMatchObject({
    ...{ line: undefined, signs: [{ id: "pirate" }] },
  });
  said.unfold("pirate");
  expect(said.read([pirate], 200)).toMatchObject({
    ...{ line: { id: "pirate" }, signs: [] },
  });
  // It is over: the sign goes too, and the next one speaks.
  said.dismiss("pirate");
  expect(said.read([], 5000).signs).toEqual([]);
  expect(said.read([pirate], 6000).line?.id).toBe("pirate");
});

it("is silent while somebody shouts, and loses nothing", () => {
  const said = createMessageMemory();
  expect(said.read([step], 0, true).line).toBeUndefined();
  expect(said.read([], 8000).line?.id).toBe("step");
});

it("answers a press at once, whatever else it says", () => {
  const said = createMessageMemory(),
    refused = say("error:The ship can fly", { rank: 2, answer: true });
  said.read([say("rescue", { rank: 2 }), say("suit", { rank: 3 })], 0);
  expect(
    said.read(
      [say("rescue", { rank: 2 }), say("suit", { rank: 3 }), refused],
      100,
    ).line?.id,
  ).toBe(refused.id);
});

it("a running skill and a place nearby speak in the line too, and stay sent away", () => {
  const said = createMessageMemory(),
    line = (skill: string | undefined, t: number, near = false) =>
      said.read(
        gameMessages({
          skill,
          near: near
            ? { id: "gate", name: "Bise", text: "Near", lasting: true }
            : undefined,
          select: () => {},
        }),
        t,
      );
  expect(line("At 130%: Reactor 63%", 0, true).line?.text).toBe(
    "At 130%: Reactor 63%",
  );
  const { id } = line("At 130%: Reactor 62%", 1000).line!;
  said.dismiss(id);
  const now = line("At 130%: Reactor 9%", 2000, true);
  expect(now.signs.map((m) => m.text)).toEqual(["At 130%: Reactor 9%"]);
  expect(now.line).toMatchObject({
    title: "BISE",
    action: { label: "Select" },
  });
  // Nothing else is chosen: it stays until the place is chosen or left behind.
  expect(line(undefined, 60_000, true).line?.title).toBe("BISE");
});

it("station security speaks in the line, and again when it is serious", () => {
  const says = (security: string) => gameMessages({ security })[0]!,
    first = says("Reported · Private area · Please leave"),
    last = says("Last warning · Leave now");
  expect(first).toMatchObject({
    ...{ title: "Station security", tone: "warning" },
    text: "Reported. Private area. Please leave",
  });
  expect(says("Private area · Please leave").id).toBe(first.id);
  expect(last.id).not.toBe(first.id);
  expect(last.tone).toBe("danger");
});

it("is spoken in whole sentences, also without a title", () => {
  const skill = { ...say("skill"), title: undefined, text: "Guns are locked" };
  expect(saidOf(skill, "open")).toBe("Guns are locked. Press to open");
  expect(
    saidOf(
      { ...say("pirate"), title: "Pirate", advice: "Fly away. It waits." },
      "fold",
    ),
  ).toBe("Pirate. Fly away. It waits. Press to fold");
});

it("a new offer with the same title opens after the previous one was folded", () => {
  const memory = createMessageMemory();
  const show = (id: string) =>
    gameMessages({
      notice: {
        title: "Demand",
        lines: ["Pay or flee"],
        folds: true,
        action: { id, label: "Pay", run: () => {} },
      },
    });
  const first = memory.read(show("offer-one"), 0).line!;
  memory.dismiss(first.id);
  expect(memory.read(show("offer-one"), 100).line).toBeUndefined();
  expect(memory.read(show("offer-two"), 200).line?.action?.id).toBe(
    "offer-two",
  );
});

it("shows one passing docking event per completed visit, even with repeated paints", () => {
  const memory = createMessageMemory();
  const read = (docking: string, now: number) =>
    memory.read(gameMessages({ docking }), now, false, 3).lines;
  expect(read("wren:1", 0)).toEqual([
    expect.objectContaining({
      id: "docking:wren:1",
      title: "Docking complete",
      event: true,
      tone: "good",
    }),
  ]);
  expect(read("wren:1", 2000)).toHaveLength(1);
  expect(read("wren:1", 5100)).toHaveLength(0);
  expect(read("wren:2", 6200)).toHaveLength(1);
});

it("consecutive event notices with the same title and distinct ids both appear", () => {
  const memory = createMessageMemory();
  const receipt = (id: string, detail: string) =>
    gameMessages({
      notice: {
        id,
        event: true,
        title: "Salvage stored",
        lines: [detail],
        short: detail,
        icon: "cargo",
        tone: "good",
        seconds: 6,
        knownS: 0,
      },
    });
  const first = memory.read(
    receipt("salvage-receipt:1", "10 Iron Ore -> Small crate"),
    0,
  ).line!;
  expect(first.id).toBe("salvage-receipt:1");
  expect(first.tone).toBe("good");
  const second = memory.read(
    receipt("salvage-receipt:2", "8 Iron Ore -> Small crate"),
    1000,
    false,
    3,
  ).lines;
  expect(second.map((m) => m.id)).toEqual([
    "salvage-receipt:1",
    "salvage-receipt:2",
  ]);
});
