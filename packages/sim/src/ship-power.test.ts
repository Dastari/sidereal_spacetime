import { expect, test } from "vitest";
import {
  POWER_STEP_SECONDS,
  stepPower,
  powerDevices,
  restingDevices,
  type PowerDevice,
  type PowerDeviceState,
} from "./ship-power";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import { POWER_CLASSES, powerClassOf } from "./ship-systems";
import {
  prefabById,
  PREFAB_SHIPS,
  SHIP_PLANS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
const device = (id: string, patch: Partial<PowerDevice> = {}): PowerDevice => ({
  id,
  definition: id,
  alive: true,
  demandW: 0,
  idleW: 0,
  generationW: 0,
  capacityJ: 0,
  dischargeW: 0,
  chargeW: 0,
  priority: 0,
  ...patch,
});
const reactor = device("reactor", {
  generationW: 10_000,
  idleW: 2_000,
  priority: 1,
});
const battery = device("battery", {
  capacityJ: 10_000,
  dischargeW: 10_000,
  chargeW: 1_000,
  priority: 1,
});
const core = device("core", { demandW: 2_000, priority: 0 });
const thruster = device("drive", { demandW: 10_000, priority: 4 });
const island = (...ids: string[]) => ({
  channel: "power" as const,
  members: ids,
});
const state = (id: string, energyJ = 0, running = false): PowerDeviceState => ({
  id,
  uuid: "uuid-" + id,
  energyJ,
  running,
});
const bus = [island("reactor", "battery", "core", "drive")];
const kit = [reactor, battery, core, thruster];
function conserved(result: ReturnType<typeof stepPower>) {
  for (const n of result.networks)
    expect(n.beforeJ + n.generationJ).toBeCloseTo(
      n.afterJ + n.loadJ + n.startupJ + n.dissipatedJ,
      6,
    );
}
test("dead bus cannot self-start; externally funded idle tick starts without output until next step", () => {
  const dead = stepPower(kit, bus, []);
  expect(dead.devices.find((s) => s.id === "reactor")!.running).toBe(false);
  expect(dead.networks[0].generationJ).toBe(0);
  const start = stepPower(kit, bus, [state("battery", 100)]);
  expect(start.devices.find((s) => s.id === "reactor")!.running).toBe(true);
  expect(start.networks[0]).toMatchObject({
    generationJ: 0,
    startupJ: 100,
    afterJ: 0,
    loadJ: 0,
  });
  const next = stepPower(kit, bus, start.devices);
  expect(next.networks[0].generationJ).toBe(500);
  expect(next.supply.core).toBe(1);
  expect(next.supply.drive).toBeCloseTo(0.6);
  conserved(start);
  conserved(next);
});
test("incomplete startup is free; distinct priorities then stable identity break ties", () => {
  const start = stepPower(kit, bus, [state("battery", 99)]);
  expect(start.networks[0].startupJ).toBe(0);
  expect(start.supply.core).toBe(0.99);
  const a = device("a", { demandW: 1000, priority: 4 }),
    z = device("z", { demandW: 1000, priority: 4 });
  const first = stepPower(
    [z, battery, a],
    [island("z", "a", "battery")],
    [state("battery", 75)],
  );
  const second = stepPower(
    [a, z, battery],
    [island("battery", "a", "z")],
    [state("battery", 75)],
  );
  expect(first).toEqual(second);
  expect(first.supply).toMatchObject({ a: 1, z: 0.5 });
});
test("the order kept with the islands of a ship follows its list of devices (#616)", () => {
  const nets = [island("a", "z", "battery")],
    stored = [state("battery", 75)],
    [a, z] = ["a", "z"].map((id) => device(id, { demandW: 1000, priority: 4 })),
    supplies = (devices: PowerDevice[]) =>
      stepPower(devices, nets, stored).supply;
  expect(supplies([a, z, battery])).toMatchObject({ a: 1, z: 0.5 });
  // The same islands: devices in other places, another priority, one more device.
  expect(supplies([battery, z, a])).toMatchObject({ a: 1, z: 0.5 });
  expect(supplies([battery, { ...z, priority: 0 }, a])).toMatchObject({
    a: 0.5,
    z: 1,
  });
  expect(supplies([battery, z, a, device("alone")])).toEqual({
    a: 1,
    alone: 1,
    battery: 1,
    z: 0.5,
  });
  expect(() => supplies([battery, z])).toThrow("Unknown power island member");
});
test("a generator derated below its own idle demand cannot repeatedly consume startup energy", () => {
  const damaged = { ...reactor, generationW: 1000 };
  let previous = [state("battery", 1000), state("reactor", 0, true)];
  for (let tick = 0; tick < 4; tick++) {
    const out = stepPower(
      [damaged, battery],
      [island("reactor", "battery")],
      previous,
    );
    expect(out.devices.find((s) => s.id === "reactor")!.running).toBe(false);
    expect(out.networks[0].startupJ).toBe(0);
    expect(out.devices.find((s) => s.id === "battery")!.energyJ).toBe(1000);
    conserved(out);
    previous = out.devices;
  }
});
test("isolated networks never exchange storage or generation", () => {
  const out = stepPower(
    kit,
    [island("reactor", "battery"), island("core", "drive")],
    [state("reactor", 0, true), state("battery", 1000)],
  );
  expect(out.supply.core).toBe(0);
  expect(out.supply.drive).toBe(0);
  expect(out.devices.find((s) => s.id === "battery")!.energyJ).toBe(1050);
  conserved(out);
});
test("rate/capacity limits, no simultaneous cycling, finite depletion over many steps", () => {
  let previous = [state("reactor", 0, true), state("battery", 25)];
  const first = stepPower(kit, bus, previous);
  expect(first.networks[0]).toMatchObject({
    dischargeJ: 25,
    chargeJ: 0,
    afterJ: 0,
  });
  for (let i = 0; i < 500; i++) {
    const out = stepPower(kit, bus, previous);
    conserved(out);
    previous = out.devices;
    expect(
      out.devices.find((s) => s.id === "battery")!.energyJ,
    ).toBeGreaterThanOrEqual(0);
  }
  expect(previous.find((s) => s.id === "battery")!.energyJ).toBe(0);
  const charged = stepPower(
    [reactor, battery],
    [island("reactor", "battery")],
    [state("reactor", 0, true), state("battery", 9999)],
  );
  expect(charged.networks[0].chargeJ).toBe(1);
  expect(charged.devices.find((s) => s.id === "battery")!.energyJ).toBe(10_000);
  conserved(charged);
});
test("destruction dissipates stored energy and stops sources; missing state never invents joules", () => {
  const out = stepPower(
    [
      { ...reactor, alive: false, generationW: 0 },
      { ...battery, alive: false, dischargeW: 0, chargeW: 0 },
    ],
    [island("reactor", "battery")],
    [state("reactor", 0, true), state("battery", 1234)],
  );
  expect(out.devices.every((s) => s.energyJ === 0 && !s.running)).toBe(true);
  expect(out.networks[0].dissipatedJ).toBe(1234);
  conserved(out);
  expect(stepPower([battery], [island("battery")], []).devices[0].energyJ).toBe(
    0,
  );
});
test("pinned definitions scale generator and store rates once under physical damage", () => {
  const wren = prefabById("fed.s.wren")!,
    catalog = defaultPrefabComponentCatalog().revision;
  const undamaged = compilePrefabShipSystems(wren, catalog);
  const damaged = compilePrefabShipSystems(wren, catalog, [
    { objectId: "mount:reactor", performance: 0.5 },
    { objectId: "mount:battery", performance: 0.5 },
  ]);
  const a = powerDevices(undamaged.input),
    b = powerDevices(damaged.input);
  const pick = (v: PowerDevice[], id: string) =>
    v.find((d) => d.id === `mount:${id}`)!;
  expect(pick(b, "reactor").generationW).toBe(
    pick(a, "reactor").generationW / 2,
  );
  expect(pick(b, "reactor").idleW).toBe(pick(a, "reactor").idleW);
  expect(pick(b, "battery").dischargeW).toBe(pick(a, "battery").dischargeW / 2);
  expect(pick(b, "battery").capacityJ).toBe(pick(a, "battery").capacityJ);
  expect(POWER_STEP_SECONDS).toBe(0.05);
});

test("a capacitor feeds peaks and never the rooms, and fills first (#1220)", () => {
  const capacitor = device("cap", {
      capacityJ: 5_000,
      dischargeW: 100_000,
      chargeW: 10_000,
      reserve: true,
    }),
    weak = { ...battery, dischargeW: 3_000 },
    gun = device("gun", {
      demandW: 20_000,
      idleW: 1_000,
      priority: 5,
      surge: true,
    }),
    lamps = device("lamps", { demandW: 8_000, priority: 1 }),
    net = [island("battery", "cap", "gun", "lamps", "reactor")],
    joules = (r: ReturnType<typeof stepPower>, id: string) =>
      r.devices.find((s) => s.id === id)!.energyJ;
  // 150 J from the battery go to the lamps, that want 400. The gun lives off the capacitor.
  const short = stepPower(
    [weak, capacitor, gun, lamps],
    [island("battery", "cap", "gun", "lamps")],
    [state("battery", 10_000), state("cap", 5_000)],
  );
  expect(short.supply.lamps).toBeCloseTo(150 / 400);
  expect(short.supply.gun).toBeCloseTo(19 / 20);
  expect(joules(short, "cap")).toBeCloseTo(5_000 - 950);
  conserved(short);
  // 8 kW are left of the reactor: 400 J, all of them for the capacitor.
  const filling = stepPower(
    [weak, capacitor, reactor],
    net.map((n) => ({
      ...n,
      members: ["battery", "cap", "reactor"],
    })),
    [state("battery", 0), state("cap", 0), state("reactor", 0, true)],
  );
  expect(joules(filling, "cap")).toBeCloseTo(400);
  expect(joules(filling, "battery")).toBe(0);
});

test("a ship at rest keeps its rooms and lets its guns stand by (#1220)", () => {
  const devices = powerDevices(
      compilePrefabShipSystems(
        prefabById("fed.l.bastion-plan")!,
        defaultPrefabComponentCatalog().revision,
      ).input,
      "combat",
    ),
    rest = restingDevices(devices),
    kw = (list: readonly PowerDevice[], priority: number) =>
      list
        .filter((d) => d.generationW === 0 && d.priority === priority)
        .reduce((sum, d) => sum + d.demandW, 0) / 1000;
  expect(kw(rest, 0)).toBe(kw(devices, 0));
  expect(
    kw(
      rest.filter((d) => !d.pulseJ),
      5,
    ),
  ).toBeLessThan(kw(devices, 5) / 4);
  expect(
    rest
      .filter((d) => d.pulseJ && !d.onDemandPulse)
      .every((d) => d.demandW > d.idleW),
  ).toBe(true);
  // Hold-to-charge railguns/lasers stay at idle when resting (never passively pre-fill).
  expect(
    rest.filter((d) => d.onDemandPulse).every((d) => d.demandW === d.idleW),
  ).toBe(true);
});

test("a ship short of power goes dark in three steps, flight and air last (#337)", () => {
  const devices = powerDevices(
      compilePrefabShipSystems(
        prefabById("fed.l.bastion-plan")!,
        defaultPrefabComponentCatalog().revision,
      ).input,
      "combat",
    ).filter((d) => !d.generationW && !d.capacityJ && d.demandW > 0),
    lines = device("factory-lines", { demandW: 40_000, priority: 6 }),
    all = [...devices, lines],
    needs = (step: string) =>
      all
        .filter((d) => powerClassOf(d.priority) === step)
        .reduce((sum, d) => sum + d.demandW, 0);
  const dark = (watts: number) => {
    const { supply } = stepPower(
      [...all, device("store", { capacityJ: 1e12, dischargeW: watts })],
      [island("store", ...all.map((d) => d.id))],
      [state("store", 1e11)],
      POWER_STEP_SECONDS,
      1, // Test each priority boundary at the full rated load.
    );
    return POWER_CLASSES.filter((step) =>
      all.some(
        (d) => powerClassOf(d.priority) === step && supply[d.id]! < 0.995,
      ),
    );
  };
  const [comfort, production, flight] = POWER_CLASSES.map(needs);
  expect(comfort).toBeGreaterThan(0);
  expect(dark(comfort! + production! + flight! + 1)).toEqual([]);
  expect(dark(production! + flight! + 1)).toEqual(["comfort"]);
  expect(dark(flight! + 1)).toEqual(["comfort", "production"]);
  expect(dark(flight! / 2)).toEqual(["comfort", "production", "flight"]);
});

test("only the peak spends the bank and a reduced fallback setting leaves spare generation for refill", () => {
  const bank = { ...battery, id: "cap", reserve: true };
  const gun = device("gun", {
    priority: 5,
    demandW: 8000,
    idleW: 1000,
    mountW: 1000,
    peakW: 6000,
  });
  const solve = (charge?: number, cells = 10000) => {
    const devices = [
      reactor,
      battery,
      gun,
      ...(charge === undefined ? [] : [bank]),
    ];
    const result = stepPower(
      devices,
      [island(...devices.map((d) => d.id))],
      [
        state("reactor", 0, true),
        state("battery", cells),
        state("cap", charge),
      ],
      POWER_STEP_SECONDS,
      0.8,
    );
    conserved(result);
    expect(result.supply.gun).toBe(1);
    expect(result.networks[0].brownout).toBe(false);
    return {
      battery: result.devices.find((d) => d.id === "battery")!.energyJ,
      cap: result.devices.find((d) => d.id === "cap")?.energyJ,
      limited: result.limitedW?.gun,
    };
  };
  expect(solve(500)).toEqual({ battery: 10000, cap: 200, limited: undefined });
  expect(solve(40)).toEqual({ battery: 10000, cap: 0, limited: 6800 });
  expect(solve(0)).toEqual({ battery: 10000, cap: 50, limited: 6800 });
  expect(solve(0, 0).limited).toBe(6800);
  expect(solve()).toEqual({
    battery: 10000,
    cap: undefined,
    limited: undefined,
  });
});

test("a bank never costs a design shots or shield recovery over a minute of combat", () => {
  const { revision } = defaultPrefabComponentCatalog();
  let tested = 0;
  for (const plan of [...PREFAB_SHIPS, ...SHIP_PLANS]) {
    const { input, report } = compilePrefabShipSystems(plan, revision);
    const combat = powerDevices(input, "combat");
    if (!combat.some((d) => d.reserve)) continue;
    tested++;
    function minute(banked: boolean) {
      const devices = combat
        .filter((d) => banked || !d.reserve)
        .map((d) => ({ ...d }));
      const ids = new Set(devices.map((d) => d.id));
      const networks = report.networks.map((n) => ({
        channel: n.channel,
        members: n.members.filter((id) => ids.has(id)),
      }));
      let states = devices.map((d) =>
        state(d.id, d.capacityJ, d.generationW > 0),
      );
      // Fire as soon as a pulse is paid for, with the shield always recovering.
      const loads = devices
        .filter((d) => d.pulseJ || d.recovery)
        .map((d) => ({
          d,
          rated: d.demandW,
          held: d.idleW + (d.mountW ?? 0),
          joules: 0,
          shots: 0,
        }));
      for (let tick = 0; tick < 60 / POWER_STEP_SECONDS; tick++) {
        for (const { d, rated, held, joules } of loads)
          if (d.pulseJ)
            d.demandW = Math.min(
              rated,
              held + (d.pulseJ - joules) / POWER_STEP_SECONDS,
            );
        const result = stepPower(devices, networks, states);
        states = result.devices;
        for (const load of loads) {
          const { d, held } = load;
          const draw = result.limitedW?.[d.id] ?? d.demandW;
          load.joules +=
            Math.max(0, draw * (result.supply[d.id] ?? 0) - held) *
            POWER_STEP_SECONDS;
          if (d.pulseJ && load.joules + 1e-6 >= d.pulseJ) {
            load.shots++;
            load.joules = 0;
          }
        }
      }
      return new Map(
        loads.map(({ d, shots, joules }) => [
          d.id,
          d.recovery ? joules : shots,
        ]),
      );
    }
    const bank = minute(true);
    for (const [id, amount] of minute(false))
      expect(bank.get(id), plan.id + " " + id).toBeGreaterThanOrEqual(amount);
  }
  expect(tested).toBeGreaterThan(0);
}, 30000);

test("bankOnly railgun charging draws strictly from connected capacitors without grid fallback or brownout", () => {
  const cap = device("cap", {
    capacityJ: 12_600_000,
    dischargeW: 7_500_000,
    chargeW: 1_000_000,
    reserve: true,
  });
  const bigReactor = device("reactor", {
    generationW: 3_600_000,
    idleW: 10_000,
  });
  const bigBattery = device("battery", {
    capacityJ: 576_000_000,
    dischargeW: 800_000,
    chargeW: 400_000,
  });
  const rail = device("mount:rail-p", {
    priority: 5,
    idleW: 10_000,
    demandW: 1_010_000,
    peakW: 1_000_000,
    pulseJ: 2_400_000,
    onDemandPulse: true,
    bankOnly: true,
  });
  const laser = device("mount:laser-a", {
    priority: 5,
    idleW: 4_000,
    demandW: 187_333,
    peakW: 183_333,
    pulseJ: 110_000,
    onDemandPulse: true,
    bankOnly: false,
  });

  // 1. Full capacitor: rail drains exactly 50,000 J from capacitor, battery untouched.
  const full = stepPower(
    [bigReactor, bigBattery, cap, rail],
    [island("reactor", "battery", "cap", "mount:rail-p")],
    [
      state("reactor", 0, true),
      state("battery", 576_000_000),
      state("cap", 12_600_000),
    ],
  );
  conserved(full);
  expect(full.supply["mount:rail-p"]).toBe(1);
  expect(full.limitedW?.["mount:rail-p"]).toBeUndefined();
  expect(full.networks[0]!.brownout).toBe(false);
  expect(full.devices.find((d) => d.id === "cap")!.energyJ).toBeCloseTo(
    12_550_000,
  );
  expect(full.devices.find((d) => d.id === "battery")!.energyJ).toBe(
    576_000_000,
  );

  // 2. Empty capacitor: rail gets 0 peak J (no reactor/battery fallback), no brownout, cap recharges from reactor.
  const empty = stepPower(
    [bigReactor, bigBattery, cap, rail],
    [island("reactor", "battery", "cap", "mount:rail-p")],
    [state("reactor", 0, true), state("battery", 576_000_000), state("cap", 0)],
  );
  conserved(empty);
  expect(empty.supply["mount:rail-p"]).toBe(1);
  expect(empty.limitedW?.["mount:rail-p"]).toBeCloseTo(10_000);
  expect(empty.networks[0]!.brownout).toBe(false);
  expect(empty.devices.find((d) => d.id === "cap")!.energyJ).toBeCloseTo(
    50_000,
  );

  // 3. Unbanked ship (no capacitor): rail gets 0 peak J, no brownout.
  const unbanked = stepPower(
    [bigReactor, bigBattery, rail],
    [island("reactor", "battery", "mount:rail-p")],
    [state("reactor", 0, true), state("battery", 576_000_000)],
  );
  conserved(unbanked);
  expect(unbanked.supply["mount:rail-p"]).toBe(1);
  expect(unbanked.limitedW?.["mount:rail-p"]).toBeCloseTo(10_000);
  expect(unbanked.networks[0]!.brownout).toBe(false);

  // 4. Simultaneous railgun + laser (even when laser sorts alphabetically first):
  // railgun takes the remaining 50 kJ from the capacitor first, laser falls back cleanly to reactor.
  const shared = stepPower(
    [bigReactor, bigBattery, cap, laser, rail],
    [island("reactor", "battery", "cap", "mount:laser-a", "mount:rail-p")],
    [
      state("reactor", 0, true),
      state("battery", 576_000_000),
      state("cap", 50_000),
    ],
  );
  conserved(shared);
  expect(shared.supply["mount:rail-p"]).toBe(1);
  expect(shared.limitedW?.["mount:rail-p"]).toBeUndefined();
  expect(shared.supply["mount:laser-a"]).toBe(1);
  expect(shared.limitedW?.["mount:laser-a"]).toBeUndefined();
  expect(shared.devices.find((d) => d.id === "cap")!.energyJ).toBe(0);
});
