import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import {
  HIDDEN_CONTACTS,
  SCAN_FINDS,
} from "../../../packages/world/src/contraband-places";
import {
  contrabandPrompt,
  createSubstanceClock,
  openContrabandService,
  openLawService,
} from "./contraband-service";

const windows = vi.hoisted(() => ({
  read: undefined as any,
  actions: undefined as any,
}));
const create = vi.hoisted(
  () => (read: unknown, actions: unknown) => (
    Object.assign(windows, { read, actions }),
    { dispose() {} }
  ),
);
vi.mock("@sidereal/canvas-ui/contraband-window", () => ({
  createContrabandWindow: create,
}));
vi.mock("@sidereal/canvas-ui/law-window", () => ({ createLawWindow: create }));

const BILGEFIRE = "contraband-bilgefire";
const rows = (list: unknown[] = []) => ({
  iter: () => list[Symbol.iterator](),
});
const offer = (sells: boolean) => ({
  definitionId: BILGEFIRE,
  place: "A place",
  sells,
  price: 20,
  left: 3,
});
const found = (patch = {}) => ({
  characterId: "me",
  stationId: "s1",
  factionId: "security",
  stage: "open",
  goodsJson: JSON.stringify([[BILGEFIRE, 2]]),
  value: 80,
  finds: 2,
  fine: 20,
  waitMs: 120_000,
  waitLeftMs: 120_000,
  ...patch,
});
function world(patch: Record<string, unknown[]> = {}) {
  const db: Record<string, unknown> = {
    ownActiveCharacter: rows([{ characterId: "me" }]),
    ownCharacters: rows([{ id: "me", connected: true }]),
    ownCharacterWallet: rows([{ characterId: "me", credits: 90n }]),
    ownContrabandOffers: rows(),
    ownLawCase: rows(),
    ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, rows(v)])),
  };
  const reducers = {
    buyContraband: vi.fn(async (_: unknown) => {}),
    sellContraband: vi.fn(async (_: unknown) => {}),
    answerLaw: vi.fn(async (_: unknown) => {}),
    leaveInterview: vi.fn(async (_: unknown) => {}),
  };
  const connection = {
    isActive: true,
    db,
    reducers,
  } as unknown as DbConnection;
  const host = {
    close: vi.fn(),
    invalidate: vi.fn(),
    inventory: () =>
      ({
        revision: "41",
        items: [{ id: "bottle", definitionId: BILGEFIRE }],
      }) as never,
  };
  return { db, connection, reducers, host };
}
const settled = () => new Promise((done) => setTimeout(done));
beforeEach(() =>
  Object.assign(windows, { read: undefined, actions: undefined }),
);

it("shows a hidden place only when the server sent one", () => {
  expect(contrabandPrompt(world().connection)).toBeUndefined();
  const { connection } = world({ ownContrabandOffers: [offer(true)] });
  expect(contrabandPrompt(connection)).toEqual({
    panel: "contraband",
    label: "A place",
  });
});
it("asks to answer the Watch only where it can hear", () => {
  const { connection } = world({ ownLawCase: [found()] });
  const at = (room: string) =>
    contrabandPrompt(connection, { planId: "keystone", room });
  expect(at("security")?.panel).toBe("law");
  expect(at("arrivals")?.panel).toBe("law");
  expect(at("mess")).toBeUndefined();
});
it.each([true, false])("sends one trade (sells: %s)", async (sells) => {
  const w = world({ ownContrabandOffers: [offer(sells)] });
  openContrabandService(w.connection, w.host);
  expect(windows.read()).toMatchObject({
    sells,
    credits: 90,
    offers: [{ price: 20, left: 3, carried: 1 }],
  });
  windows.actions.trade(BILGEFIRE, 20);
  windows.actions.trade(BILGEFIRE, 20);
  await settled();
  const order = { expectedPrice: 20n, expectedRevision: 41n };
  if (sells)
    expect(w.reducers.buyContraband.mock.calls).toEqual([
      [expect.objectContaining({ definitionId: BILGEFIRE, ...order })],
    ]);
  else
    expect(w.reducers.sellContraband.mock.calls).toEqual([
      [expect.objectContaining({ itemId: "bottle", ...order })],
    ]);
});
it("answers the Watch and runs the clock between two rows", async () => {
  const w = world({ ownLawCase: [found()] });
  let now = 0;
  openLawService(w.connection, {
    ...w.host,
    here: () => ({ planId: "keystone", room: "security" }),
    now: () => now,
  });
  expect(windows.read()).toMatchObject({ here: true, fine: 20, finds: 2 });
  expect(windows.read().goods).toEqual([
    { definition: expect.objectContaining({ id: BILGEFIRE }), count: 2 },
  ]);
  windows.actions.answer("wait");
  await settled();
  expect(w.reducers.answerLaw).toHaveBeenCalledWith(
    expect.objectContaining({ choice: "wait", expectedRevision: 41n }),
  );
  w.db.ownLawCase = rows([]);
  w.db.ownLawCase = {
    iter: () => [found({ stage: "waiting", waitLeftMs: 60_000 })].values(),
  };
  windows.read();
  now = 700;
  expect(windows.read().waitLeftMs).toBe(59_300);
  // No row for long: the server is not counting, so neither does the clock.
  now = 90_000;
  expect(windows.read().waitLeftMs).toBe(58_500);
});
it("times a bottle on this device's clock, also when that clock is wrong", () => {
  let now = 1_000;
  const s = 1_000_000n,
    row = {
      characterId: "me",
      substanceId: BILGEFIRE,
      startedMicros: 500n * s,
      boostUntilMicros: 590n * s,
      comedownFromMicros: 590n * s,
      comedownUntilMicros: 830n * s,
    };
  const clock = createSubstanceClock(
    () => now,
    () => 9_999n * s,
  );
  expect(clock(undefined)).toEqual([]);
  expect(clock(row)).toEqual([
    { effect: "boost", name: "Bilgefire", startedAt: 1_000, endsAt: 91_000 },
  ]);
  now = 91_000;
  expect(clock(row)).toEqual([
    { effect: "comedown", startedAt: 91_000, endsAt: 331_000 },
  ]);
  now = 331_000;
  expect(clock(row)).toEqual([]);
  // Already there on arrival: 100 s have gone.
  const late = createSubstanceClock(
    () => 0,
    () => 600n * s,
  );
  expect(late(row).map((e) => e.effect)).toEqual(["comedown"]);
});

/** Everything the browser gets is built from these. */
it("knows neither the hidden places nor the chances", () => {
  const root = resolve(import.meta.dirname, "../../.."),
    folders = ["client/src"]
      .map((f) => join(root, "apps", f))
      .concat(
        ["canvas-ui", "content", "net", "render", "sim", "ui"].map((p) =>
          join(root, "packages", p, "src"),
        ),
      );
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/(?<!\.test)\.tsx?$/.test(name)) files.push(path);
    }
  };
  folders.forEach(walk);
  expect(files.length).toBeGreaterThan(500);
  const contacts = Object.values(HIDDEN_CONTACTS).flat(),
    secrets = [
      "contraband-places",
      "HIDDEN_CONTACTS",
      "SCAN_FINDS",
      ...contacts.flatMap((c) => [c.id, c.place]),
    ];
  expect(contacts.length).toBe(2);
  expect(Object.keys(SCAN_FINDS)).toEqual(["arch", "patrol"]);
  const told = files.filter((path) => {
    const text = readFileSync(path, "utf8");
    return (
      secrets.some((s) => text.includes(s)) ||
      // Nor any server file at all.
      /from "[^"]*packages\/world|from "@sidereal\/world/.test(text)
    );
  });
  expect(told).toEqual([]);
});
