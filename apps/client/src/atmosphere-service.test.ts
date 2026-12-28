import { expect, it, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { DbConnection } from "@sidereal/net";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { openAtmosphereService } from "./atmosphere-service";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";

function setup() {
  const actor = { id: "pilot", shipId: "crest", connected: true };
  const bridge = {
    id: "crest:bridge",
    shipId: "crest",
    compartmentId: "bridge",
    pressureKpa: 101.3,
    exposureSeverity: "none",
    breathable: true,
    powered: true,
    vented: false,
    revision: 0n,
    updatedMicros: 0n,
  };
  const lock = {
    ...bridge,
    id: "crest:airlock",
    compartmentId: "airlock",
    pressureKpa: 9.3,
    exposureSeverity: "vacuum",
    breathable: false,
    powered: false,
    vented: true,
    revision: 9n,
  };
  const readings = [bridge, lock];
  const visits: {
    characterId: string;
    stationId: string;
    returnShipId: string;
  }[] = [];
  const hulls: { id: string; documentJson: string }[] = [];
  const cycleShipVent = vi.fn().mockResolvedValue(undefined);
  const connection = {
    db: {
      currentPassengerInterior: {
        iter: () =>
          [
            { characterId: "pilot", shipId: "visiting", name: "Traveller" },
          ].values(),
      },
      ownStationVisit: { iter: () => visits.values() },
      ownCharacters: { iter: () => [actor].values() },
      ownShips: { iter: () => [{ id: "crest", name: "Wayfarer" }].values() },
      ownShipAtmosphere: { iter: () => readings.values() },
      ownConstructionInstances: { iter: () => hulls.values() },
    },
    isActive: true,
    reducers: { cycleShipVent },
  };
  const close = vi.fn(),
    invalidate = vi.fn();
  const { display, dispose } = openAtmosphereService(
    connection as unknown as DbConnection,
    close,
    invalidate,
  );
  function paint() {
    const messages: string[] = [];
    const buttons = new Map<
      string,
      { label: string; run: () => void; disabled: boolean; variant?: string }
    >();
    const ui = serviceTestUi(
      {
        text(text: string) {
          messages.push(text);
        },
        button(
          id: string,
          label: string,
          _rect: unknown,
          run: () => void,
          options: { disabled: boolean; variant?: string },
        ) {
          buttons.set(id.replace("atmosphere-", ""), {
            label,
            run,
            ...options,
          });
        },
      },
      { width: 1024, height: 800 },
    );
    display.draw(ui);
    // Rooms are list rows, which put their own control on the canvas.
    for (const hit of ui.hits)
      if (hit.id.startsWith("atmosphere-room-"))
        buttons.set(hit.id.replace("atmosphere-", ""), {
          label: `${hit.label} ${hit.a11y?.description}`,
          run: () => hit.action?.(),
          disabled: !!hit.disabled,
        });
    return { messages: messages.join(" "), buttons };
  }
  function press(id: string) {
    const button = paint().buttons.get(id);
    expect(button?.disabled, id).toBe(false);
    button!.run();
  }
  return {
    connection,
    actor,
    readings,
    visits,
    hulls,
    bridge,
    lock,
    cycleShipVent,
    display,
    dispose,
    press,
    paint,
    invalidate,
    close,
  };
}

it("shows live pressure, valve, power and server exposure independently", () => {
  const { bridge, paint } = setup();
  const initial = paint();
  expect(initial.messages).toMatch(
    /WAYFARER.*1 unsafe compartment.*Vent closed.*Breathable · Powered.*Vent open.*Vacuum · No power/,
  );
  Object.assign(bridge, {
    pressureKpa: 59.99,
    breathable: false,
    exposureSeverity: "hypoxia",
  });
  expect(paint().messages).toContain("Too little oxygen");
  expect(paint().buttons.get("room-crest:bridge")?.label).toContain("59.9 kPa");
});

it("requires confirmation for venting and never reuses a cancelled action", async () => {
  const { press, paint, cycleShipVent, bridge } = setup();
  press("room-crest:bridge");
  const review = paint();
  expect(review.messages).toContain("releases cabin air");
  expect(review.buttons.get("confirm")?.variant).toBe("danger");
  press("back");
  press("room-crest:bridge");
  review.buttons.get("confirm")!.run();
  expect(cycleShipVent).not.toHaveBeenCalled();
  press("confirm");
  await Promise.resolve();
  expect(cycleShipVent).toHaveBeenCalledExactlyOnceWith({
    shipId: "crest",
    compartmentId: "bridge",
    vented: true,
    expectedRevision: 0n,
    operationId: expect.stringMatching(/^[A-Za-z0-9:_-]{1,96}$/),
  });
  expect(bridge.vented).toBe(false);
  expect(paint().messages).toContain("Vent command accepted");
});

it("allows closing an unpowered vent across passive pressure ticks", () => {
  const { press, paint, lock, cycleShipVent } = setup();
  press("room-crest:airlock");
  const review = paint();
  expect(review.messages).toContain("cannot recover without power");
  lock.pressureKpa = 4.5;
  lock.updatedMicros++;
  expect(paint().messages).toContain("4.5 kPa");
  review.buttons.get("confirm")!.run();
  expect(cycleShipVent).toHaveBeenCalledExactlyOnceWith({
    shipId: "crest",
    compartmentId: "airlock",
    vented: false,
    expectedRevision: 9n,
    operationId: expect.any(String),
  });
});

it.each([
  "actor",
  "ship",
  "access",
  "revision",
  "valve",
  "connection",
  "disposed",
])("rejects stale confirmation after a change in %s", (change) => {
  const {
    actor,
    bridge,
    readings,
    connection,
    press,
    paint,
    dispose,
    cycleShipVent,
  } = setup();
  press("room-crest:bridge");
  const confirm = paint().buttons.get("confirm")!;
  if (change === "actor") actor.id = "other";
  if (change === "ship") actor.shipId = "other";
  if (change === "access") readings.shift();
  if (change === "revision") bridge.revision++;
  if (change === "valve") bridge.vented = true;
  if (change === "connection") connection.isActive = false;
  if (change === "disposed") dispose();
  confirm.run();
  expect(cycleShipVent).not.toHaveBeenCalled();
  expect(paint().buttons.has("confirm")).toBe(false);
});

it("disables actions and close during a request and shows the server rejection", async () => {
  const { cycleShipVent, display, close, paint, press } = setup();
  cycleShipVent.mockRejectedValueOnce(
    new Error("Ship compartment access denied"),
  );
  press("room-crest:bridge");
  const confirm = paint().buttons.get("confirm")!;
  confirm.run();
  confirm.run();
  display.close();
  expect(close).not.toHaveBeenCalled();
  expect([...paint().buttons.values()].every((b) => b.disabled)).toBe(true);
  await Promise.resolve();
  expect(cycleShipVent).toHaveBeenCalledTimes(1);
  expect(paint().messages).toContain("Ship compartment access denied");
  display.close();
  expect(close).toHaveBeenCalledOnce();
});

it("calls a room what the plan of the ship calls it", () => {
  const { lock, hulls, paint, press } = setup();
  Object.assign(lock, { compartmentId: "lock" });
  expect(paint().messages).toMatch(/LOCK/i);
  hulls.push({
    id: "crest",
    documentJson: JSON.stringify(
      prefabConstructionDocument(
        prefabById("fed.s.wren-plan")!,
        defaultPrefabComponentCatalog(),
      ),
    ),
  });
  expect(paint().messages).toContain("AIRLOCK");
  press("room-crest:airlock");
  expect(paint().messages).toContain("AIRLOCK");
});

it("lists current ship first and binds equal compartment names to their own ships", () => {
  const { readings, bridge, press, paint, cycleShipVent } = setup();
  readings.unshift({
    ...bridge,
    id: "cargo:bridge",
    shipId: "cargo",
    revision: 5n,
  });
  expect(Array.from(paint().buttons.keys())[0]).toBe("room-crest:bridge");
  press("room-cargo:bridge");
  expect(paint().messages).toMatch(/Remote ship.*cargo/);
  press("confirm");
  expect(cycleShipVent).toHaveBeenCalledWith(
    expect.objectContaining({ shipId: "cargo", expectedRevision: 5n }),
  );
});

it("never invents a compartment when the projection is empty or the actor disconnected", () => {
  const { paint, actor, readings } = setup();
  actor.connected = false;
  expect(paint().buttons.size).toBe(0);
  actor.connected = true;
  readings.length = 0;
  expect(paint().messages).toContain("No compartment readings");
  expect(paint().buttons.size).toBe(0);
});

it("identifies the current passenger ship in the confirmation", () => {
  const { actor, bridge, paint, press } = setup();
  actor.shipId = bridge.shipId = "visiting";
  bridge.id = "visiting:bridge";
  press("room-visiting:bridge");
  expect(paint().messages).toMatch(/BRIDGE.*TRAVELLER.*Current ship.*visiting/);
});

it("keeps the authorized readings ashore without inventing an empty ship for the station", () => {
  const { actor, visits, paint, readings } = setup();
  actor.shipId = "port";
  visits.push({
    characterId: actor.id,
    stationId: "port",
    returnShipId: "crest",
  });
  expect(paint().messages).not.toContain("No compartment readings");
  expect(paint().buttons.get("room-crest:bridge")?.label).toContain(
    "101.3 kPa",
  );
  readings.length = 0;
  expect(paint().messages).toContain("Board a ship");
  visits.length = 0;
  expect(paint().messages).toContain("No compartment readings");
});
