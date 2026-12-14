/** Authoring frame in metres, +Y north. A bay spans four 1m construction cells.
 * A shape recipe never chooses a paint, material or light. */
export const stationPrograms = {
  gateway: {
    name: "Passenger hub",
    bays: 16,
    freight: 4,
    lanes: 3,
    shops: ["TRANSIT", "MEDICAL", "TICKETS", "OUTFITTER", "EXCHANGE", "CAFÉ"],
  },
  cargo: {
    name: "Freight exchange",
    bays: 20,
    freight: 8,
    lanes: 2,
    shops: ["DISPATCH", "HAULAGE", "BONDED GOODS", "MANIFEST", "CREW MESS"],
  },
  resort: {
    name: "Orbital hotel",
    bays: 18,
    freight: 4,
    lanes: 2,
    shops: [
      "RECEPTION",
      "GARDENS",
      "GALLERY",
      "OBSERVATORY",
      "SKY BAR",
      "SUITES",
    ],
  },
  research: {
    name: "Science outpost",
    bays: 16,
    freight: 5,
    lanes: 2,
    shops: [
      "BIO LAB",
      "INFIRMARY",
      "SURVEY",
      "ARCHIVE",
      "SAMPLES",
      "FIELD KIT",
    ],
  },
} as const;
export type StationProgram = keyof typeof stationPrograms;
export type StationPart =
  | "orbit"
  | "dais"
  | "globe"
  | "crown"
  | "facade"
  | "plating"
  | "intake"
  | "bumper"
  | "jetway"
  | "shutter"
  | "beacon"
  | "vault"
  | "vaultEnd"
  | "board"
  | "stanchion"
  | "floor"
  | "wall"
  | "window"
  | "arc"
  | "quadrant"
  | "rail"
  | "newel"
  | "post"
  | "store"
  | "case"
  | "locker"
  | "cubby"
  | "island"
  | "diner"
  | "lantern"
  | "shop"
  | "soffit"
  | "check"
  | "belt"
  | "rack"
  | "array"
  | "stair"
  | "conduit"
  | "plant"
  | "parcel"
  | "console"
  | "planter"
  | "ridge"
  | "ramp"
  | "clamp"
  | "grille"
  | "hatch"
  | "railCap"
  | "bench";
export type StationLayer = "ground" | "gallery" | "roof";
export interface StationPlacement {
  part: StationPart;
  x: number;
  y: number;
  z: number;
  turn: number;
  layer: StationLayer;
  label?: string;
}
export const BAY = 4;
export function stationLayout(program: StationProgram, seed: number) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw Error("Expected a 32-bit station seed");
  let state = seed;
  function pick(limit: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * limit);
  }
  const spec = stationPrograms[program];
  const w = spec.bays + 2 * pick(4),
    h = 11 + pick(4),
    split = spec.freight + pick(2);
  const mid = split + Math.floor((w - split) / 2);
  const pieces: StationPlacement[] = [];
  const lanternY = Math.floor((h - 2) / 2);
  const underVault = (x: number, y: number) =>
    x >= mid - 3 && x < mid + 3 && y >= lanternY && y < lanternY + 2;
  const joints = new Map<string, StationPlacement>();
  // A post owns a junction, never an individual wall. A full-height return
  // replaces the short newel where a balustrade meets a partition.
  function place(
    part: StationPart,
    x: number,
    y: number,
    layer: StationLayer = "ground",
    turn = 0,
    label?: string,
    z = 0,
  ) {
    const row: StationPlacement = {
      part,
      x: x * BAY,
      y: y * BAY,
      z: z + (layer === "gallery" ? 4 : layer === "roof" ? 8 : 0),
      turn,
      layer,
      ...(label ? { label } : {}),
    };
    if (part === "post" || part === "newel") {
      const key = [x, y, layer].join();
      if (joints.get(key)?.part !== "post") joints.set(key, row);
    } else pieces.push(row);
  }
  function edge(
    part: "window" | "wall" | "rail",
    x: number,
    y: number,
    layer: StationLayer,
    turn: number,
    label?: string,
  ) {
    const joint = part === "rail" ? "newel" : "post";
    place(part, x, y, layer, turn, label);
    place(joint, x, y, layer);
    place(joint, x + [1, 0, -1, 0][turn], y + [0, 1, 0, -1][turn], layer);
  }
  const corners = [
    [w - 2, h - 2, 0],
    [2, h - 2, 1],
    [2, 2, 2],
    [w - 2, 2, 3],
  ];
  // A seed can extend the mezzanine along either end of the departures hall.
  const east = pick(2) === 1;
  const landing = h - 3;
  const stairs = [split + 2, Math.max(mid + 2, w - 4)];
  const mezz = (x: number, y: number) =>
    x >= split &&
    x < w &&
    y < h &&
    (y >= landing || (y >= 4 && (east ? x >= w - 2 : x < split + 2)));
  for (let x = 0; x < w; x++)
    for (let y = 0; y < h; y++) {
      if ((x < 2 || x >= w - 2) && (y < 2 || y >= h - 2)) continue;
      place("floor", x, y);
      if (!underVault(x, y)) place("floor", x, y, "roof");
      if (!mezz(x, y)) continue;
      place("floor", x, y, "gallery");
      if (!mezz(x, y - 1) && !(y === landing && stairs.includes(x)))
        edge("rail", x, y, "gallery", 0);
      if (x > split && !mezz(x - 1, y)) edge("rail", x, y, "gallery", 1);
      if (x < w - 1 && !mezz(x + 1, y)) edge("rail", x + 1, y, "gallery", 1);
    }
  for (const [x, y, t] of corners) {
    place("quadrant", x, y, "ground", t);
    place("bumper", x, y, "ground", t);
    place("quadrant", x, y, "roof", t);
    if (!t) place("quadrant", x, y, "gallery", t);
    for (const layer of ["ground", "gallery"] as const) {
      place("arc", x, y, layer, t);
      place("post", x + (x === 2 ? -2 : 2), y, layer);
      place("post", x, y + (y === 2 ? -2 : 2), layer);
    }
  }
  const lanes = Array.from({ length: spec.lanes }, (_, i) => mid - 1 + i);
  const gate = h - 4;
  const docks = [split + 1, mid, w - 4].filter(
    (x, i) => !i || x > (i === 1 ? split + 1 : mid) + 1,
  );
  for (let x = mid - 3; x < mid + 3; x++) place("vault", x, lanternY, "roof");
  place("vaultEnd", mid - 3, lanternY, "roof", 1);
  place("vaultEnd", mid + 3, lanternY + 2, "roof", 3);
  for (const x of [2, w - 4]) place("beacon", x, h - 2, "roof");
  for (const x of [split + 1, w - 4]) place("beacon", x, 1, "roof");
  // One spandrel spans both decks. Group quiet plates between service
  // bays, leaving unarmoured passenger windows and all gate throats clear.
  const skin = (i: number) =>
    (["plating", "plating", "intake", "facade", "plating", "intake"] as const)[
      (seed + i) % 6
    ];
  for (let y = 4; y < h - 2; y++) place(skin(y), 0, y, "ground", 1);

  for (const layer of ["ground", "gallery"] as const) {
    const lower = layer === "ground";
    for (let x = 2; x < w - 2; x++) {
      if (!lower || !docks.includes(x)) {
        const solid = x < split || (!docks.includes(x) && x % 3 !== 0);
        edge(solid ? "wall" : "window", x, h, layer, 0);
        if (lower && solid) place(skin(x), x, h);
      }
      if (!lower || x !== mid) {
        const solid = x < split || (x !== mid && x % 3 !== 1);
        edge(solid ? "wall" : "window", x + 1, 0, layer, 2);
        if (lower && solid) place(skin(w - x), x + 1, 0, "ground", 2);
      }
      if (x < split && x % 2 === 0)
        place("conduit", x, h, layer, 0, undefined, 2.4);
    }
    for (let y = 2; y < h - 2; y++) {
      if (!lower || y !== gate) edge("window", w, y + 1, layer, 3);
      if (!lower || y > 3) edge("wall", 0, y, layer, 1);
      if (y > 3) place("conduit", 0, y, layer, 1, undefined, 2.6);
    }
    // Continuous controlled boundary between bonded cargo and public circulation.
    for (let y = 0; y < h; y++) edge("wall", split, y, layer, 1);
  }
  // Lintels on the gallery slab above the three external openings.
  const portals = [
    { name: "ARRIVALS", x: mid + 0.5, y: 0, turn: 2 },
    { name: "GATE 01", x: w, y: gate + 0.5, turn: 3 },
    ...docks.map((x, i) => ({
      name: "GATE 0" + (i + 2),
      x: x + 0.5,
      y: h,
      turn: 0,
    })),
    { name: "FREIGHT", x: 0, y: 3, turn: 1 },
  ];
  for (const p of portals) {
    // The wide freight opening mates to two standard bridges. Reserve
    // the west end of the array bank for the two conveyor centre lines.
    const sockets = p.name === "FREIGHT" ? [p.y - 0.5, p.y + 0.5] : [p.y];
    for (const center of sockets) {
      const c = [1, 0, -1, 0][p.turn],
        s = [0, 1, 0, -1][p.turn];
      const x = p.x - 0.5 * c,
        y = center - 0.5 * s;
      place("jetway", x, y, "ground", p.turn);
      for (const [dist, z] of [
        [7.27, 0],
        [7.43, 1.325],
      ]) {
        place(
          "shutter",
          x - (s * dist) / BAY,
          y + (c * dist) / BAY,
          "ground",
          p.turn,
          undefined,
          z,
        );
      }
      if (p.name.startsWith("GATE"))
        place(
          "stanchion",
          x + (0.25 * c + 1.5 * s) / BAY,
          y + (0.25 * s - 1.5 * c) / BAY,
          "ground",
          p.turn,
        );
    }
  }
  const atrium = { x: (mid + 0.5) * BAY, y: landing * BAY - 10 };
  place("dais", atrium.x / BAY, atrium.y / BAY);
  for (let turn = 0; turn < 4; turn++)
    place("orbit", atrium.x / BAY, atrium.y / BAY, "ground", turn);
  place("globe", atrium.x / BAY, atrium.y / BAY, "ground", 0, undefined, 2.6);
  place("board", mid - 1.5, 4.25);
  for (const x of [mid - 1.75, mid - 0.25]) {
    place("plant", x, 4.25);
    place("planter", x, 4.625);
  }
  for (const x of stairs) place("stair", x, landing - 2);
  for (const x of lanes.slice(1)) place("newel", x, 3);
  for (let x = split; x < w; x++) {
    if (lanes.includes(x))
      place("check", x, 2.5, "ground", 0, x === mid ? "CUSTOMS" : "SECURITY");
    else edge("wall", x, 3, "ground", 0);
  }
  // Service corridors behind the counters, a clear gallery landing,
  // and a separate check-in row facing arrivals.
  const first = pick(spec.shops.length);
  for (let x = split; x < w - 2; x++) {
    const name = (i: number) => spec.shops[(first + x + i) % spec.shops.length];
    if (x !== split && x !== w - 3 && x !== mid) {
      if (!docks.includes(x)) place("shop", x, h - 1, "ground", 0, name(0));
      if (x > split + 4) place("shop", x, h - 1, "gallery", 0, name(2));
    }
    if (Math.abs(x - mid) > 2 && x !== split)
      place("shop", x + 1, 1, "ground", 2, name(3));
  }
  // Two connected double bays share a single return. Keep the first four
  // metres beyond each stair entirely clear. All shop fitting offsets below
  // use the same half-metre snap grid as the ship inventory.
  const shopStart = split + 1;
  const foodFirst = pick(2) === 1;
  const boutiques = (["outfitter", "diner"] as const).map((kind, i) => {
    const left = shopStart + (foodFirst ? 1 - i : i) * 2;
    const back = h - 2;
    const label =
      kind === "outfitter"
        ? {
            gateway: "VECTOR SUPPLY",
            cargo: "HAULER KIT",
            research: "EXPEDITION",
            resort: "SKY SPORTS",
          }[program]
        : {
            gateway: "SUNSPOT DELI",
            cargo: "NIGHT CANTEEN",
            research: "GREENHOUSE",
            resort: "AZURE TEA",
          }[program];
    function fit(part: StationPart, x: number, y: number, z = 0, turn = 0) {
      place(
        part,
        left + x / BAY,
        back + y / BAY,
        "gallery",
        turn,
        part === "store" ? label : undefined,
        z,
      );
    }
    fit("store", 2, 0);
    for (const u of [0, 1])
      for (const v of [0, 1]) place("soffit", left + u, back + v, "roof");
    if (kind === "outfitter") {
      const order = pick(2)
        ? (["locker", "case", "cubby"] as const)
        : (["case", "cubby", "locker"] as const);
      order.forEach((part, index) => fit(part, 1 + index * 2, 7));
      fit("island", 1, 3);
      fit("plant", 7, 1);
      fit("console", 7, 4, 0, 3);
    } else {
      fit("diner", 2, 6.5);
      fit("lantern", 2, 4.5, 2.55);
      fit("lantern", 2, 2, 2.55);
      fit("island", 3, 4);
      fit("plant", 1, 6);
      fit("plant", 7, 6);
      fit("planter", 1.5, 1);
      fit("planter", 6.5, 1);
    }
    return { kind, label, x: left * BAY, y: back * BAY };
  });
  for (const x of [shopStart, shopStart + 2, shopStart + 4]) {
    for (const y of [h - 2, h - 1])
      edge(y === h - 1 ? "wall" : "window", x, y, "gallery", 1);
  }
  for (let x = split + 1; x < w - 1; x++) {
    if (stairs.includes(x) || Math.abs(x - mid) < 2) continue;
    for (let y = 5; y < landing - 2; y += 2) {
      if ((x + y) % 4 === 0) place("planter", x + 0.5, y + 0.125);
      else place("bench", x, y);
    }
  }
  // Infeed from the double port, turning aisle at the back of each rack.
  const belts = program === "cargo" ? 2 : 1;
  for (let x = 0; x < split - 1; x++)
    for (let lane = 0; lane < belts; lane++) place("belt", x, 2.25 + lane);
  for (let y = 5; y < h - 2; y += 2)
    for (let x = 1; x < split - 1; x++) place("rack", x, y);
  const panels = Math.min(
    gate - 4,
    2 + pick(3) + (program === "research" ? 2 : 0),
  );
  for (let i = 0; i < panels; i++) {
    const y =
      Math.max(4, Math.min(gate - panels, Math.floor((h - panels) / 2))) + i;
    for (let span = 0; span < (program === "research" ? 3 : 2); span++) {
      place("array", w + 0.05 + span * 2, y, "gallery", 0, undefined, 2);
      place("array", -0.425 - span * 2, y + 1, "gallery", 2, undefined, 2);
    }
  }
  // Service spines follow the freight partition and the passenger hall. Each
  // cap owns exactly one full bay and uses the same fittings as a ship.
  for (const x of [split - 1, mid, w - 2]) {
    for (let y = 1; y < h - 1; y++) {
      if (underVault(x, y)) continue;
      const end = y === h - 2 || underVault(x, y + 1);
      const part =
        y === 1 || end || underVault(x, y - 1)
          ? "ramp"
          : y === Math.floor(h / 2)
            ? "clamp"
            : "ridge";
      place(part, x + (end ? 0 : 1), y + (end ? 1 : 0), "roof", end ? 3 : 1);
    }
  }
  for (let x = 2; x < w - 2; x++) {
    if (x === split - 1 || x === mid || x === w - 2) continue;
    place("railCap", x, 0, "roof");
    place("railCap", x + 1, h, "roof", 2);
    if (x % 3 === 0 && Math.abs(x - mid) > 3)
      for (const y of [2, h - 3])
        place(pick(4) ? "grille" : "hatch", x, y, "roof");
  }
  // Furnish the unoccupied arc recesses and the side of each queue. These
  // pieces use their original ship sockets (centred on the foot of the prop).
  for (const layer of ["ground", "gallery"] as const) {
    for (const [u, v] of [
      [2, 5],
      [4, 4],
      [5, 2],
    ])
      place("planter", w - 2 + u / 4, h - 2 + v / 4, layer);
    for (const x of [split + 0.5, w - 2.5]) place("plant", x, h - 0.5, layer);
  }
  for (let x = split; x < w; x++) {
    if (lanes.includes(x)) continue;
    if ((x - split) % 3 === 0) place("console", x + 0.5, 2.75, "ground", 2);
    else if (program === "resort" || x % 2 === 1)
      place("planter", x + 0.5, 3.25);
  }
  for (let x = 0; x < split - 1; x++) {
    for (let lane = 0; lane < belts; lane++)
      if ((x + lane) % 2 === 0 || belts === 2)
        place("parcel", x + 0.5, 2.5 + lane, "ground", 0, undefined, 0.695);
  }
  // Paired equipment banks bracket the two open edges of the skylight.
  for (const y of [lanternY - 1, lanternY + 2]) {
    for (const x of [mid - 3, mid - 2, mid + 1, mid + 2]) {
      place(x === mid - 3 || x === mid + 2 ? "crown" : "grille", x, y, "roof");
    }
  }
  for (const x of [1, split - 2]) {
    for (let y = 4; y < h - 3; y++)
      place(y % 4 === 0 ? "hatch" : "crown", x, y, "roof");
  }
  pieces.push(...joints.values());
  return {
    program,
    boutiques,
    atrium,
    seed,
    width: w * BAY,
    depth: h * BAY,
    pieces,
    portals: portals.map((p) => ({ ...p, x: p.x * BAY, y: p.y * BAY })),
    freightWidth: split * BAY,
    landing: landing * BAY,
    stairs: stairs.map((x) => x * BAY),
    lanes: lanes.map((x) => x * BAY),
  };
}
export type StationLayout = ReturnType<typeof stationLayout>;
