import { evaDockingForScene } from "./eva-tether-scene";
import { expect, it, vi } from "vitest";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import type { DbConnection } from "@sidereal/net";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { shipToWorld } from "@sidereal/sim/eva";
import { publishedExteriorModels } from "./eva";
import { openEvaLinksService } from "./eva-links-service";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";

function setup() {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.s.petrel-fleet")!;
  const exterior = {
    publishedExteriorAssetId: "prefab:" + doc.id,
    appearanceRevision: BigInt(doc.revision),
  };
  const model = publishedExteriorModels(
    exterior.publishedExteriorAssetId,
    exterior.appearanceRevision,
  )!;
  const entry = model.eva.entries.find((e) => e.airlock)!;
  const deviceId = model.logic!.doors.find(
    (d) => d.doorId === entry.id,
  )!.deviceId;
  const ship = {
    shipId: "a",
    serverTick: 20n,
    systemId: HOME_SYSTEM,
    x: 345678.5,
    y: -333444.25,
    heading: 1.2,
    vx: 2,
    vy: 3,
    omega: 0,
  };
  const partner = {
    serverTick: 20n,
    shipId: "b",
    systemId: HOME_SYSTEM,
    ...computeDockedPoseB(ship, entry, entry),
  };
  const [x, y] = shipToWorld(partner, entry.outside);
  const body = {
    characterId: "me",
    visitId: "visit",
    systemId: HOME_SYSTEM,
    serverTick: 20n,
    x,
    y,
    anchorShipId: "b",
    localX: 777,
    localY: 777,
  };
  const crew = {
    characterId: "bea",
    systemId: HOME_SYSTEM,
    name: "Bea",
    x: x + 1,
    y,
    dead: true,
  };
  const link = {
    id: "me",
    sourceCharacterId: "me",
    targetKind: "eva_body",
    targetId: "bea",
    mode: "tow",
    maxLengthM: 20,
    revision: 9n,
    systemId: HOME_SYSTEM,
  };
  const dock = {
    id: "coupling",
    shipAId: "b",
    entryAId: entry.id,
    shipBId: "a",
    entryBId: entry.id,
    state: "requested",
    systemId: HOME_SYSTEM,
    revision: 3n,
    sealPressurized: false,
  };
  const hatch = { shipId: "b", deviceId, kind: "door", open: true };
  const grant = {
    id: "pass-1",
    revision: 3n,
    shipId: "b",
    granteeId: "me",
    expiresMicros: 2_000_000n,
    issuedByYou: false,
  };
  const data = {
    ownTalents: [] as { node: string }[],
    ownRepairBays: [] as { shipId: string }[],
    visibleSkillPacts: [] as {
      kind: string;
      shipId: string;
      otherShipId: string;
    }[],
    visibleAbilityCues: [] as {
      characterId: string;
      ability: string;
      target?: string;
    }[],
    ownConstructionLocation: [] as {
      characterId: string;
      instanceId: string;
      visitId: string;
    }[],
    ownDockedBoardingRequests: [] as {
      id: string;
      linkId: string;
      isIncoming: boolean;
      requesterCharacterId: string;
      requesterName: string;
      sourceShipId: string;
      targetShipId: string;
      expiresMicros: bigint;
      revision: bigint;
    }[],
    ownPassengerVisit: [] as {
      characterId: string;
      shipId: string;
      visitId: string;
      revision: bigint;
    }[],
    currentInteriorCrew: [] as {
      characterId: string;
      shipId: string;
      name: string;
    }[],
    ownShipPower: [] as { shipId: string; instanceRevision: bigint }[],
    ownConstructionInstances: [{ id: "a", revision: 6n }],
    ownStationVisit: [] as {
      characterId: string;
      stationId: string;
      returnShipId: string;
    }[],
    ownCharacters: [{ id: "me", shipId: "a", connected: true }],
    ownWorldAdmission: [
      { characterId: "me", shipId: "a", systemId: HOME_SYSTEM, revision: 1n },
    ],
    ownCharacterVitals: [{ characterId: "me", state: "active" }],
    ownAuthoredFlights: [] as {
      shipId: string;
      revision?: bigint;
      flightAdmitted: boolean;
      active: boolean;
      seatState: string;
    }[],
    ownShips: [{ id: "a", name: "Alpha" }],
    visibleShipTows: [] as { shipId: string; endsMicros: bigint }[],
    visibleShipMotion: [ship, partner],
    visibleShipDescriptions: [
      { ...exterior, shipId: "a", displayName: "Alpha" },
      { ...exterior, shipId: "b", displayName: "Bravo" },
    ],
    visibleShipLogic: [hatch],
    ownPassengerGrants: [] as (typeof grant)[],
    ownEvaBody: [] as (typeof body)[],
    visibleEvaBodies: [crew],
    ownEvaTetherLinks: [] as (typeof link)[],
    visibleEvaTetherLinks: [] as (typeof link)[],
    ownShipDockingLinks: [] as (typeof dock)[],
    visibleShipDockingLinks: [] as (typeof dock)[],
  };
  const reducers = {
    callShipTow: vi.fn(),
    sendRepairDrones: vi.fn(),
    requestDockedBoarding: vi.fn(),
    acceptDockedBoardingRequest: vi.fn(),
    cancelDockedBoardingRequest: vi.fn(),
    grantShipPassenger: vi.fn(),
    revokeShipPassenger: vi.fn(),
    returnShipPassenger: vi.fn(),
    requestShipDock: vi.fn(),
    acceptShipDock: vi.fn(),
    undockShip: vi.fn(),
    attachEvaTether: vi.fn(),
    setEvaTetherMode: vi.fn(),
    detachEvaTether: vi.fn(),
    boardTetheredRescue: vi.fn(),
  };
  const connection = {
    isActive: true,
    db: Object.fromEntries(
      Object.entries(data).map(([name, rows]) => [
        name,
        {
          iter: () => rows.values(),
          shipId: {
            find: (id: string) =>
              (rows as { shipId?: string }[]).find((r) => r.shipId === id),
          },
        },
      ]),
    ),
    reducers,
  };
  const close = vi.fn(),
    invalidate = vi.fn();
  const requested = vi.fn();
  const { display, dispose } = openEvaLinksService(
    connection as unknown as DbConnection,
    close,
    invalidate,
    requested,
  );
  function paint() {
    const buttons = new Map<string, () => Promise<void>>();
    const lines: string[] = [];
    display.draw(
      serviceTestUi(
        {
          text(text: string) {
            lines.push(text);
          },
          paragraph(text: string) {
            lines.push(text);
          },
          button(
            _id: string,
            label: string,
            _r: unknown,
            run: () => Promise<void>,
            options: { disabled?: boolean },
          ) {
            if (!options.disabled) buttons.set(label, run);
          },
        },
        { width: 1000, height: 850 },
      ),
    );
    return {
      text: lines.join(" "),
      buttons: [...buttons.keys()],
      get: (start: string) =>
        buttons.get([...buttons.keys()].find((b) => b.startsWith(start))!)!,
    };
  }
  return {
    data,
    connection,
    reducers,
    requested,
    close,
    display,
    dispose,
    invalidate,
    paint,
    body,
    crew,
    ship,
    partner,
    entry,
    dock,
    link,
    hatch,
    grant,
  };
}

it("uses published facing collars and rechecks motion, actor authority and admission before requesting", async () => {
  const { data, partner, paint, reducers, entry, requested } = setup();
  const request = paint().get("Request docking");
  partner.vx += 5;
  await request();
  expect(paint().text).toContain("Relative docking speed");
  expect(reducers.requestShipDock).not.toHaveBeenCalled();
  partner.vx -= 5;
  data.ownShips.length = 0;
  expect(paint().buttons).toEqual([]);
  data.ownAuthoredFlights.push({
    shipId: "a",
    flightAdmitted: true,
    active: true,
    seatState: "seated",
  });
  const current = paint().get("Request docking");
  data.ownWorldAdmission[0].revision++;
  await current();
  expect(reducers.requestShipDock).not.toHaveBeenCalled();
  expect(requested).not.toHaveBeenCalled();
  await paint().get("Request docking")();
  expect(requested).toHaveBeenCalledExactlyOnceWith(
    "Bravo, requesting docking.",
  );
  expect(reducers.requestShipDock).toHaveBeenCalledWith({
    shipId: "a",
    targetShipId: "b",
    entryId: entry.id,
    targetEntryId: entry.id,
    operationId: expect.any(String),
  });
  data.visibleShipDescriptions[1].appearanceRevision++;
  expect(paint().buttons).toEqual([]);
});

it("a drone foreman sends the drones to the docked ship, and calls them back", async () => {
  const { data, dock, paint, reducers } = setup();
  data.ownTalents.push({ node: "drone-foreman" });
  data.ownRepairBays.push({ shipId: "a" });
  dock.state = "docked";
  const offer = "Send your repair drones to Bravo";
  expect(paint().buttons).not.toContain(offer);
  data.visibleShipDockingLinks.push(dock);
  await paint().get(offer)();
  expect(reducers.sendRepairDrones).toHaveBeenCalledWith({ shipId: "b" });
  data.visibleAbilityCues.push({ characterId: "me", ability: "drone-foreman" });
  expect(paint().text).toContain("Waiting until the other owner says yes.");
  data.visibleAbilityCues.length = 0;
  data.visibleSkillPacts.push({
    ...{ kind: "drone-foreman", shipId: "a", otherShipId: "b" },
  });
  expect(paint().buttons).not.toContain(offer);
  await paint().get("Call back your repair drones")();
  expect(reducers.sendRepairDrones).toHaveBeenLastCalledWith({ shipId: "" });
});

it("archives only the collar replies the character sends", async () => {
  const { data, dock, paint, requested } = setup();
  data.ownShipDockingLinks.push(dock);
  await paint().get("Accept")();
  await paint().get("Decline")();
  Object.assign(dock, { shipAId: "a", shipBId: "b" });
  await paint().get("Cancel")();
  expect(requested.mock.calls.flat()).toEqual([
    "Bravo, docking accepted.",
    "Bravo, docking declined.",
    "Bravo, cancelling the docking request.",
  ]);
});

it("only lets the recipient accept and deduplicates active dock links from both views", async () => {
  const { data, dock, paint, reducers } = setup();
  data.ownShipDockingLinks.push(dock);
  expect(paint().buttons).toEqual([
    "Accept docking",
    "Decline docking",
    "Call a tow",
  ]);
  await paint().get("Accept")();
  expect(reducers.acceptShipDock).toHaveBeenCalledWith({
    linkId: dock.id,
    expectedRevision: 3n,
    operationId: expect.any(String),
  });
  Object.assign(dock, { shipAId: "a", shipBId: "b" });
  expect(paint().buttons).toEqual(["Cancel request", "Call a tow"]);
  const cancel = paint().get("Cancel");
  Object.assign(dock, { state: "docked", sealPressurized: true, revision: 4n });
  data.visibleShipDockingLinks.push(dock);
  await cancel();
  expect(reducers.undockShip).not.toHaveBeenCalled();
  expect(paint().text.match(/air between the ships/g)).toHaveLength(1);
  await paint().get("Undock")();
  expect(reducers.undockShip).toHaveBeenCalledWith({
    linkId: dock.id,
    expectedRevision: 4n,
    operationId: expect.any(String),
  });
  data.ownShips.length = 0;
  expect(paint().buttons).toEqual([]);
});

it("uses admitted world positions for hull and crew tethers, including incapacitated crew", async () => {
  const { body, data, crew, partner, paint, reducers } = setup();
  data.ownEvaBody.push(body);
  data.visibleEvaBodies.push(
    { ...crew, characterId: "me", name: "Self" },
    { ...crew, systemId: "other", name: "Other" },
    { ...crew, characterId: "far", x: body.x + 41, name: "Far" },
  );
  crew.x = body.x + 33.2;
  partner.heading = 0;
  partner.x = body.x + 45.5;
  partner.y = body.y;
  expect(paint().buttons.filter((t) => t.startsWith("Tether"))).toEqual([
    "Tether Bea · Incapacitated · 33.2 m",
  ]);
  await paint().get("Tether Bea")();
  expect(reducers.attachEvaTether).toHaveBeenCalledWith({
    targetKind: "eva_body",
    targetId: "bea",
    mode: "tow",
    maxLengthM: 34,
    operationId: expect.any(String),
  });
  await paint().get("Anchor to Bravo")();
  expect(reducers.attachEvaTether).toHaveBeenLastCalledWith({
    targetKind: "ship_anchor",
    targetId: "b",
    mode: "tow",
    maxLengthM: 40,
    operationId: expect.any(String),
  });
  partner.x += 1;
  expect(paint().get("Anchor to Bravo")).toBeUndefined();
  await paint().get("Anchor to Alpha")();
  expect(reducers.attachEvaTether).toHaveBeenLastCalledWith(
    expect.objectContaining({ targetId: "a", maxLengthM: 20 }),
  );
});

it("requires a current boarding route and both suits near the same open exterior hatch", async () => {
  const { body, data, paint, reducers, link, hatch, grant, crew, dock } =
    setup();
  data.ownEvaBody.push(body);
  data.ownEvaTetherLinks.push(link);
  expect(paint().get("Bring")).toBeUndefined();
  data.ownPassengerGrants.push(grant);
  const bring = paint().get("Bring Bea aboard Bravo");
  hatch.open = false;
  await bring();
  expect(reducers.boardTetheredRescue).not.toHaveBeenCalled();
  hatch.open = true;
  crew.x += 7;
  expect(paint().get("Bring")).toBeUndefined();
  crew.x -= 7;
  grant.expiresMicros = 5n;
  expect(paint().get("Bring")).toBeUndefined();
  data.visibleShipDockingLinks.push({ ...dock, state: "docked" });
  await paint().get("Bring")();
  expect(reducers.boardTetheredRescue).toHaveBeenCalledWith({
    targetCharacterId: "bea",
    shipId: "b",
    operationId: expect.any(String),
  });
  data.visibleAbilityCues.push({
    characterId: "me",
    ability: "bring-aboard",
    target: "bea",
  });
  expect(paint().get("Bring")).toBeUndefined();
  expect(paint().text).toContain("Waiting for Bea to say yes");
});

it("limits incoming links to detach, rejects stale revisions and never replaces an outgoing line", async () => {
  const { body, data, paint, reducers, link } = setup();
  data.ownEvaBody.push(body);
  data.visibleEvaTetherLinks.push(link);
  expect(paint().get("Detach")).toBeUndefined();
  expect(paint().get("Anchor")).toBeUndefined();
  data.ownEvaTetherLinks.push(link);
  expect(paint().text).toContain("To Bea · Tow · 20.0 m");
  expect(paint().get("Anchor")).toBeUndefined();
  const reel = paint().get("Reel");
  link.revision++;
  await reel();
  expect(reducers.setEvaTetherMode).not.toHaveBeenCalled();
  await paint().get("Reel")();
  expect(reducers.setEvaTetherMode).toHaveBeenCalledWith({
    mode: "reel_in",
    expectedRevision: 10n,
    operationId: expect.any(String),
  });
  Object.assign(link, { sourceCharacterId: "bea", id: "bea", targetId: "me" });
  expect(paint().get("Reel")).toBeUndefined();
  await paint().get("Detach")();
  expect(reducers.detachEvaTether).toHaveBeenCalledWith({
    linkId: "bea",
    expectedRevision: 10n,
    operationId: expect.any(String),
  });
});

it("blocks duplicate commands, reports server rejection and ignores clicks after disposal", async () => {
  const { paint, reducers, display, close, dispose } = setup();
  reducers.requestShipDock.mockRejectedValueOnce(new Error("Collar occupied"));
  const request = paint().get("Request");
  const pending = request();
  expect(paint().buttons).toEqual([]);
  display.close();
  expect(close).not.toHaveBeenCalled();
  request();
  await pending;
  expect(paint().text).toContain("Collar occupied");
  display.close();
  expect(close).toHaveBeenCalledOnce();
  dispose();
  await request();
  expect(reducers.requestShipDock).toHaveBeenCalledOnce();
});

it("withdraws controls on death, admission loss and disconnection", async () => {
  const { data, paint, reducers, connection } = setup();
  const request = paint().get("Request");
  data.ownCharacterVitals[0].state = "downed";
  expect(paint().buttons).toEqual([]);
  data.ownCharacterVitals[0].state = "active";
  data.ownWorldAdmission.length = 0;
  await request();
  expect(paint().buttons).toEqual([]);
  connection.isActive = false;
  await request();
  expect(reducers.requestShipDock).not.toHaveBeenCalled();
});

it("distinguishes two identical ship names and follows the partner's response", async () => {
  const { data, dock, paint } = setup();
  data.visibleShipDescriptions[1].displayName = "Alpha";
  await paint().get("Request docking")();
  data.ownShipDockingLinks.push({ ...dock, shipAId: "a", shipBId: "b" });
  expect(paint().text).toContain("has not answered yet");
  Object.assign(data.ownShipDockingLinks[0], {
    state: "docked",
    sealPressurized: true,
    revision: 4n,
  });
  const current = paint();
  expect(current.text).toContain("Alpha (you) → Alpha · b");
  expect(current.text).toContain("air between the ships");
  expect(current.text).not.toContain("request sent");
  expect(current.buttons).toEqual(["Undock", "Call a tow"]);
});

it("links a confirmed pair at the actual hatch planes, removing it with a lost endpoint", () => {
  const { ship, data, dock, entry } = setup();
  const frame = { ...ship, id: "a" };
  Object.assign(dock, {
    shipAId: "a",
    shipBId: "b",
    state: "docked",
    sealPressurized: true,
  });
  const project = () =>
    evaDockingForScene(
      frame,
      HOME_SYSTEM,
      [dock],
      [dock],
      data.visibleShipMotion,
      data.visibleShipDescriptions,
    );
  const { collars, coupled } = project()!;
  const [collar] = collars;
  expect(collars).toHaveLength(1);
  expect([...coupled.keys()]).toEqual(["b"]);
  expect(collar.a).toEqual({ localX: entry.hatch[0], localY: entry.hatch[1] });
  expect(collar.pressurized).toBe(true);
  expect(
    Math.hypot(
      collar.a.localX - collar.b.localX,
      collar.a.localY - collar.b.localY,
    ),
  ).toBeCloseTo(2.4);
  dock.state = "requested";
  expect(project()).toBeUndefined();
  dock.state = "docked";
  data.visibleShipDescriptions[1].appearanceRevision++;
  expect(project()).toBeUndefined();
  data.visibleShipDescriptions[1].appearanceRevision--;
  data.visibleShipMotion[1].systemId = "elsewhere";
  expect(project()).toBeUndefined();
});

it("requires an explicit current owner pass to bring a tethered visitor onto the host ship", async () => {
  const { data, body, crew, grant, link, hatch, paint, reducers } = setup();
  data.ownEvaBody.push(body);
  data.ownEvaTetherLinks.push(link);
  data.visibleShipLogic.push({ ...hatch, shipId: "a" });
  const flight = {
    shipId: "a",
    active: true,
    revision: 8n,
    flightAdmitted: false,
    seatState: "none",
  };
  data.ownAuthoredFlights.push(flight);
  expect(paint().get("Bring")).toBeUndefined();
  data.ownConstructionInstances.length = 0;
  expect(paint().get("10 min pass")).toBeUndefined();
  data.ownShipPower.push({ shipId: "a", instanceRevision: 6n });
  const stale = paint().get("10 min pass");
  flight.revision++;
  await stale();
  expect(reducers.grantShipPassenger).not.toHaveBeenCalled();
  await paint().get("10 min pass")();
  expect(reducers.grantShipPassenger).toHaveBeenCalledWith({
    shipId: "a",
    granteeId: "bea",
    expectedInstanceRevision: 6n,
    expectedFlightRevision: 9n,
    durationSeconds: 600,
    operationId: expect.any(String),
  });
  const issued = {
    ...grant,
    issuedByYou: true,
    shipId: "a",
    granteeId: crew.characterId,
  };
  data.ownPassengerGrants.push(issued);
  expect(paint().get("10 min pass")).toBeUndefined();
  expect(paint().get("Bring Bea aboard Alpha")).toBeDefined();
  issued.expiresMicros = 100n;
  expect(paint().get("Bring")).toBeUndefined();
  data.visibleEvaBodies.length = 0;
  data.currentInteriorCrew.push({
    characterId: "bea",
    name: "Bea",
    shipId: "a",
  });
  await paint().get("Revoke pass")();
  expect(reducers.revokeShipPassenger).toHaveBeenCalledWith({
    grantId: "pass-1",
    expectedRevision: 3n,
    operationId: expect.any(String),
  });
  data.ownShips.length = 0;
  expect(paint().get("Revoke")).toBeUndefined();
});

it("limits pass controls to nearby suits and binds return to the current passenger visit", async () => {
  const { data, crew, paint, reducers } = setup();
  data.ownAuthoredFlights.push({
    shipId: "a",
    active: true,
    revision: 8n,
    flightAdmitted: true,
    seatState: "none",
  });
  const stale = paint().get("10 min pass");
  crew.x += 100;
  await stale();
  expect(reducers.grantShipPassenger).not.toHaveBeenCalled();
  expect(paint().get("10 min pass")).toBeUndefined();
  const visit = {
    characterId: "me",
    shipId: "a",
    visitId: "v1",
    revision: 42n,
  };
  data.ownPassengerVisit.push(visit);
  const back = paint().get("Return to home ship");
  visit.visitId = "v2";
  await back();
  expect(reducers.returnShipPassenger).not.toHaveBeenCalled();
  await paint().get("Return to home ship")();
  expect(reducers.returnShipPassenger).toHaveBeenCalledWith({
    expectedVisitId: "v2",
    expectedRevision: 42n,
    operationId: expect.any(String),
  });
});

function pairedShips() {
  const s = setup();
  const { data, dock } = s;
  data.ownConstructionLocation.push({
    characterId: "me",
    instanceId: "a",
    visitId: "home",
  });
  data.ownAuthoredFlights.push({
    shipId: "a",
    active: true,
    revision: 5n,
    flightAdmitted: true,
    seatState: "none",
  });
  data.visibleEvaBodies.length = 0;
  data.ownShipDockingLinks.push({ ...dock, state: "docked" });
  const request = {
    id: "q",
    linkId: dock.id,
    requesterCharacterId: "bea",
    requesterName: "Bea",
    sourceShipId: "b",
    targetShipId: "a",
    isIncoming: true,
    revision: 4n,
    expiresMicros: 3_000_000n,
  };
  return { ...s, request };
}

it("only asks from the current deck and withdraws a private request without granting access", async () => {
  const { paint, reducers, data, request, body, grant } = pairedShips();
  expect(paint().text).toContain("sees your name");
  const stale = paint().get("Request boarding");
  data.ownConstructionLocation[0].visitId = "new";
  await stale();
  expect(reducers.requestDockedBoarding).not.toHaveBeenCalled();
  await paint().get("Request boarding")();
  expect(reducers.requestDockedBoarding).toHaveBeenCalledWith({
    linkId: "coupling",
    targetShipId: "b",
    operationId: expect.any(String),
  });
  data.ownDockedBoardingRequests.push({
    ...request,
    isIncoming: false,
    sourceShipId: "a",
    targetShipId: "b",
    requesterCharacterId: "me",
  });
  expect(paint().get("Request boarding")).toBeUndefined();
  await paint().get("Withdraw")();
  expect(reducers.cancelDockedBoardingRequest).toHaveBeenCalledWith({
    requestId: "q",
    expectedRevision: 4n,
    operationId: expect.any(String),
  });
  data.ownPassengerGrants.push(grant);
  expect(paint().get("Withdraw")).toBeUndefined();
  data.ownPassengerGrants.length = 0;
  data.ownDockedBoardingRequests.length = 0;
  data.ownEvaBody.push(body);
  expect(paint().get("Request boarding")).toBeUndefined();
});

it("shows only active requests to the destination owner and drops stale actions after undocking", async () => {
  const { paint, reducers, data, request } = pairedShips();
  data.ownDockedBoardingRequests.push(request);
  expect(paint().text).toContain("Bea");
  await paint().get("Decline · Bea")();
  expect(reducers.cancelDockedBoardingRequest).toHaveBeenCalledWith({
    requestId: "q",
    expectedRevision: 4n,
    operationId: expect.any(String),
  });
  const accept = paint().get("Grant 10");
  request.revision++;
  await accept();
  expect(reducers.acceptDockedBoardingRequest).not.toHaveBeenCalled();
  const later = paint().get("Grant 10");
  data.ownShipDockingLinks[0].state = "requested";
  await later();
  expect(reducers.acceptDockedBoardingRequest).not.toHaveBeenCalled();
  data.ownShipDockingLinks[0].state = "docked";
  request.expiresMicros = 1_000_000n;
  expect(paint().get("Grant 10")).toBeUndefined();
  request.expiresMicros = 2_000_000n;
  request.sourceShipId = "another";
  expect(paint().text).not.toContain("Bea");
  request.sourceShipId = "b";
  data.ownShips.length = 0;
  expect(paint().get("Grant 10")).toBeUndefined();
});

it("disambiguates a passenger's host ship from the one they own", () => {
  const { data, paint } = pairedShips();
  data.ownShips[0].id = "b";
  data.ownShips[0].name = "Alpha";
  expect(paint().text).toContain("Alpha (aboard)");
});

it("accepts only a fresh private request using the current ship and flight revisions", async () => {
  const { data, request, paint, reducers, grant } = pairedShips();
  data.ownDockedBoardingRequests.push(request);
  const stale = paint().get("Grant 10");
  data.ownConstructionInstances[0].revision++;
  await stale();
  expect(reducers.acceptDockedBoardingRequest).not.toHaveBeenCalled();
  await paint().get("Grant 10")();
  expect(reducers.acceptDockedBoardingRequest).toHaveBeenCalledWith({
    requestId: "q",
    expectedRevision: 4n,
    expectedInstanceRevision: 7n,
    expectedFlightRevision: 5n,
    durationSeconds: 600,
    operationId: expect.any(String),
  });
  expect(reducers.grantShipPassenger).not.toHaveBeenCalled();
  data.ownPassengerGrants.push({
    ...grant,
    shipId: "a",
    granteeId: "bea",
    issuedByYou: true,
  });
  expect(paint().get("Grant 10")).toBeUndefined();
});

it("offers the owner a tow home, first in another star system and last at home (#248, #422)", async () => {
  const { data, ship, paint, reducers } = setup();
  expect(paint().buttons.at(-1)).toBe("Call a tow");
  data.ownWorldAdmission[0].systemId = ship.systemId = "far";
  await paint().get("Call a tow")();
  expect(reducers.callShipTow).toHaveBeenLastCalledWith({ call: true });
  data.visibleShipTows.push({ shipId: "a", endsMicros: 126_000_000n });
  expect(paint().text).toContain("2:05");
  await paint().get("Send the tow away")();
  expect(reducers.callShipTow).toHaveBeenLastCalledWith({ call: false });
  data.ownShips.length = 0;
  expect(paint().buttons).toEqual([]);
});

it("distinguishes a station visit from an admission still loading and rechecks a request after leaving the ship", async () => {
  const { data, paint, reducers } = setup();
  const request = paint().get("Request docking");
  data.ownCharacters[0]!.shipId = "port";
  data.ownStationVisit.push({
    characterId: "me",
    stationId: "port",
    returnShipId: "a",
  });
  expect(paint().text).toContain("Board a ship");
  expect(paint().buttons).toEqual([]);
  await request();
  expect(reducers.requestShipDock).not.toHaveBeenCalled();
  data.ownStationVisit.length = 0;
  expect(paint().text).toContain("Waiting for ship");
  data.ownCharacters[0]!.shipId = "a";
  expect(paint().get("Request docking")).toBeDefined();
});
