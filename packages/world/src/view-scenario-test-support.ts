/**
 * A short life of three players on the real module, for tests that ask every view what it shows
 * after each thing that happens (#498). `check` runs after every committed change.
 */
import { readFileSync } from "node:fs";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { damageCharacter } from "./combat-damage";
import { respawnCharacter } from "./character-death";
import { recoverConstructionPilotAuthority } from "./construction-pilot-authority";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { logicDeviceState, shipPrefabBinding } from "./ship-logic";
import { saveShipMotion } from "./ship-place";

type View = (ctx: object) => unknown;
/** Every view the module exports, read from its source so that none is left out. */
export const VIEW_NAMES = [
  ...readFileSync(new URL("./index.ts", import.meta.url), "utf8").matchAll(
    /^export const (\w+) = db\.view\(/gm,
  ),
].map((m) => m[1]!);
/** What a view shows, in a form that can be compared; an error is a result too. */
export function show(name: string, ctx: object) {
  try {
    const rows = (worldModule as unknown as Record<string, View>)[name]!(ctx);
    return JSON.stringify(rows, (_key, value) =>
      typeof value === "bigint" ? `${value}n` : value,
    );
  } catch (error) {
    return `threw ${String(error)}`;
  }
}
/** The same without an order: clients get a set of rows. */
export function answer(name: string, ctx: object) {
  const shown = show(name, ctx);
  if (!shown.startsWith("[")) return shown;
  return (JSON.parse(shown) as unknown[])
    .map((row) =>
      JSON.stringify(row, (key, value) =>
        // The charge of a store is shown once a second, and is another one in between.
        ONCE_A_SECOND[name]?.includes(key) ? undefined : value,
      ),
    )
    .sort()
    .join("\n");
}

/** Counts how often a view reads the row that changes at every walking step. */
export function watched(ctx: any, read: () => void) {
  const real = ctx.db.character,
    watch = (index: any, method: string) => ({
      [method]: (key: unknown) => {
        read();
        return index[method](key);
      },
    });
  return {
    ...ctx,
    db: Object.create(ctx.db, {
      character: {
        value: {
          id: watch(real.id, "find"),
          by_owner: watch(real.by_owner, "filter"),
          by_ship: watch(real.by_ship, "filter"),
          iter: () => (read(), real.iter()),
          count: () => (read(), real.count()),
        },
      },
    }),
  };
}

/** The charge of a store is shown once a second, so between two showings it is not the same. */
const ONCE_A_SECOND: Record<string, readonly string[]> = {
  ownShipPowerDevices: ["energyJ", "flowW"],
  // The two signals are only in the meter: without it the view says -1.
  ownShipPower: [
    ...["energyJ", "generationW", "demandW"],
    ...["signalThermal", "signalEm"],
  ],
};
const exact = (view: string, rows: string) =>
  ONCE_A_SECOND[view]
    ? rows.replace(
        new RegExp(`"(${ONCE_A_SECOND[view].join("|")})":[^,}]+`, "g"),
        "",
      )
    : rows;

/**
 * Asks views what they show, with and without some tables. A view that never looks at one of them
 * cannot differ, so it is asked once.
 */
export function comparing(ctx: any, hidden: readonly string[]) {
  let looked = false;
  // A new one for each question: views keep what they made from a database (character-place.ts).
  const noting = () => ({
    ...ctx,
    db: Object.create(
      ctx.db,
      Object.fromEntries(
        hidden.map((table) => [
          table,
          { get: () => ((looked = true), ctx.db[table]) },
        ]),
      ),
    ),
  });
  const without = {
    ...ctx,
    db: Object.create(
      ctx.db,
      Object.fromEntries(hidden.map((table) => [table, { value: undefined }])),
    ),
  };
  return (name: string) => {
    looked = false;
    const now = answer(name, noting());
    return {
      now,
      same: !looked || exact(name, now) === exact(name, answer(name, without)),
    };
  };
}

export interface ScenarioMoment {
  world: WorldTestContext;
  sessions: Record<"owner" | "guest" | "stranger", TestSession>;
  ids: Record<"owner" | "guest" | "stranger", string>;
  what: string;
}
export function playViewScenario(check: (moment: ScenarioMoment) => void) {
  const world = createWorldTestContext(),
    { harness } = world,
    { db } = harness;
  world.configureStarterPrefab();
  const names = ["owner", "guest", "stranger"] as const;
  type Name = (typeof names)[number];
  const sessions = {} as Record<Name, TestSession>,
    ids = {} as Record<Name, string>,
    ships = {} as Record<Name, string>,
    sequence: Record<string, bigint> = {};
  const tell = (what: string) => check({ world, sessions, ids, what });
  type Tx = Parameters<Parameters<typeof harness.withReducerTx>[1]>[0];
  // The test database reports any error inside a transaction as "unreachable"; keep the real one.
  let reason = "";
  const refused = (what: string, act: () => void) => {
    try {
      act();
    } catch (error) {
      reason = `${what}: ${String(error)}`;
      throw error;
    }
  };
  const attempt = (_what: string, run: () => void) => {
    reason = "";
    try {
      run();
    } catch (error) {
      throw Error(reason || String(error));
    }
  };
  const as = (who: Name, what: string, act: (ctx: Tx) => void) => {
    attempt(what, () =>
      harness.withReducerTx(sessions[who].auth, (ctx) =>
        refused(what, () => act(ctx)),
      ),
    );
    tell(what);
  };
  const operator = (what: string, act: (ctx: Tx) => void) => {
    attempt(what, () =>
      harness.withReducerTx(world.operatorAuth, (ctx) =>
        refused(what, () => act(ctx)),
      ),
    );
    tell(what);
  };
  const step = (what: string, ticks = 1) => {
    for (let i = 0; i < ticks; i++) {
      world.stepWorldTicks(1);
      tell(`${what}, step ${i + 1}`);
    }
  };
  const claim = (who: Name) => {
    sequence[who] = 0n;
    as(who, `${who} takes the controls`, (ctx) =>
      worldModule.claimInputControl(ctx, {}),
    );
  };
  const push = (who: Name, dx: number, dy: number) =>
    as(who, `${who} pushes ${dx},${dy}`, (ctx) =>
      worldModule.setIntent(ctx, {
        sequence: (sequence[who] = (sequence[who] ?? 0n) + 1n),
        throttle: 0,
        turn: 0,
        dx,
        dy,
        sprint: false,
      }),
    );
  const body = (who: Name) => db.character.id.find(ids[who])!;
  /** Straight to a spot: only the position changes, as at a walking step. */
  const put = (who: Name, localX: number, localY: number) =>
    operator(
      `${who} at ${localX.toFixed(1)},${localY.toFixed(1)}`,
      (ctx) =>
        void saveCharacter(ctx, {
          ...ctx.db.character.id.find(ids[who])!,
          localX,
          localY,
        }),
    );

  for (const who of names) {
    sessions[who] = world.connectDevPlayer(`view-${who}`);
    const entered = world.enterPlayer(sessions[who], `View ${who}`);
    ids[who] = entered.characterId;
    ships[who] = entered.shipId;
  }
  for (const who of names) claim(who);
  step("aboard their own ships", 2);
  as("owner", "owner claims the kit", (ctx) =>
    worldModule.claimStarterKit(ctx, {}),
  );

  // The guest comes aboard the owner's ship.
  const shipId = ships.owner,
    instance = db.constructionInstance.id.find(shipId)!,
    berth = db.shipWorldMotion.shipId.find(shipId)!;
  operator("guest's ship comes near", (ctx) =>
    saveShipMotion(ctx.db, {
      ...ctx.db.shipWorldMotion.shipId.find(ships.guest)!,
      x: berth.x + 30,
      y: berth.y + 30,
    }),
  );
  const invite = (operationId: string) => {
    as("owner", "owner invites the guest", (ctx) =>
      worldModule.grantShipPassenger(ctx, {
        shipId,
        granteeId: ids.guest,
        expectedInstanceRevision: instance.revision,
        expectedFlightRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
        durationSeconds: 3600,
        operationId,
      }),
    );
    return [
      ...db.constructionPassengerGrant.by_grantee.filter(
        sessions.guest.identity,
      ),
    ][0]!;
  };
  const board = (operationId: string) => {
    const grant = invite(`${operationId}-invite`),
      at = db.constructionLocation.characterId.find(ids.guest)!;
    as("guest", "guest boards", (ctx) =>
      worldModule.boardShipPassenger(ctx, {
        grantId: grant.id,
        expectedGrantRevision: grant.revision,
        expectedVisitId: at.visitId,
        expectedLocationRevision: at.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          ids.guest,
        )!.revision,
        operationId: `${operationId}-board`,
      }),
    );
    return grant;
  };
  const grant = board("first-visit");
  step("both aboard");

  // Walking, and standing in every part of the ship with its doors shut and open.
  push("owner", 0, 1);
  push("guest", 0, -1);
  step("both walk", 3);
  push("owner", 0, 0);
  push("guest", 0, 0);
  const start = { x: body("owner").localX, y: body("owner").localY };
  const spots: [number, number][] = [];
  for (let y = -9; y <= 9; y += 3)
    for (let x = -4; x <= 4; x += 4) spots.push([x, y]);
  for (const [x, y] of spots) put("guest", x, y);
  const binding = shipPrefabBinding(db, shipId)!;
  const doors = (open: boolean) =>
    operator(open ? "doors open" : "doors shut", (ctx) => {
      for (const door of binding.logic!.doors) {
        const key = `${shipId}/${door.deviceId}`,
          row = {
            key,
            shipId,
            deviceId: door.deviceId,
            kind: "door",
            instanceRevision: instance.revision,
            stateJson: JSON.stringify({
              ...logicDeviceState(ctx.db, binding, door.deviceId)!,
              open,
            }),
            updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
          };
        if (ctx.db.shipLogicState.key.find(key))
          ctx.db.shipLogicState.key.update(row);
        else ctx.db.shipLogicState.insert(row);
      }
    });
  doors(true);
  for (const [x, y] of spots.filter((_, i) => i % 2)) put("guest", x, y);
  doors(false);
  put("guest", start.x, start.y - 1);

  // Aim, shoot, get hurt, die and come back.
  const gun = [...db.inventoryItem.by_character.filter(ids.owner)].find(
    (i) => i.definitionId === "carbine",
  )!;
  as("owner", "owner takes the carbine", (ctx) =>
    worldModule.equipInventoryItem(ctx, {
      itemId: gun.id,
      expectedRevision: ctx.db.inventoryState.characterId.find(ids.owner)!
        .revision,
      operationId: "view-equip-carbine",
    }),
  );
  as("owner", "owner aims", (ctx) =>
    worldModule.setCombatAim(ctx, { active: true, angle: 1 }),
  );
  as("owner", "owner shoots", (ctx) =>
    worldModule.fireWeaponAt(ctx, {
      itemId: gun.id,
      expectedRevision: ctx.db.weaponEnergy.itemId.find(gun.id)?.revision ?? 0n,
      operationId: "view-first-shot",
      aimAngle: 1,
      aimDistance: 5,
      aimHeight: 1.3,
    }),
  );
  step("after the shot", 2);
  // Something on the floor, and a medkit in use, for the people around to see.
  const spare = [...db.inventoryItem.by_character.filter(ids.owner)].find(
    (i) => i.id !== gun.id && !i.equipmentSlot,
  )!;
  as("owner", `owner drops ${spare.definitionId}`, (ctx) =>
    worldModule.dropInventoryItem(ctx, {
      itemId: spare.id,
      expectedRevision: ctx.db.inventoryState.characterId.find(ids.owner)!
        .revision,
      operationId: "view-drop",
    }),
  );
  operator("owner uses a medkit", (ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    ctx.db.medkitUse.insert({
      characterId: ids.owner,
      itemId: gun.id,
      definitionId: "medkit",
      startedMicros: now,
      finishMicros: now + 3_000_000n,
      seat: "",
      hand: "",
      kit: "",
      slow: false,
      patientId: "",
    });
  });
  step("medkit and dropped item", 2);
  push("owner", 0, 1);
  push("guest", 0, -1);
  step("walking near a dropped item", 2);
  push("owner", 0, 0);
  push("guest", 0, 0);
  operator("guest is hurt", (ctx) => void damageCharacter(ctx, ids.guest, 20));
  operator("guest dies", (ctx) => void damageCharacter(ctx, ids.guest, 500));
  step("guest lies dead", 2);
  operator("guest wakes", (ctx) => void respawnCharacter(ctx, ids.guest));
  step("guest is back");

  // Seated at the helm.
  const helm = db.station.shipId.find(shipId)!;
  put("owner", helm.localX, helm.localY);
  operator(
    "owner sits at the helm",
    (ctx) => void ctx.db.station.id.update({ ...helm, occupantId: ids.owner }),
  );
  step("owner is seated");
  operator("owner stands up", (ctx) => {
    recoverConstructionPilotAuthority(ctx, ids.owner, "stand");
    const seat = ctx.db.station.shipId.find(shipId)!;
    ctx.db.station.id.update({ ...seat, occupantId: undefined });
  });
  put("owner", start.x, start.y);

  // Access lost while walking, then a second visit.
  push("guest", 0, 1);
  step("guest walks");
  as("owner", "owner revokes the visit", (ctx) =>
    worldModule.revokeShipPassenger(ctx, {
      grantId: grant.id,
      expectedRevision: grant.revision,
      operationId: "view-revoke-visit",
    }),
  );
  step("guest without a visit", 2);

  // Outside.
  const entry = binding.eva.entries[0]!;
  put("owner", entry.inside[0], entry.inside[1]);
  doors(true);
  for (let i = 0; i < 12 && !db.evaBody.characterId.find(ids.owner); i++) {
    push("owner", entry.normal[0], entry.normal[1]);
    step("owner walks out");
  }
  if (!db.evaBody.characterId.find(ids.owner)) throw Error("Never got outside");
  step("owner floats", 2);

  // Gone, back, and another character of the same account.
  world.disconnectPlayer(sessions.owner);
  tell("owner's connection is gone");
  step("owner is away");
  sessions.owner = world.reconnectDevPlayer(sessions.owner);
  tell("owner is connected but not in the game");
  world.enterPlayer(sessions.owner, "View owner");
  tell("owner is back");
  as("stranger", "stranger makes a second character", (ctx) =>
    worldModule.createCrewCharacter(ctx, {
      name: "Second Stranger",
      appearanceJson: "{}",
      operationId: "view-second-character",
    }),
  );
  step("the second character", 2);
  const session = db.activeCharacterSession.owner.find(
    sessions.stranger.identity,
  )!;
  as("stranger", "stranger goes back to the first", (ctx) =>
    worldModule.selectCharacter(ctx, {
      characterId: ids.stranger,
      expectedRevision: session.revision,
      operationId: "view-select-first",
    }),
  );
  step("the first character again");
  operator(
    "guest's account is retired",
    (ctx) =>
      void ctx.db.authSession.connectionId.delete(
        sessions.guest.connectionId.toHexString(),
      ),
  );
}
