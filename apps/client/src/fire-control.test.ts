import { expect, test, vi } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { helmLayout, helmTrigger } from "./helm-mounts";
import {
  controls,
  darkTimerFromRow,
  groupReadouts,
  pingTimerFromRow,
  readBindings,
  readGroupModes,
  saveGroupMode,
  toggleGroup,
  validGroup,
  weaponReadings,
  type WeaponGroupTelemetry,
} from "./fire-control";
const mounts = helmLayout({
  doc: PREFAB_SHIPS.find((p) => p.id === "rj.m.marauder")!,
  catalog: defaultPrefabComponentCatalog(),
  furnishings: {},
})!();
test("Marauder separates the forward launcher from the two turning guns", () => {
  const guns = controls(mounts, {}, 1, undefined, []);
  expect(guns.active.enabled.map((m) => m.arcDeg)).toEqual([360, 360]);
  const missiles = controls(mounts, {}, 2, undefined, []);
  expect(missiles.active.count).toBe(1);
  const pod = missiles.active.enabled[0];
  expect(pod.arcDeg).toBeLessThan(360);
  const stats = weaponReadings(
    pod,
    { powered: true, ammoLeft: 8, ammoCapacity: 16, unlimited: false },
    "breaker",
  );
  expect(stats.find((r) => r.label === "Damage type")?.value).toBe(
    "High explosive",
  );
  expect(weaponReadings(pod, undefined, "seeker", "emp")).toContainEqual({
    label: "Damage type",
    value: "EMP · disruption",
  });
  expect(stats[0].value).toBe("8 / 16");
  expect(stats.find((r) => r.label === "Effective / max")?.value).toBe(
    "196 / 280 m",
  );
});
test("groups can mix types and exclude destroyed mounts without broadening a volley", () => {
  const bindings = { flak: 6, missiles: 6 };
  const mixed = controls(mounts, bindings, 6, undefined, []);
  expect(mixed.active.enabled.map((m) => m.mount)).toEqual([
    "flak",
    "missiles",
  ]);
  expect(controls(mounts, bindings, 6, "flak", []).selected).toBe("guns");
  const failed = controls(mounts, bindings, 6, undefined, [
    { objectId: "mount:flak", hp: 0 },
  ]);
  expect(failed.active.enabled.map((m) => m.mount)).toEqual(["missiles"]);
  expect(controls(mounts, bindings, 2, undefined, []).number).toBe(1);
  expect(
    controls(mounts, bindings, 6, undefined, [], "Offline").active.blocked,
  ).toBe("Offline");
});
test("invalid saved bindings cannot select forged groups", () => {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) =>
      k === "a" ? '{"a":2,"b":7,"c":1.5,"d":"6"}' : "broken",
  });
  try {
    expect(readBindings("a")).toEqual({ a: 2 });
    expect(readBindings("b")).toEqual({});
  } finally {
    vi.unstubAllGlobals();
  }
});
test.each(["key", "mouse"] as const)(
  "selecting the active group again leaves %s fire disarmed",
  (source) => {
    const trigger = helmTrigger();
    const fire = vi.fn(async () => {});
    const selected = controls(mounts, {}, 2, undefined, []);
    const number = toggleGroup(selected.number, 2);
    expect(validGroup(number)).toBe(false);
    expect(number).toBe(0);
    const off = controls(mounts, {}, number, "missiles", []);
    expect(off.number).toBe(0);
    expect(off.groups).toEqual(selected.groups);
    expect(off.active.count).toBe(0);
    expect(off.active.enabled).toEqual([]);
    trigger.hold(source, true);
    trigger.update(off.number ? "m" : "", 100, fire, vi.fn());
    expect(fire).not.toHaveBeenCalled();
    const reselected = controls(
      mounts,
      {},
      toggleGroup(number, 2),
      undefined,
      [],
    );
    trigger.hold(source, true);
    trigger.update(reselected.number ? "m" : "", 110, fire, vi.fn());
    expect(fire).toHaveBeenCalledOnce();
    expect(toggleGroup(reselected.number, 1)).toBe(1);
    expect(toggleGroup(reselected.number, -1)).toBe(2);
  },
);
test("toggles the displayed fallback group and stays disarmed across refits", () => {
  const fallback = controls(mounts, {}, 6, undefined, []);
  expect(fallback.number).toBe(1);
  const off = toggleGroup(fallback.number, 1);
  const changed = controls(mounts, { flak: 6 }, off, undefined, []);
  expect(changed.active.enabled).toEqual([]);
  expect(changed.number).toBe(0);
  expect(changed.groups[5].guns).toBe(1);
});

test("a weapon says what is in it and what lies aboard for it", () => {
  const pdc = helmLayout({
    doc: PREFAB_SHIPS.find((p) => p.id === "fed.m.crest")!,
    catalog: defaultPrefabComponentCatalog(),
    furnishings: {},
  })!().find((m) => m.mount === "pd")!;
  const row = {
    powered: true,
    ammoLeft: 5,
    ammoCapacity: 1200,
    unlimited: false,
    roundsPerShot: 6,
  };
  const rounds = (aboard?: number) =>
    weaponReadings(pdc, { ...row, aboard }, "standard")[0]!.value;
  expect(rounds()).toBe("5 / 1200");
  expect(rounds(2400)).toBe("5 / 1200 · 2,400 more aboard");
});

test("groupReadouts computes right times with clock offset, no ring when ready, no flicker for fast guns, and rounds after reload", () => {
  const base = controls(mounts, {}, 1, undefined, []);
  // Simulate server clock 45 s ahead of client local performance.now() (now = 10_000 ms).
  const now = 10_000;
  const serverNowMicros = 55_000_000n;
  const toLocalMs = (m: bigint) => now + Number(m - serverNowMicros) / 1000;

  const gunA = mounts.find((m) => m.group === "guns")!;
  const gunB = mounts.filter((m) => m.group === "guns")[1]!;
  const pod = mounts.find((m) => m.group === "missiles")!;

  const row = (
    mountId: string,
    patch: Partial<WeaponGroupTelemetry> = {},
  ): WeaponGroupTelemetry => ({
    mountId,
    component: "autocannon.md",
    powered: true,
    ammoLeft: 100,
    ammoCapacity: 300,
    unlimited: false,
    cooldownMs: 400,
    nextFireMicros: 0n,
    lastFiredMicros: 0n,
    roundsPerShot: 2,
    energyPerShotJ: 0,
    ...patch,
  });

  // 1. Ready weapons have NO ring timer; missiles show tubes ready / total; spares deduplicated.
  const readyGroups = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [
      row(gunA.mount, { ammoLeft: 150, ammoCapacity: 300 }),
      row(gunB.mount, { ammoLeft: 150, ammoCapacity: 300 }),
      row(pod.mount, {
        component: "missile-pod.sm",
        ammoLeft: 4,
        ammoCapacity: 4,
        cooldownMs: 10_000,
        roundsPerShot: 4,
      }),
    ],
    {
      sparesOf: (c) =>
        c === "missile-pod.sm"
          ? { ammoType: "missile-std", aboard: 12 }
          : { ammoType: "ac-30mm", aboard: 600 },
      now,
      toLocalMs,
    },
  );
  expect(readyGroups[0].timer).toBeUndefined();
  expect(readyGroups[0].badge).toEqual({ text: "300", tone: "normal" });
  expect(readyGroups[0].detail).toContain("600 aboard");
  expect(readyGroups[1].timer).toBeUndefined();
  expect(readyGroups[1].badge).toEqual({ text: "4/4", tone: "normal" });
  expect(readyGroups[1].detail).toContain("4 / 4 tubes · 12 aboard");

  // 2. Fast guns (cooldown < 700 ms) MUST NOT flicker with a ring timer even while cooling down.
  const fastGroups = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [
      row(gunA.mount, {
        cooldownMs: 400,
        lastFiredMicros: serverNowMicros - 100_000n,
        nextFireMicros: serverNowMicros + 300_000n,
      }),
      row(gunB.mount, {
        cooldownMs: 200,
        lastFiredMicros: serverNowMicros - 50_000n,
        nextFireMicros: serverNowMicros + 150_000n,
      }),
    ],
    { now, toLocalMs },
  );
  expect(fastGroups[0].timer).toBeUndefined();

  // 3. Multi-weapon slow group shows time until NEXT weapon can fire, and tooltip shows the whole.
  const slowGroups = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [
      row(gunA.mount, {
        cooldownMs: 3000,
        lastFiredMicros: serverNowMicros - 1_000_000n,
        nextFireMicros: serverNowMicros + 2_000_000n, // ready in 2 s
      }),
      row(gunB.mount, {
        cooldownMs: 6000,
        lastFiredMicros: serverNowMicros - 1_000_000n,
        nextFireMicros: serverNowMicros + 5_000_000n, // ready in 5 s
      }),
      row(pod.mount, {
        ammoLeft: 0,
        ammoCapacity: 4,
        cooldownMs: 10_000,
        lastFiredMicros: serverNowMicros - 2_000_000n,
        nextFireMicros: serverNowMicros + 8_000_000n,
      }),
    ],
    { now, toLocalMs },
  );
  expect(slowGroups[0].timer).toEqual({
    startedAt: now - 1000,
    readyAt: now + 2000,
  });
  expect(slowGroups[0].detail).toContain("Next in 2.0 s · all ready in 5 s");
  // Launcher fired all tubes -> empty red badge + 8 s reload ring.
  expect(slowGroups[1].badge).toEqual({ text: "0/4", tone: "empty" });
  expect(slowGroups[1].timer).toEqual({
    startedAt: now - 2000,
    readyAt: now + 8000,
  });

  // 4. Rounds right after reload immediately update badge and tone.
  const reloadedGroups = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [
      row(gunA.mount, { ammoLeft: 20, ammoCapacity: 300 }),
      row(gunB.mount, { ammoLeft: 20, ammoCapacity: 300 }),
      row(pod.mount, { ammoLeft: 4, ammoCapacity: 4, cooldownMs: 10_000 }),
    ],
    { now, toLocalMs },
  );
  expect(reloadedGroups[0].badge).toEqual({ text: "40", tone: "low" });
  expect(reloadedGroups[1].badge).toEqual({ text: "4/4", tone: "normal" });
  expect(reloadedGroups[1].timer).toBeUndefined();

  // 5. Energy weapons show capacitor share when banked, or ∞ when reactor-fed.
  const energyBanked = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [
      row(gunA.mount, {
        ammoLeft: -1,
        ammoCapacity: -1,
        energyPerShotJ: 40_000,
      }),
      row(gunB.mount, {
        ammoLeft: -1,
        ammoCapacity: -1,
        energyPerShotJ: 40_000,
      }),
    ],
    { capacitors: { percent: 22, direction: -1 }, now, toLocalMs },
  );
  expect(energyBanked[0].badge).toEqual({ text: "22%", tone: "normal" });
  const energyUnbanked = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [
      row(gunA.mount, {
        ammoLeft: -1,
        ammoCapacity: -1,
        energyPerShotJ: 40_000,
      }),
      row(gunB.mount, {
        ammoLeft: -1,
        ammoCapacity: -1,
        energyPerShotJ: 40_000,
      }),
    ],
    { now, toLocalMs },
  );
  expect(energyUnbanked[0].badge).toEqual({ text: "∞", tone: "normal" });

  // 6. Server-clock-corrected ping and running dark timers.
  expect(
    pingTimerFromRow(
      {
        reason: "",
        startMicros: serverNowMicros - 3_000_000n,
        readyMicros: serverNowMicros + 9_000_000n,
      },
      toLocalMs,
    ),
  ).toEqual({ startedAt: now - 3000, readyAt: now + 9000 });
  expect(
    darkTimerFromRow(
      {
        dark: false,
        sinceMicros: serverNowMicros - 2_000_000n,
        heat: 0.7,
        ended: "switch",
      },
      toLocalMs,
    ),
  ).toEqual({ startedAt: now - 2000, readyAt: now + 10_000 });

  // 7. Sentinel future nextFireMicros (e.g. Overcharge lockout 1n << 60n) never renders a bogus countdown.
  const lockedGroups = groupReadouts(
    base.groups,
    mounts,
    {},
    [],
    [row(gunA.mount, { cooldownMs: 1200, nextFireMicros: 1n << 60n })],
    { now, toLocalMs },
  );
  expect(lockedGroups[0].timer).toBeUndefined();
});

test("mode persistence is scoped, validates stored values and leaves v1 assignments intact", () => {
  const store = new Map([
    ["a", '{"flak":4}'],
    ["a:modes", '{"1":"Alternate","0":"Together","2":"bad"}'],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
  });
  try {
    saveGroupMode("a", 4, "Round robin");
    expect(readGroupModes("a")).toEqual({ 1: "Alternate", 4: "Round robin" });
    expect(readGroupModes("b")).toEqual({});
    expect(readBindings("a")).toEqual({ flak: 4 });
    expect(
      controls(
        mounts,
        readBindings("a"),
        4,
        undefined,
        [],
        undefined,
        new Set(),
        readGroupModes("a"),
      ).active.mode,
    ).toBe("Round robin");
    expect(controls(mounts, {}, 1, undefined, []).active.mode).toBe("Together");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("switches remove inspected and secondary cones while keeping all-off groups selectable", () => {
  const bindings = { flak: 6, missiles: 6 };
  const group = (...off: string[]) =>
    controls(mounts, bindings, 6, "flak", [], undefined, new Set(off));
  expect(group("flak").active.enabled.map((m) => m.mount)).toEqual([
    "missiles",
  ]);
  expect(group("missiles").active.enabled.map((m) => m.mount)).toEqual([
    "flak",
  ]);
  const off = group("flak", "missiles");
  expect(off.number).toBe(6);
  expect(off.active).toMatchObject({
    count: 2,
    enabled: [],
    blocked: "Switched off",
  });
  expect(off.groups[5]).toMatchObject({ guns: 1, missiles: 1 });
  expect(new Set(group().active.enabled)).toEqual(new Set(off.active.members));
});

const bankGuns = ["a", "b", "c", "d"].map((mount) => ({
  ...mounts.find((m) => m.group === "guns")!,
  mount,
  chargeMs: 1500,
}));
const railRow = (
  mountId: string,
  patch: Partial<WeaponGroupTelemetry> = {},
): WeaponGroupTelemetry => ({
  mountId,
  component: "railgun.md",
  powered: false,
  mountOnline: true,
  switchedOn: true,
  ammoLeft: 5,
  ammoCapacity: 10,
  unlimited: false,
  cooldownMs: 6000,
  nextFireMicros: 0n,
  lastFiredMicros: 0n,
  roundsPerShot: 1,
  energyPerShotJ: 900000,
  energyBudgetId: "local",
  energyBudgetAvailableJ: 900000,
  shotEnergyNeededJ: 900000,
  chargeMs: 1500,
  ...patch,
});
const readTurn = (
  rows: WeaponGroupTelemetry[],
  mode: "Together" | "Alternate" | "Round robin" = "Together",
) =>
  groupReadouts(
    [{ number: 1, guns: rows.length, missiles: 0, mode }],
    bankGuns.filter((m) => rows.some((r) => r.mountId === m.mount)),
    {},
    [],
    rows,
    {
      capacitors: { percent: 93, direction: 1 },
      now: 2000,
      toLocalMs: (m) => Number(m) / 1000,
    },
  )[0];

test("one local shot cannot fund two rails, even at 93% global charge", () => {
  const rows = bankGuns.map((m) => railRow(m.mount));
  expect(readTurn(rows).warning).toEqual({ text: "1/4", tone: "low" });
  expect(readTurn(rows, "Alternate").warning).toEqual({
    text: "1/2",
    tone: "low",
  });
  expect(readTurn(rows, "Round robin").warning).toBeUndefined();
  rows[2] = railRow("c", { energyBudgetId: "other" });
  expect(readTurn(rows, "Alternate").warning).toBeUndefined();
  expect(
    readTurn(
      rows.map((row) => ({ ...row, altBanksMask: 1 })),
      "Alternate",
    ).warning,
  ).toEqual({
    text: "1/2",
    tone: "low",
  });
  expect(readTurn(rows).warning?.text).toBe("2/4");
});

test("energy, ammo, timer and switches are distinct states including a committed charge", () => {
  const empty = railRow("a", {
    energyBudgetAvailableJ: 899999,
    nextFireMicros: 6000000n,
  });
  const alone = readTurn([empty]);
  expect(alone.warning).toEqual({ text: "PWR", tone: "empty" });
  expect(alone.badge).toEqual({ text: "5", tone: "normal" });
  expect(alone.timer?.readyAt).toBe(6000);
  expect(alone.detail).toContain("Not enough energy");
  expect(readTurn([{ ...empty, ammoLeft: 0 }]).warning).toBeUndefined();
  expect(readTurn([{ ...empty, switchedOn: false }]).badge?.text).toBe("OFF");
  expect(readTurn([{ ...empty, mountOnline: false }]).warning).toBeUndefined();
  const funded = railRow("b", {
    chargeStartedMicros: 500000n,
    chargeReadyMicros: 2000000n,
    chargeFunded: true,
    shotEnergyNeededJ: 0,
    energyBudgetAvailableJ: 0,
    heatJ: 98,
    heatCapacityJ: 100,
    heatPerShotJ: 25,
  });
  expect(readTurn([empty, funded]).warning).toBeUndefined();
  expect(readTurn([funded]).chargeStatus).toBe("Release to fire");
  expect(readTurn([{ ...funded, chargeReadyMicros: 3000000n }])).toMatchObject({
    chargeStatus: "Charging",
    timer: { startedAt: 500, readyAt: 3000 },
  });
  expect(readTurn([{ ...funded, chargeFunded: false }]).chargeStatus).toBe(
    "Charging",
  );
  expect(
    readTurn([{ ...empty, nextFireMicros: 0n }, funded]).warning?.text,
  ).toBe("1/2");
  expect(
    readTurn([{ ...empty, nextFireMicros: 0n }, funded], "Round robin").warning,
  ).toBeUndefined();
});

test("a hot or unloaded mount does not dilute the power count", () => {
  const rows = [
    railRow("a", { heatJ: 91, heatCapacityJ: 100, heatPerShotJ: 10 }),
    railRow("b", { ammoLeft: 0 }),
    railRow("c"),
    railRow("d"),
  ];
  expect(readTurn(rows).warning?.text).toBe("1/2");
  expect(readTurn(rows, "Alternate").warning).toBeUndefined();
  expect(readTurn(rows, "Round robin").warning).toBeUndefined();
});
