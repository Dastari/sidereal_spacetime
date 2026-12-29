import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import {
  putSystemMap,
  liveSystemMap,
  nearbyFieldAsteroids,
} from "./system-map";
import { newAsteroidField, newSystemMap } from "@sidereal/content/system-map";
function fixture() {
  const owner = Identity.fromString("1".repeat(64));
  const table = (
    key: string,
    indexes: Record<string, string | string[]> = {},
  ) => {
    const rows = new Map<string, any>();
    return {
      iter: () => rows.values(),
      insert: (r: any) => {
        if (rows.has(r[key])) throw Error("duplicate");
        rows.set(r[key], r);
      },
      [key]: {
        find: (id: any) => rows.get(id),
        update: (r: any) => rows.set(r[key], r),
        delete: (id: any) => rows.delete(id),
      },
      ...Object.fromEntries(
        Object.entries(indexes).map(([name, field]) => [
          name,
          {
            filter: (value: any) =>
              [...rows.values()].filter((r) =>
                Array.isArray(field)
                  ? field.every((f, i) => r[f] === value[i])
                  : r[field] === value,
              ),
          },
        ]),
      ),
    };
  };
  const db: any = {
    stationPlanHost: table("stationId", { by_system: "systemId" }),
    stationTester: table("owner"),
    worldSystem: table("id"),
    systemZone: table("id", { by_system: "systemId" }),
    shipZoneState: table("shipId", { by_system: "systemId" }),
    systemMapDefinition: table("id"),
    systemMapEdit: table("id", { by_system: "systemId" }),
    systemBody: table("id", { by_system: "systemId" }),
    bodyWorldMotion: table("bodyId"),
    worldDrift: table("id"),
    shipWorldMotion: table("shipId", { by_system: "systemId" }),
    ship: table("id"),
    fieldAsteroid: table("id", {
      by_system: "systemId",
      by_cell: ["systemId", "cellX", "cellY"],
    }),
    worldAdmission: table("characterId", {
      by_owner: "owner",
      by_system: "systemId",
    }),
    character: table("id"),
  };
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: 1n },
  };
  const doc = newSystemMap("system");
  doc.fields = [newAsteroidField("field", 2000, 0)];
  return { ctx, db, doc };
}
test("publishing creates a persistent system, population and edit record", () => {
  const f = fixture();
  putSystemMap(f.ctx, f.doc, "first");
  expect([...f.db.fieldAsteroid.iter()]).toHaveLength(26);
  expect(liveSystemMap(f.ctx, "system").revision).toBe(1n);
  expect([...f.db.systemMapEdit.iter()][0].beforeJson).toBe("");
  expect(
    JSON.parse([...f.db.systemMapEdit.iter()][0].afterJson).fields,
  ).toHaveLength(1);
});
test("celestial edits preserve ships and update authoritative cell/height", () => {
  const f = fixture();
  f.db.worldSystem.insert({ id: "system" });
  const b = {
    id: "planet",
    systemId: "system",
    authoredKey: "Planet",
    kind: "planet",
    radius: 20,
    height: -100,
    appearance: "kept",
  };
  f.db.systemBody.insert(b);
  f.db.bodyWorldMotion.insert({
    bodyId: b.id,
    systemId: "system",
    x: 200,
    y: 200,
    cellX: 0n,
    cellY: 0n,
  });
  const ship = {
    shipId: "ship",
    systemId: "system",
    x: 0,
    y: 0,
    heading: 0,
    serverTick: 1n,
  };
  f.db.shipWorldMotion.insert(ship);
  f.db.ship.insert({ id: "ship", name: "Live ship", owner: "private" });
  const view = liveSystemMap(f.ctx, "system");
  const doc = JSON.parse(view.documentJson);
  doc.bodies[0].x = 1500;
  doc.bodies[0].height = -300;
  putSystemMap(f.ctx, doc, "edit");
  expect(f.db.bodyWorldMotion.bodyId.find("planet").cellX).toBe(3n);
  expect(f.db.systemBody.id.find("planet").height).toBe(-300);
  expect(f.db.systemBody.id.find("planet").appearance).toBe("kept");
  expect(f.db.shipWorldMotion.shipId.find("ship")).toEqual(ship);
});
test("population safety rejection leaves no changes; nearby view redacts resources", () => {
  const f = fixture();
  f.db.shipWorldMotion.insert({
    shipId: "ship",
    systemId: "system",
    x: 2000,
    y: 0,
  });
  f.doc.fields[0].width = 100;
  f.doc.fields[0].length = 100;
  f.doc.fields[0].depth = 100;
  f.doc.fields[0].density = 1000;
  expect(() => putSystemMap(f.ctx, f.doc, "edit")).toThrow("safety");
  expect([...f.db.worldSystem.iter()]).toHaveLength(0);
  expect([...f.db.fieldAsteroid.iter()]).toHaveLength(0);
  f.db.worldAdmission.insert({
    characterId: "actor",
    owner: f.ctx.sender,
    shipId: "ship",
    systemId: "system",
  });
  f.db.character.insert({
    id: "actor",
    owner: f.ctx.sender,
    connected: true,
    shipId: "ship",
  });
  f.db.fieldAsteroid.insert({
    id: "rock",
    systemId: "system",
    x: 2001,
    y: 0,
    height: 0,
    seed: 1,
    radius: 2,
    cellX: 5n,
    cellY: 0n,
    resourcesJson: '["uranium"]',
  });
  expect(nearbyFieldAsteroids(f.ctx)).toHaveLength(1);
  expect(nearbyFieldAsteroids(f.ctx)[0]).not.toHaveProperty("resourcesJson");
  f.db.character.id.update({
    id: "actor",
    owner: f.ctx.sender,
    connected: false,
    shipId: "ship",
  });
  expect(nearbyFieldAsteroids(f.ctx)).toEqual([]);
});

test("charts, zone history and the cached map respect changing station grants", async () => {
  const { systemScape, admittedSystemScapes } = await import("./system-map");
  const { ctx, db, doc } = fixture();
  const field = doc.fields[0]!;
  field.id = "keystone-ice";
  field.name = "Keystone ice field";
  field.backgroundId = "orion-veil";
  putSystemMap(ctx, doc, "edit");
  db.stationPlanHost.insert({
    stationId: "port",
    planId: "keystone",
    stage: "testers",
  });
  const owner = ctx.sender;
  db.character.insert({ id: "c", owner, shipId: "ship", connected: true });
  db.worldAdmission.insert({
    characterId: "c",
    owner,
    shipId: "ship",
    systemId: "system",
  });
  db.shipWorldMotion.insert({ shipId: "ship", systemId: "system", x: 0, y: 0 });
  const read = () => admittedSystemScapes(ctx)[0]!.regionsJson;
  const ordinary = read();
  const region = JSON.parse(ordinary);
  expect(ordinary).not.toMatch(/keystone/i);
  expect(region.charted[0].name).toBe("Ice field");
  expect(region.fields[0].id).toBe(region.charted[0].id);
  expect(region.zones[1].id).toBe(region.charted[0].id);
  db.stationTester.insert({ owner });
  const granted = JSON.parse(systemScape(ctx, "system")!.regionsJson);
  expect(granted.charted[0]).toMatchObject({
    id: field.id,
    name: field.name,
    loops: region.charted[0].loops,
  });
  db.stationTester.owner.delete(owner);
  expect(read()).toEqual(ordinary);
});

test("authorized background projection contains only presentation geometry and disappears on disconnect", async () => {
  const { admittedSystemScapes } = await import("./system-map");
  const f = fixture();
  f.doc.fields[0].backgroundId = "orion-veil";
  putSystemMap(f.ctx, f.doc, "edit");
  f.db.worldAdmission.insert({
    characterId: "c",
    owner: f.ctx.sender,
    shipId: "ship",
    systemId: "system",
  });
  f.db.character.insert({
    id: "c",
    owner: f.ctx.sender,
    shipId: "ship",
    connected: true,
  });
  f.db.shipWorldMotion.insert({
    shipId: "ship",
    systemId: "system",
    x: 0,
    y: 0,
  });
  const rows = admittedSystemScapes(f.ctx);
  expect(rows).toHaveLength(1);
  const region = JSON.parse(rows[0].regionsJson);
  expect(region.fields).toHaveLength(1);
  expect(region.fields[0]).not.toHaveProperty("resources");
  expect(region.fields[0]).not.toHaveProperty("seed");
  expect(region).not.toHaveProperty("bodies");
  f.db.character.id.update({
    ...f.db.character.id.find("c"),
    connected: false,
  });
  expect(admittedSystemScapes(f.ctx)).toEqual([]);
});

function genesisFixture() {
  const f = fixture();
  f.db.worldSystem.insert({ id: "system" });
  const body = {
    id: "planet",
    systemId: "system",
    authoredKey: "Planet",
    kind: "planet",
    radius: 20,
    height: -100,
    appearance: "desert-r014",
    seed: 117,
    massKg: 1234,
    charted: true,
    starJson: "",
  };
  const motion = {
    bodyId: "planet",
    systemId: "system",
    x: 2000,
    y: 2000,
    vx: 2,
    vy: 3,
    heading: 4,
    serverTick: 5n,
    cellX: 5n,
    cellY: 5n,
  };
  f.db.systemBody.insert(body);
  f.db.bodyWorldMotion.insert(motion);
  const doc = JSON.parse(liveSystemMap(f.ctx, "system").documentJson);
  return { ...f, body, motion, doc };
}
test("Genesis changes the same live native instance atomically and preserves motion/identity", () => {
  const f = genesisFixture();
  Object.assign(f.doc.bodies[0], {
    radius: 30,
    appearance: "ocean-r007",
    seed: 912,
    name: "Edited ocean",
  });
  putSystemMap(f.ctx, f.doc, "edit");
  expect(f.db.systemBody.id.find("planet")).toEqual({
    ...f.body,
    name: "Edited ocean",
    radius: 30,
    appearance: "ocean-r007",
    seed: 912,
  });
  expect(f.db.bodyWorldMotion.bodyId.find("planet")).toEqual(f.motion);
  const view = liveSystemMap(f.ctx, "system");
  expect(JSON.parse(view.documentJson).bodies[0]).toMatchObject({
    id: "planet",
    name: "Edited ocean",
    radius: 30,
    appearance: "ocean-r007",
    seed: 912,
  });
  expect([...f.db.systemMapEdit.iter()]).toHaveLength(1);
});
test("a star keeps what is its own, and one without it stays the same text", () => {
  const f = genesisFixture();
  f.db.systemBody.insert({
    ...{ ...f.body, id: "sun", kind: "star", authoredKey: "Sun", seed: 3901 },
    ...{ appearance: "yellow-main-sequence-r013", height: -200 },
  });
  f.db.bodyWorldMotion.insert({ ...f.motion, bodyId: "sun", x: 0, y: 0 });
  const view = liveSystemMap(f.ctx, "system")!,
    doc = JSON.parse(view.documentJson),
    sun = doc.bodies.find((b: any) => b.id === "sun");
  expect(sun).not.toHaveProperty("star");
  sun.appearance = "pulsar-r001";
  sun.star = { temperatureK: 40000, colour: "#2f6dff" };
  putSystemMap(f.ctx, doc, "edit");
  expect(f.db.systemBody.id.find("sun")).toMatchObject({
    appearance: "pulsar-r001",
    starJson: JSON.stringify(sun.star),
  });
  const after = JSON.parse(liveSystemMap(f.ctx, "system")!.documentJson);
  expect(after.bodies.find((b: any) => b.id === "sun").star).toEqual(sun.star);
});
test("Genesis rejects unapproved/type-mismatched assets and radius growth into a ship before writes", () => {
  for (const appearance of ["untrusted-asset", "yellow-main-sequence-r013"]) {
    const f = genesisFixture();
    f.doc.bodies[0].appearance = appearance;
    expect(() => putSystemMap(f.ctx, f.doc, "edit")).toThrow(/Genesis/);
    expect(f.db.systemBody.id.find("planet")).toEqual(f.body);
    expect([...f.db.systemMapEdit.iter()]).toHaveLength(0);
  }
  const f = genesisFixture();
  f.db.shipWorldMotion.insert({
    shipId: "ship",
    systemId: "system",
    x: 2200,
    y: 2000,
  });
  f.doc.bodies[0].radius = 300;
  expect(() => putSystemMap(f.ctx, f.doc, "edit")).toThrow("safety");
  expect(f.db.systemBody.id.find("planet")).toEqual(f.body);
  expect(f.db.bodyWorldMotion.bodyId.find("planet")).toEqual(f.motion);
});

test("admits the original Orion backdrop without a map row only in the seeded system", async () => {
  const {
    SHARED_SYSTEM_SEED: { systemId },
  } = await import("@sidereal/content/shared-system");
  const { admittedSystemScapes } = await import("./system-map");
  const { ctx, db } = fixture();
  db.worldAdmission.insert({
    characterId: "c",
    owner: ctx.sender,
    shipId: "ship",
    systemId,
  });
  db.character.insert({
    id: "c",
    owner: ctx.sender,
    shipId: "ship",
    connected: true,
  });
  db.shipWorldMotion.insert({ shipId: "ship", systemId, x: 0, y: 0 });
  const [row] = admittedSystemScapes(ctx);
  expect(row.backgroundId).toBe("orion-veil");
  expect(JSON.parse(row.regionsJson)).not.toHaveProperty("bodies");
  db.shipWorldMotion.shipId.update({
    shipId: "ship",
    systemId: "away",
    x: 0,
    y: 0,
  });
  expect(admittedSystemScapes(ctx)).toEqual([]);
});

test("renaming or adding a planet or moon writes its live name to systemBody (#1066)", () => {
  const f = genesisFixture();
  f.doc.bodies[0].name = "Mireille";
  f.doc.bodies.push({
    id: "new-moon-1066",
    name: "Mireille I",
    kind: "moon",
    appearance: "ice-moon-1-r002",
    seed: 7,
    radius: 8,
    height: -60,
    x: 2400,
    y: 2100,
    parentId: "planet",
  });
  putSystemMap(f.ctx, f.doc, "edit-1066");
  expect(f.db.systemBody.id.find("planet")?.name).toBe("Mireille");
  expect(f.db.systemBody.id.find("new-moon-1066")?.name).toBe("Mireille I");
});
