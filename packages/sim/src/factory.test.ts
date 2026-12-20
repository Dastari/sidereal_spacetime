import { canSnapProduct, placedPort } from "./factory-connections";
import { machineLayout } from "@sidereal/content/factory";
import { expect, test } from "vitest";
import {
  manufacturingCatalog,
  FACILITIES,
} from "@sidereal/content/manufacturing";
import { FACTORY_PROFILES, transportFor } from "@sidereal/content/factory";
import { stepFactory, type Plant, type Link } from "./factory";

const catalog = manufacturingCatalog();
function machine(target: string): Plant {
  const p = catalog.get(target)!;
  return {
    facility: p.recipe?.facility ?? "extractor",
    size: "md",
    target,
    input: {},
    output: {},
    deposit: p.source ? { source: p.source, remaining: 10 } : undefined,
  };
}
const tap = () => ({
  powerKj: 50000000,
  coolingKj: 50000000,
  fuelKj: 50000000,
});
test("every catalogue recipe fits, finishes and accounts for its utilities", () => {
  for (const p of catalog.values()) {
    const m = machine(p.id),
      feed = tap(),
      taps = { m: feed };
    m.input = { ...p.recipe?.inputs };
    const profile = FACTORY_PROFILES[m.facility],
      [kw, time] = FACILITIES[m.facility],
      seconds = p.recipe?.seconds ?? time;
    for (let i = 0; i < seconds; i++) stepFactory(catalog, { m }, [], taps);
    expect(m.output, p.id).toEqual({ [p.id]: p.recipe?.output ?? 1 });
    expect(feed).toEqual({
      powerKj: tap().powerKj - kw * seconds,
      coolingKj: tap().coolingKj - profile.heatKw * seconds,
      fuelKj: tap().fuelKj - profile.fuelKw * seconds,
    });
  }
});
test("finite deposit feeds the furnace and its belt stalls when casting is blocked", () => {
  const mine = machine("iron-ore"),
    cast = machine("iron-ingot");
  const taps = { mine: tap(), cast: tap() };
  const link: Link = {
    from: "mine",
    to: "cast",
    product: mine.target,
    via: "belt",
  };
  const tick = () => stepFactory(catalog, { mine, cast }, [link], taps);
  for (let i = 0; i < 20; i++) tick();
  expect(mine.output[mine.target]).toBe(1);
  expect(cast.input[mine.target]).toBe(9);
  expect(tick()).toEqual({ mine: "starved", cast: "working" });
  expect(mine.deposit?.remaining).toBe(0);
  expect(cast.job?.escrow).toEqual({ "iron-ore": 10 });
  const snapshot = structuredClone(cast.job);
  for (const [service, why] of [
    ["coolingKj", "cooling"],
    ["powerKj", "power"],
    ["fuelKj", "fuel"],
  ] as const) {
    taps.cast[service] = 0;
    const before = { ...taps.cast };
    expect(tick().cast).toBe(why);
    expect(taps.cast).toEqual(before);
    expect(cast.job).toEqual(snapshot);
    taps.cast = tap();
  }
  cast.output[cast.target] = 64;
  expect(tick().cast).toBe("blocked");
  expect(cast.job).toEqual(snapshot);
  cast.output[cast.target] = 0;
  for (let i = 0; i < 7; i++) tick();
  expect(cast.output).toEqual({ "iron-ingot": 8 });
  expect(tick().cast).toBe("starved");
});
test("pipes, belts and gantries are typed and capped before any stock moves", () => {
  for (const [id, target, n] of [
    ["hydrogen-gas", "liquid-hydrogen", 10],
    ["lithium-brine", "lithium-salts", 8],
    ["iron-ore", "iron-ingot", 4],
    ["component:thrust-block.sm", "ship:fed.s.wren", 1],
  ] as const) {
    const a = machine(id),
      b = machine(target),
      taps = { a: tap(), b: { ...tap(), powerKj: 0 } };
    a.output[id] = 12;
    const via = transportFor(catalog.get(id)!);
    const link: Link = { from: "a", to: "b", product: id, via };
    const tick = (routes: Link[]) =>
      stepFactory(catalog, { a, b }, routes, taps);
    expect(() => tick([link, link])).toThrow("Output already connected");
    expect(() =>
      tick([{ ...link, via: via === "gas" ? "belt" : "gas" }]),
    ).toThrow("Incompatible");
    expect(a.output[id]).toBe(12);
    tick([link]);
    expect(a.output[id]).toBe(12 - n);
    expect(b.input[id]).toBe(n);
  }
});

test("a small furnace has one stack each way, no conveyor access in either direction", () => {
  const a = machine("iron-ore"),
    b = machine("iron-ingot");
  const taps = { a: tap(), b: tap() };
  const link: Link = { from: "a", to: "b", product: a.target, via: "belt" };
  const tick = (links: Link[] = []) =>
    stepFactory(catalog, { a, b }, links, taps);
  a.output = { "iron-ore": 10 };
  for (const size of ["md", "sm"] as const) {
    a.size = size;
    b.size = size === "sm" ? "md" : "sm";
    expect(() => tick([link])).toThrow("Missing transport port");
    expect(a.output["iron-ore"]).toBe(10);
  }
  b.size = "sm";
  b.input = { "iron-ore": 20, "nickel-ore": 1 };
  expect(() => tick()).toThrow("one stack");
  b.input = { "iron-ore": 20 };
  b.output = { glass: 1 };
  expect(tick().b).toBe("blocked");
  expect(b.input["iron-ore"]).toBe(20);
  b.output = {};
  for (let i = 0; i < 16; i++) tick();
  expect(b.output).toEqual({ "iron-ingot": 16 });
  expect(b.input["iron-ore"]).toBe(0);
});
test("every small machine accepts sequential manual ingredients with no material lost", () => {
  for (const p of catalog.values()) {
    const m = machine(p.id);
    m.size = "sm";
    const supply = { m: tap() };
    const tick = () => stepFactory(catalog, { m }, [], supply).m;
    for (const [id, n] of Object.entries(p.recipe?.inputs ?? {})) {
      m.input = { [id]: n };
      tick();
      expect(m.input[id] ?? 0, p.id).toBe(0);
    }
    if (!p.recipe) tick();
    while (m.job) tick();
    expect(m.output, p.id).toEqual({ [p.id]: p.recipe?.output ?? 1 });
    expect(m.staged).toBeUndefined();
  }
});

test("only opposed and coincident transport endpoints snap, including after turning", () => {
  const { ports } = machineLayout("smelter", "md");
  const a = ports.find((p) => p.name === "solid_out")!;
  const b = ports.find((p) => p.name === "solid_in")!;
  expect(canSnapProduct(a, placedPort(b, 3, 0, 0, 0))).toBe(true);
  expect(
    canSnapProduct(placedPort(a, 0, 0, 0, 1), placedPort(b, 0, 3, 0, 1)),
  ).toBe(true);
  expect(canSnapProduct(a, placedPort(b, 3, 0, 0.01, 0))).toBe(false);
  expect(canSnapProduct(a, placedPort(b, 0, -2, 0, 2))).toBe(false);
  expect(canSnapProduct(a, { ...b, position: a.position, kind: "fluid" })).toBe(
    false,
  );
  const manual = machineLayout("smelter", "sm").ports.filter(
    (p) => p.kind === "manual",
  );
  expect(manual.map((p) => p.name)).toEqual(["manual_in", "manual_out"]);
  expect(
    canSnapProduct(manual[0], { ...manual[1], position: manual[0].position }),
  ).toBe(false);
});
