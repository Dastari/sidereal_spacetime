import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { STARTER_PILOT_POSE } from "../../../scripts/native-starter-smoke";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { saveShipMotion } from "./ship-place";
import {
  allShipMotions,
  shipMotionOf,
  type ShipMotionRow,
} from "./ship-motion";
import { saveCharge, saveFuel, tanksOf } from "./ship-running";
import { syncPowerLevels } from "./ship-power-level";
import { syncFuel } from "./shown-figures";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import {
  VIEW_NAMES,
  answer,
  comparing,
  show,
} from "./view-scenario-test-support";

const TABLES = [
  "shipPlace",
  "shipCell",
  "systemPlace",
  "spaceContacts",
  "shipVicinity",
  "shipPowerLevel",
  "shipBurnerShown",
  "shipBurnerMeter",
  "shipFuelShown",
  "shipFuelMeter",
  "shipPowerMeter",
  "shipPingCharge",
  "shipTanksShown",
  "scannerSight",
  "viewMark",
] as const;
const json = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? `${v}n` : v));
/** Reports every row a view gets to see, by its content. */
function watched(ctx: any, read: (row: string) => void) {
  const seen = <T>(row: T) => {
    if (row) read(json(row));
    return row;
  };
  const table = (real: any) =>
    new Proxy(
      {},
      {
        get(_t, member: string) {
          const value = real[member];
          if (member === "iter") return () => [...real.iter()].map(seen);
          if (typeof value === "function") return value.bind(real);
          if (!value || typeof value !== "object") return value;
          return {
            find: (key: unknown) => seen(value.find(key)),
            filter: (key: unknown) => [...value.filter(key)].map(seen),
          };
        },
      },
    );
  const cache = new Map<string, unknown>();
  return {
    ...ctx,
    db: new Proxy(
      {},
      {
        get(_t, name: string) {
          if (!ctx.db[name]) return ctx.db[name];
          if (!cache.has(name)) cache.set(name, table(ctx.db[name]));
          return cache.get(name);
        },
      },
    ),
  };
}

const cellOf = (x: number, y: number) => {
  const { cellX, cellY } = spatialCell({ x, y });
  return { cellX: BigInt(cellX), cellY: BigInt(cellY) };
};
const NAMES = ["pilot", "guest", "watcher", "visitor"] as const;
type Name = (typeof NAMES)[number];

describe("a flight with a pilot, a guest, a ship beside it and a visitor in Keystone", () => {
  const different: string[] = [],
    untrue: string[] = [],
    seen = new Map<string, Set<string>>(),
    fuel: Record<"pilot" | "guest", string[]> = { pilot: [], guest: [] },
    guestTanks: string[] = [],
    guestPower: { tick: string; corePowered: boolean }[] = [],
    runs: Record<string, Record<Name, Set<string>>> = {};
  let moments = 0,
    failure = "";

  beforeAll(() => {
    const world = createWorldTestContext(),
      { harness } = world,
      db = harness.db as any;
    world.configureStarterPrefab();
    const sessions = {} as Record<Name, TestSession>,
      ids = {} as Record<Name, string>,
      ships = {} as Record<Name, string>;
    const tell = (what: string) => {
      moments++;
      const power = (["pilot", "guest"] as const).map((who) =>
        (
          JSON.parse(
            show("ownShipPower", harness.viewContext(sessions[who].auth)),
          ) as {
            shipId: string;
            tick: string;
            corePowered: boolean;
            generationW: number;
            energyJ: number;
            shortJson: string;
          }[]
        ).find((row) => row.shipId === ships.pilot),
      );
      if (power[0] && power[1]) {
        const read = (who: "pilot" | "guest", name: string) =>
          json(
            (
              JSON.parse(
                show(name, harness.viewContext(sessions[who].auth)),
              ) as { shipId: string }[]
            ).filter((row) => row.shipId === ships.pilot),
          );
        for (const who of ["pilot", "guest"] as const)
          fuel[who].push(read(who, "ownShipPropellant"));
        guestTanks.push(read("guest", "ownShipTanks"));

        // Which parts are short is for the owner and the crew (#337).
        if (power[1].shortJson) untrue.push(`${what}: a guest reads the parts`);
        // So is how far the ship can be detected.
        const dark = power[0].generationW === 0 && power[0].energyJ === 0;
        const hidden = {
          shortJson: "",
          signalThermal: -1,
          signalEm: -1,
          demandW: -1,
          generationW: dark ? 0 : -1,
          energyJ: dark ? 0 : -1,
        };
        if (json({ ...power[1], ...hidden }) !== json(power[1]))
          untrue.push(`${what}: a guest reads private meters`);
        const [mine, theirs] = [
          { ...power[0], ...hidden, tick: "" },
          { ...power[1], ...hidden, tick: "" },
        ];
        if (json(mine) !== json(theirs)) untrue.push(`${what}: power figures`);
        guestPower.push(power[1]);
      }
      for (const who of NAMES) {
        // Without the rows views measure and check the clock for themselves, as before #512.
        const ask = comparing(harness.viewContext(sessions[who].auth), TABLES);
        for (const name of VIEW_NAMES) {
          const { now, same } = ask(name);
          if (!same || now.startsWith("threw"))
            different.push(`${what}: ${name} for ${who}`);
          if (!seen.has(name)) seen.set(name, new Set());
          seen.get(name)!.add(now);
        }
      }
    };
    const act = (auth: any, what: string, run: (ctx: any) => void) => {
      // The test database hides an error thrown while it is in use; keep the real one.
      let reason = "";
      try {
        harness.withReducerTx(auth, (ctx) => {
          try {
            run(ctx);
          } catch (error) {
            reason = String((error as Error).stack);
            throw error;
          }
        });
      } catch (error) {
        throw Error(`${what}: ${reason || String(error)}`);
      }
    };
    const as = (who: Name, what: string, run: (ctx: any) => void) => {
      act(sessions[who].auth, what, run);
      tell(what);
    };
    const operator = (what: string, run: (ctx: any) => void) => {
      act(world.operatorAuth, what, run);
      tell(what);
    };
    const motion = (who: Name) => shipMotionOf<ShipMotionRow>(db, ships[who])!;
    /** After every step the rows say where everything is. */
    const step = (what: string, ticks = 1, look = true) => {
      for (let i = 1; i <= ticks; i++) {
        world.stepWorldTicks(1);
        if (!look && i < ticks) continue;
        for (const row of allShipMotions<ShipMotionRow>(db)) {
          const cell = db.shipCell.shipId.find(row.shipId);
          if (
            db.shipPlace.shipId.find(row.shipId)?.systemId !== row.systemId ||
            cell?.cellX !== row.cellX ||
            cell?.cellY !== row.cellY
          )
            untrue.push(`${what}, step ${i}: ${row.shipId}`);
        }
        if (look) tell(`${what}, step ${i}`);
      }
    };
    let sequence = 0n;
    const fly = (throttle: number, turn: number) =>
      act(sessions.pilot.auth, "fly", (ctx) =>
        worldModule.setIntent(ctx, {
          sequence: ++sequence,
          throttle,
          turn,
          dx: 0,
          dy: 0,
          sprint: false,
        }),
      );
    const tables = Object.keys(worldModule.default.schemaType.tables);
    const contents = () => {
      const rows = new Set<string>();
      for (const name of tables)
        for (const row of db[name]?.iter() ?? []) rows.add(json(row));
      return rows;
    };
    /** Which views SpacetimeDB runs again: those that read a row which the step replaced. */
    const measure = (what: string, ticks: number, before = () => {}) => {
      const result = Object.fromEntries(
        NAMES.map((who) => [who, new Set<string>()]),
      ) as Record<Name, Set<string>>;
      for (let i = 0; i < ticks; i++) {
        before();
        const reads: [Name, string, Set<string>][] = [];
        for (const who of NAMES)
          for (const name of VIEW_NAMES) {
            const rows = new Set<string>();
            show(
              name,
              watched(harness.viewContext(sessions[who].auth), (row) =>
                rows.add(row),
              ),
            );
            reads.push([who, name, rows]);
          }
        world.stepWorldTicks(1);
        const after = contents();
        for (const [who, name, rows] of reads)
          if ([...rows].some((row) => !after.has(row))) result[who].add(name);
      }
      runs[what] = result;
    };

    try {
      for (const who of NAMES) {
        sessions[who] = world.connectDevPlayer(`flight-${who}`);
        const entered = world.enterPlayer(sessions[who], `Flight ${who}`);
        ids[who] = entered.characterId;
        ships[who] = entered.shipId;
      }
      for (const who of NAMES)
        act(sessions[who].auth, "claim", (ctx) =>
          worldModule.claimInputControl(ctx, {}),
        );
      step("at the berths", 2);
      const berth = motion("pilot");
      const place = (who: Name, x: number, y: number) => {
        operator(`${who}'s ship at ${x},${y}`, (ctx) =>
          saveShipMotion(ctx.db, {
            ...shipMotionOf<ShipMotionRow>(ctx.db, ships[who])!,
            x: berth.x + x,
            y: berth.y + y,
            vx: 0,
            vy: 0,
            ...cellOf(berth.x + x, berth.y + y),
          }),
        );
        step(`${who}'s ship at ${x},${y}`);
      };
      place("guest", 40, 30);
      place("watcher", -60, 40);

      // Keystone beside them, and a tester who goes in.
      const near = motion("visitor");
      operator("a station is placed", (ctx) =>
        worldModule.operatorPlaceStation(ctx, {
          operationId: "flight-station",
          stationId: "keystone-test",
          planId: "keystone",
          planRevision: 3,
          systemId: berth.systemId,
          name: "Keystone",
          factionId: "federation",
          x: near.x - 134,
          y: near.y - 170,
          heading: 0,
          stage: "testers",
        }),
      );
      operator("the visitor may test", (ctx) =>
        worldModule.operatorSetStationTester(ctx, {
          operationId: "flight-tester",
          characterId: ids.visitor,
          allowed: true,
        }),
      );
      step("beside Keystone");
      operator("the visitor is on Keystone", (ctx) =>
        worldModule.operatorPlaceCharacter(ctx, {
          operationId: "flight-visit",
          characterId: ids.visitor,
          stationId: "keystone-test",
          roomId: "wharf",
        }),
      );
      step("the visitor is in Keystone", 2);

      // The guest comes aboard.
      const instance = db.constructionInstance.id.find(ships.pilot)!;
      as("pilot", "the pilot invites the guest", (ctx) =>
        worldModule.grantShipPassenger(ctx, {
          shipId: ships.pilot,
          granteeId: ids.guest,
          expectedInstanceRevision: instance.revision,
          expectedFlightRevision: ctx.db.constructionFlightBinding.shipId.find(
            ships.pilot,
          )!.revision,
          durationSeconds: 3600,
          operationId: "flight-invite",
        }),
      );
      const grant = [
          ...db.constructionPassengerGrant.by_grantee.filter(
            sessions.guest.identity,
          ),
        ][0]!,
        at = db.constructionLocation.characterId.find(ids.guest)!;
      as("guest", "the guest boards", (ctx) =>
        worldModule.boardShipPassenger(ctx, {
          grantId: grant.id,
          expectedGrantRevision: grant.revision,
          expectedVisitId: at.visitId,
          expectedLocationRevision: at.revision,
          expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
            ids.guest,
          )!.revision,
          operationId: "flight-board",
        }),
      );
      step("aboard");

      const [localX, localY] = STARTER_PILOT_POSE.approach;
      operator(
        "the pilot walks to the helm",
        (ctx) =>
          void saveCharacter(ctx, {
            ...ctx.db.character.id.find(ids.pilot)!,
            localX,
            localY,
          }),
      );
      step("at the helm");
      const helm = (
        worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
      )(harness.viewContext(sessions.pilot.auth))[0]!;
      as("pilot", "the pilot sits down", (ctx) =>
        worldModule.enterAuthoredPilot(ctx, {
          stationId: helm.stationId,
          expectedStationRevision: helm.stationRevision,
          operationId: "flight-helm",
        }),
      );
      step("seated", 25, false);
      tell("seated");
      measure("rest", 3);

      let i = 0;
      const steer = () => fly(i++ % 8 < 4 ? 0.5 : -0.5, 0.3);
      for (let n = 0; n < 6; n++) {
        steer();
        step(`flying ${n}`);
      }
      measure("flight", 4, steer);

      // Over the border of a map cell, and other ships in and out of range.
      const shift = (what: string, change: object) =>
        operator(what, (ctx) => {
          const at = {
            ...shipMotionOf<ShipMotionRow>(ctx.db, ships.pilot)!,
            ...change,
          };
          saveShipMotion(ctx.db, { ...at, ...cellOf(at.x, at.y) });
        });
      const from = motion("watcher");
      for (const away of [240, 249.9, 250.1, 600, 3000, 9000, 40_000]) {
        shift(`${away} m away`, { x: from.x + away, y: from.y });
        step(`${away} m away`);
      }
      shift("coming back fast", { x: from.x + 9000, vx: -3000 });
      step("coming back fast", 5);
      shift("beside the watcher", { x: from.x + 60, vx: 0, vy: 0 });
      step("beside the watcher");
      // Through the edge of a scanner's range, and turning beside another ship.
      for (const [away, heading] of [
        [120, 0],
        [160, 1.5],
        [200, 3],
        [330, 4.5],
        [399, 0.5],
      ] as const) {
        shift(`${away} m away, turned`, { x: from.x + away, heading });
        step(`${away} m away, turned`);
      }
      shift("back beside the watcher", { x: from.x + 60, heading: 0 });

      // A rock that somebody pushed.
      const rock = [...db.systemBody.iter()].find((b: any) => !b.charted)!,
        drift = db.bodyWorldMotion.bodyId.find(rock.id)!;
      shift("near a rock", { x: drift.x + 60, y: drift.y + 60 });
      operator(
        "a rock drifts",
        (ctx) => void ctx.db.bodyWorldMotion.bodyId.update({ ...drift, vx: 5 }),
      );
      step("a rock drifts", 3);

      // Power: devices off and on, a stale compile, and the whole fleet refused.
      operator("the systems are dirty", (ctx) =>
        markShipSystemsDirty(ctx, ships.pilot, "damage"),
      );
      step("compiled again", 2);
      for (const litres of [100.04, 99.96, 99.94, 7.55])
        operator(`${litres} litres left`, (ctx) => {
          saveFuel(
            ctx.db,
            ships.pilot,
            tanksOf(ctx.db, ships.pilot).map((tank) => ({
              ...tank,
              remainingL: litres,
            })),
          );
          syncFuel(ctx.db, ships.pilot);
        });
      step("little fuel", 2);
      const everything = (enabled: boolean) =>
        operator(`every device ${enabled ? "on" : "off"}`, (ctx) => {
          for (const device of [
            ...ctx.db.shipPowerDevice.by_ship.filter(ships.pilot),
          ]) {
            const old = ctx.db.shipDeviceSwitch.deviceId.find(device.id),
              row = {
                deviceId: device.id,
                shipId: ships.pilot,
                enabled,
                revision: (old?.revision ?? 0n) + 1n,
              };
            if (old) ctx.db.shipDeviceSwitch.deviceId.update(row);
            else ctx.db.shipDeviceSwitch.insert(row);
          }
          const { stores } = ctx.db.shipRunningOrder.shipId.find(ships.pilot)!;
          saveCharge(
            ctx.db,
            ships.pilot,
            stores.map((id: string) => ({ id, energyJ: 0 })),
          );
        });
      everything(false);
      step("without power", 4);
      if (db.shipPowerState.shipId.find(ships.pilot)?.corePowered)
        untrue.push("the power did not fail");
      everything(true);
      step("with power", 4);
      const clock = db.shipPowerClock.id.find(0)!;
      operator("the fleet is refused", (ctx) => {
        ctx.db.shipPowerClock.id.update({ ...clock, admissionValid: false });
        syncPowerLevels(ctx.db, { ...clock, admissionValid: false }, []);
      });
      step("the fleet is solved again", 2);

      // The release that adds the tables, and rows that are wrong or left over.
      const empty = (what: string) =>
        operator(what, (ctx) => {
          for (const name of TABLES) {
            const key =
              name === "systemPlace" ||
              name === "viewMark" ||
              name === "shipBurnerMeter" ||
              name === "shipFuelMeter" ||
              name === "shipPingCharge" ||
              name === "shipPowerMeter"
                ? "id"
                : name === "spaceContacts" || name === "scannerSight"
                  ? "observerId"
                  : "shipId";
            for (const row of [...ctx.db[name].iter()])
              ctx.db[name][key].delete(row[key]);
          }
        });
      empty("the release adds the tables");
      step("after the release");
      for (const name of TABLES)
        // Engine heat is written when it changes; legacy shown tables are superseded by meters.
        if (
          name !== "shipBurnerShown" &&
          name !== "shipBurnerMeter" &&
          name !== "shipFuelShown" &&
          !db[name].count()
        )
          untrue.push(`${name} was not filled`);
      // An operator's SQL goes around every function: right again within a second.
      act(world.operatorAuth, "sql", (ctx) =>
        ctx.db.shipWorldMotion.shipId.update({
          ...shipMotionOf<ShipMotionRow>(ctx.db, ships.watcher)!,
          motionId: 0,
          x: from.x + 20_000,
          ...cellOf(from.x + 20_000, from.y),
        }),
      );
      step("moved with SQL", 20, false);
      tell("a second after the SQL");
      place("watcher", -60, 40);

      operator("the visitor walks to the berth board", (ctx) =>
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(ids.visitor)!,
          localX: 124,
          localY: 133,
        }),
      );
      as("visitor", "the visitor goes back by the shuttle", (ctx) =>
        worldModule.leaveStation(ctx, {}),
      );
      step("the visitor is back", 2);
      world.disconnectPlayer(sessions.watcher);
      tell("the watcher's connection is gone");
      step("the watcher is away", 2);
      sessions.watcher = world.reconnectDevPlayer(sessions.watcher);
      world.enterPlayer(sessions.watcher, "Flight watcher");
      tell("the watcher is back");
      step("the watcher is back", 2);
    } catch (error) {
      failure = String((error as Error).stack);
    }
  }, 300_000);

  test("every view shows everybody the same as without the remembered rows", () => {
    expect(failure).toBe("");
    expect(different).toEqual([]);
    expect(moments).toBeGreaterThan(60);
    // The scenario really exercises the views that take the short way.
    for (const name of [
      "ownShipPower",
      "visibleShipMotion",
      "visibleShipSystemEffects",
      "visibleShipDescriptions",
      "visibleShipLogic",
      "visibleBodyMotion",
      "ownStationVisit",
      "ownAfterburner",
      "ownScannerContacts",
      "ownShipPropellant",
      "ownShipTanks",
      "visibleShipExhaust",
    ])
      expect(seen.get(name)?.size, name).toBeGreaterThan(1);
  });
  test("the rows say where every ship is", () => {
    expect(untrue).toEqual([]);
  });
  test("a passenger sees the lights and screens go out without receiving the grid meters or clock", () => {
    expect(guestPower.length).toBeGreaterThan(30);
    expect(new Set(guestPower.map((p) => p.corePowered)).size).toBe(2);
    expect(new Set(guestPower.map((p) => p.tick)).size).toBe(1);
  });
  test("a passenger receives neither the fuel total nor individual tanks during flight", () => {
    expect(fuel.guest.length).toBeGreaterThan(30);
    expect(fuel.pilot.at(-1)).toContain("remainingL");
    expect(new Set(fuel.pilot).size).toBeGreaterThan(5);
    expect(new Set(fuel.guest)).toEqual(new Set(["[]"]));
    expect(new Set(guestTanks)).toEqual(new Set(["[]"]));
  });
  // A view on these lists runs again at every step. Add one only when a player must see a figure
  // that really changes at every step.
  test("a step runs only the views that show something new", () => {
    const listed = (what: string) =>
      Object.fromEntries(
        NAMES.map((who) => [who, [...(runs[what]?.[who] ?? [])].sort()]),
      );
    // The fuel line shows a tenth of a litre and a plume a sixteenth of full thrust: in these few
    // steps each of them changes at least once.
    const engines = ["ownShipPropellant"],
      // The far marks of the scanner plot are looked at once a second.
      scanner = ["ownTargetIntel"],
      // The first one is for pages opened before release 45, the last two for those before release 51.
      // Without area passes (#1787, off here) the near ones show all of it.
      outside = [
        "visibleActuatorExhaust",
        "nearShipExhaust",
        "nearShipMotion",
        "visibleShipExhaust",
        "visibleShipMotion",
      ],
      // The Watch flies its round in the hall where the visitor stands.
      patrol = ["visibleDrones"];
    expect(listed("rest")).toEqual({
      pilot: [],
      guest: [],
      watcher: [],
      visitor: patrol,
    });
    expect(listed("flight")).toEqual({
      pilot: [
        ...engines,
        ...scanner,
        ...outside,
        "ownActuatorOutputs",
        "ownAuthoredFlightActuators",
        "ownRearmStation",
        "ownShips",
      ].sort(),
      guest: [...outside].sort(),
      watcher: [...scanner, ...outside].sort(),
      visitor: [...outside, ...patrol].sort(),
    });
  });
});

test("every write of a ship's motion outside physics goes through ship-place.ts", () => {
  const here = new URL("./", import.meta.url);
  const sources = readdirSync(here)
    .filter((f) => f.endsWith(".ts") && !/test/.test(f))
    .sort()
    .map((f) => [f, readFileSync(new URL(f, here), "utf8")] as const);
  const writes = (pattern: RegExp) =>
    sources.filter(([, text]) => pattern.test(text)).map(([f]) => f);
  expect(
    writes(/\b(writeShipMotion|insertShipMotion)\b/),
    "use saveShipMotion or addShipMotion",
  ).toEqual(["shared-world-physics.ts", "ship-motion.ts", "ship-place.ts"]);
  // The exact motion is in a small row: the wide one may be a second old.
  expect(
    writes(
      /\b(shipWorldMotion|shipMotion)\??\s*\.\s*(insert|iter|shipId|id|by_)/,
    ),
    "read a ship with ship-motion.ts",
  ).toEqual(["ship-motion.ts"]);
  expect(
    writes(/\.shipPowerState\s*\.(insert|shipId\s*\.(update|delete))\b/),
    "the level must follow",
  ).toEqual(["ship-power.ts", "ship-running.ts"]);
  // Physics runs inside the world step, which measures again. The others call bodiesChanged.
  expect(
    writes(/\.bodyWorldMotion\s*\.(insert|bodyId\s*\.(update|delete))\b/),
  ).toEqual([
    "shared-world-physics.ts",
    "shared-world.ts",
    "solar-system-migration.ts",
    "star-system.ts",
    "system-map.ts",
  ]);
  // Fuel, heat and charge live in the small rows: the wide ones may be old (ship-running.ts).
  expect(
    writes(/\bship(Running|Charge|RunningOrder)\s*[?.]*\.(insert|shipId)\b/),
    "use ship-running.ts",
  ).toEqual(["ship-running.ts", "shown-figures.ts"]);
  expect(
    writes(/\bshipPropellant\s*\.(by_ship|iter|id\s*\.find)\b/),
    "use tanksOf",
  ).toEqual(["ship-running.ts"]);
  expect(
    writes(/\bshipAfterburner\s*\.(iter|shipId\s*\.find)\b/),
    "use burnerOf",
  ).toEqual(["ship-running.ts", "shown-figures.ts"]);
  expect(
    writes(/\bshipPowerDevice\s*\.(by_ship|iter)\b/),
    "use devicesOf for what a device stores",
  ).toEqual(["repair-bay.ts", "ship-running.ts", "ship-switches.ts"]);
  // The figures that views show must follow the exact ones (shown-figures.ts).
  expect(
    writes(/\.shipAfterburner\s*\.(insert|shipId\s*\.(update|delete))\b/),
    "use saveAfterburner",
  ).toEqual(["ship-running.ts"]);
  expect(
    writes(/shipAfterburner\s*\.(insert|shipId\s*\.(update|delete))\b/),
  ).toEqual(["ship-running.ts", "shown-figures.ts"]);
  expect(
    writes(/\.shipPropellant\s*\.(insert|id\s*\.(update|delete))\b/),
    "call syncFuel",
  ).toEqual(["ship-power.ts", "ship-propellant.ts", "ship-running.ts"]);
  expect(
    writes(
      /\.actuatorOutput\s*\.(insert|id\s*\.(update|delete))\b|(insert|update|delete)Part\([^"]*"constructionFlightCompiled"/,
    ),
    "call saveJets or dropJets",
  ).toEqual([
    "construction-flight-compilation.ts",
    "index.ts",
    "jump-drive.ts",
    "shared-world-physics.ts",
    "transit-gate.ts",
    "wayfarer-fixed-main-migration.ts",
  ]);
});
