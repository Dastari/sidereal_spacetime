import type {
  StationAssembly,
  StationAssemblyModule,
  StationTerminal,
} from "@sidereal/content/station-assembly";
import {
  stationLayout,
  type StationLayout,
} from "@sidereal/content/station-layout";
import { assemblyPanels, type ModuleFrame } from "./station-assembly-geometry";

const quarter = Math.PI / 2;

function chevron(
  f: ModuleFrame,
  x: number,
  y: number,
  z: number,
  colour: "primary" | "gold",
) {
  for (const side of [-1, 1])
    f.child(x, y + side * 0.49, -side * 0.66).mark(colour, 0, 0, z, 1.36, 0.38);
}

// Each district is a grid of variable-size terminals. Route along the
// shared clearances of their packing cells. Keep the last nine metres of
// each corner free for the angled perimeter and its structural return.
function circulation(
  f: ModuleFrame,
  m: StationAssemblyModule,
  terminals: StationTerminal[],
) {
  if (!m.room || !terminals.length) return;
  const { length: l, width: w } = m.room;
  const centers = terminals.map((t) => {
    const dx = t.x - m.x,
      dy = t.y - m.y,
      c = Math.cos(m.angle),
      s = Math.sin(m.angle);
    return { x: dx * c + dy * s, y: dy * c - dx * s, t };
  });
  const cellX = l / new Set(centers.map((v) => Math.round(v.x))).size;
  const cellY = w / new Set(centers.map((v) => Math.round(v.y))).size;
  function aisle(row: ModuleFrame, span: number, z: number, outer: boolean) {
    const length = span - (outer ? 18 : 0);
    row.mark("blue", 0, 0, z, length, 3.76);
    for (const side of [-1, 1])
      row.mark("gold", 0, 1.66 * side, z + 0.011, length, 0.27);
    for (let i = -length / 2 + 5; i < length / 2 - 3; i += 12)
      row.mark("primary", i, 0, z + 0.022, 4, 0.26);
  }
  for (let turn = 0; turn < 2; turn++) {
    const axis = f.child(0, 0, turn * quarter);
    const span = turn ? w : l,
      width = turn ? l : w,
      step = turn ? cellX : cellY;
    for (let i = 0; i <= Math.round(width / step); i++) {
      aisle(
        axis.child(0, step * i - width / 2),
        span,
        0.13 + turn * 0.035,
        i === 0 || i === Math.round(width / step),
      );
    }
  }
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const corner = f.child(
        i * (l / 2 - 4.5),
        j * (w / 2 - 4.5),
        (-i * j * Math.PI) / 4,
      );
      corner.mark("blue", 0, 0, 0.2, 14, 3.76);
      corner.mark("gold", 0, 0, 0.21, 13, 0.42);
    }
  for (const { x, y, t } of centers) {
    const pad = f.child(x, y);
    pad.mark("metal", 0, 0, 0.02, cellX - 3.95, cellY - 3.95, 0.44);
    for (let u = 8; u < cellX - 3; u += 8)
      pad.mark("dark", u - cellX / 2, 0, 0.034, 0.26, cellY - 4);
    for (let v = 8; v < cellY - 3; v += 8)
      pad.mark("dark", 0, v - cellY / 2, 0.046, cellX - 4, 0.26);
    // Recessed apron, ring of service paint and short registration tabs.
    for (let turn = 0; turn < 4; turn++) {
      const edge = pad.child(0, 0, turn * quarter);
      const along = turn % 2 ? t.depth : t.width,
        across = turn % 2 ? t.width : t.depth;
      edge.mark("gold", 0, across / 2 + 1.62, 0.073, along + 2.9, 0.32);
      for (const end of [-1, 1]) {
        edge.mark(
          "gold",
          end * (along / 2 - 1.7),
          across / 2 + 2.2,
          0.084,
          6,
          0.75,
        );
        edge.mark(
          "ice",
          end * (along / 2 - 8),
          across / 2 + 2.1,
          0.084,
          3.2,
          0.36,
        );
      }
    }
    concourse(pad, t, cellX, cellY);
  }
}

// Orbital LOD. Keep the same floor, apertures and human-scale landmarks as
// each interior. Only opening a terminal loads its lights, meshes and systems.
function district(f: ModuleFrame, m: StationAssemblyModule, walk: Set<string>) {
  const { length: l, width: w } = m,
    cut = Math.min(l, w) * 0.133;
  f.plate("secondary", 0, 0, -16, l, w, 13, cut, 2);
  f.plate("dark", 0, 0, -3, l - 0.4, w - 0.4, 3, cut);
  for (let side = 0; side < 4; side++) {
    const angle = (side * Math.PI) / 2;
    const frame = f.child(0, 0, angle).child((side % 2 ? w : l) / 2, 0);
    const half = (side % 2 ? l : w) / 2 - cut;
    const gaps = m.ports
      .filter(
        (p) => walk.has(p.peerId) && Math.cos(p.angle - m.angle - angle) > 0.99,
      )
      .map((p) => ({
        v: (p.y - m.y) * Math.cos(p.angle) - (p.x - m.x) * Math.sin(p.angle),
        half: p.width / 2,
      }))
      .sort((a, b) => a.v - b.v);
    let from = -half;
    function wall(end: number) {
      if (end <= from) return;
      const span = end - from,
        y = (end + from) / 2;
      frame.plate("metal", -2.5, y, 0, 5, span, 9, 0.4, 0.6);
      frame.plate("primary", -2.5, y, 9, 4.6, span, 1.2);
      const panels = Math.max(1, Math.round(span / 22)),
        pitch = span / panels;
      for (let i = 0; i < panels; i++) {
        const at = from + pitch * (i + 0.5);
        frame.mark(
          i % 4 === 0 ? "accent" : "secondary",
          -2.5,
          at,
          10.26,
          4.58,
          pitch - 0.86,
        );
        frame.mark("metal", -2.5, at, 10.3, 3.62, pitch - 2.08);
        frame.mark("amber", -4.08, at, 10.36, 0.62, pitch * 0.46);
        frame.mark("amber", -5.63, at, 0.31, 0.64, pitch * 0.6);
        if (i % 2 === 0 && pitch > 5)
          frame.plate("trim", -2.5, at + pitch * 0.29, 10.32, 5.54, 2.14, 1.29);
      }
    }
    for (const gap of gaps) {
      wall(gap.v - gap.half);
      const lead =
        ((side % 2 ? w : l) - (side % 2 ? m.room!.width : m.room!.length)) / 2;
      frame.mark("blue", -lead / 2, gap.v, 0.25, lead, 10);
      for (const sign of [-1, 1]) {
        frame.mark("gold", -lead / 2, gap.v + 4.69 * sign, 0.27, lead, 0.46);
        frame.plate(
          "secondary",
          -2.6,
          gap.v + sign * (gap.half + 2),
          0,
          6.8,
          4.25,
          12,
        );
        frame.mark(
          "ice",
          -2.6,
          gap.v + sign * (gap.half + 2),
          12.12,
          4.6,
          2.25,
        );
        chevron(frame, -lead / 2, gap.v + sign * 2.0, 0.29, "primary");
      }
      from = gap.v + gap.half;
    }
    wall(half);
    const corner = frame.child(0, half, Math.PI / 4);
    corner.plate(
      "metal",
      -2.5,
      cut / Math.sqrt(2),
      0,
      5,
      cut * Math.SQRT2,
      10,
      1,
      0.6,
    );
    corner.plate("ice", -2.5, cut / Math.sqrt(2), 10, 1.7, cut, 0.45);
  }
}
function route(f: ModuleFrame, m: StationAssemblyModule) {
  const { arc, length: l, width: w } = m;
  const count = arc ? Math.ceil(Math.abs(arc.sweep) * 12) : 1;
  for (let i = 0; i < count; i++) {
    const strip = (
      colour: "dark" | "metal" | "ice" | "amber",
      offset: number,
      width: number,
      z: number,
      h: number,
    ) => {
      if (arc)
        f.sector(
          colour,
          arc.radius - offset * Math.sign(arc.sweep),
          width,
          arc.start + (arc.sweep * i) / count,
          arc.sweep / count,
          z,
          h,
        );
      else f.plate(colour, 0, offset, z, l, width, h);
    };
    strip("dark", 0, w, -12, 12);
    for (const sign of [-1, 1]) {
      strip("metal", sign * (w / 2 - 1.5), 3, 0, 6);
      strip(sign === 1 ? "ice" : "amber", sign * (w / 2 - 5), 1.15, 0, 0.32);
    }
    strip("metal", 0, w * 0.34, 0, 0.18);
    if (arc) {
      // The road follows the exact same sector steps as its underlay;
      // a tangent chord would cut the corners on a wide curve.
      const a = arc.start + (arc.sweep * (i + 0.5)) / count;
      const run = f.child(
        arc.radius * Math.cos(a),
        arc.radius * Math.sin(a),
        a + quarter,
      );
      const length =
        2 * arc.radius * Math.sin(Math.abs(arc.sweep) / (2 * count));
      run.mark("blue", 0, 0, 0.25, length + 0.4, 10);
      for (const side of [-1, 1])
        run.mark("gold", 0, side * 4.69, 0.27, length + 0.4, 0.46);
      run.mark("primary", 0, 0, 0.29, length * 0.44, 0.47);
    } else {
      f.mark("blue", 0, 0, 0.25, l, 10);
      for (const side of [-1, 1]) f.mark("gold", 0, 4.69 * side, 0.27, l, 0.46);
      for (let v = -l / 2 + 5; v < l / 2; v += 10) {
        f.mark("primary", v, 0, 0.28, 5, 0.47);
        for (const side of [-1, 1])
          f.mark("primary", v, side * (w / 2 - 1.5), 6.06, 6.6, 2.5);
      }
    }
  }
}

// Collapse contiguous four-metre wall tiles, preserving material changes
// and openings.
function partitions(base: ModuleFrame, p: StationLayout) {
  const edges = new Map<
    string,
    { vertical: boolean; line: number; glass: boolean; starts: number[] }
  >();
  for (const { x, y, part, turn, layer } of p.pieces) {
    if (layer !== "ground" || (part !== "wall" && part !== "window")) continue;
    const vertical = turn % 2 === 1;
    if (vertical && x === p.freightWidth) continue;
    const line = vertical ? x : y,
      from = (vertical ? y : x) - (turn > 1 ? 4 : 0);
    const key = [vertical, line, part].join();
    let edge = edges.get(key);
    if (!edge)
      edges.set(
        key,
        (edge = { vertical, line, glass: part === "window", starts: [] }),
      );
    edge.starts.push(from);
  }
  for (const { vertical, line, glass, starts } of edges.values()) {
    const row = vertical
      ? base.child(line, 0, Math.PI / 2)
      : base.child(0, line);
    starts.sort((a, b) => a - b);
    for (let i = 0; i < starts.length; i++) {
      const start = starts[i];
      while (i + 1 < starts.length && starts[i + 1] <= starts[i] + 4) i++;
      const length = starts[i] + 4 - start;
      row.plate(
        glass ? "window" : "primary",
        start + length / 2,
        0,
        1.1,
        length - 0.12,
        0.78,
        glass ? 3.76 : 3.84,
      );
    }
  }
}

function concourse(
  f: ModuleFrame,
  t: StationTerminal,
  cellX: number,
  cellY: number,
) {
  const p = stationLayout(t.program, t.seed);
  const { depth: d, freightWidth: freight, landing, coreWidth: w, wing } = p;
  const base = f.child(-p.width / 2, -d / 2);
  // Keep the service recesses beside the pier tiled. The dark apron follows
  // the building silhouette, never its rectangular reservation.
  base.mark("dark", w / 2, d / 2, 0.06, w + 2.4, d + 2.4, 0.6);
  if (wing.width) {
    base.mark(
      "dark",
      w + wing.width / 2 + 0.6,
      wing.y + wing.depth / 2,
      0.065,
      wing.width + 1.2,
      wing.depth + 2.4,
      0.6,
    );
    for (const [start, end] of [
      [0, wing.y],
      [wing.y + wing.depth, d],
    ]) {
      if (end - start < 5) continue;
      base.mark(
        "gold",
        w + 1.8,
        (start + end) / 2,
        0.08,
        0.33,
        end - start - 3,
      );
      for (let y = start + 3; y < end - 2; y += 6)
        base.mark(
          "primary",
          w + wing.width / 2,
          y,
          0.106,
          Math.min(wing.width - 3, 5),
          0.32,
        );
    }
  }
  // Split the floor around the arrivals recess. The jetway meets this
  // inner sill rather than laying a second coplanar face over the apron.
  const apron = p.forecourt;
  const front = apron.depth;
  base.plate("trim", w / 2, (d + front) / 2, 0, w, d - front, 1.1);
  base.plate("trim", apron.x / 2, front / 2, 0, apron.x, front, 1.1);
  const east = apron.x + apron.width;
  base.plate("trim", (east + w) / 2, front / 2, 0, w - east, front, 1.1);
  if (wing.width)
    base.plate(
      "trim",
      w + wing.width / 2,
      wing.y + wing.depth / 2,
      0,
      wing.width,
      wing.depth,
      1.1,
    );
  base.plate("secondary", freight / 2, d / 2, 1.1, freight - 1, d - 2, 0.3, 3);
  // Coarse panel seams follow the four-metre fitting grid even when
  // the surrounding facility changes scale.
  base.mark(
    "metal",
    (w + freight) / 2,
    (d + front) / 2,
    1.13,
    w - freight,
    d - front,
    0.84,
  );
  for (let x = freight + 4; x < w; x += 4)
    base.mark("dark", x, (d + front) / 2, 1.14, 0.18, d - front);
  for (let y = front + 4; y < d; y += 4)
    base.mark("dark", (w + freight) / 2, y, 1.15, w - freight, 0.18);
  const spine = base.child(p.atrium.x, p.atrium.y);
  spine.mark("blue", 0, (d + front) / 2 - p.atrium.y, 1.17, 4, d - front);
  const left = p.stairs[0] + 2,
    right = p.stairs[1] + 2;
  base.mark("blue", (left + right) / 2, p.atrium.y, 1.18, right - left + 4, 4);
  for (const side of [-1, 1]) {
    base.mark(
      "primary",
      p.atrium.x + side * 1.78,
      (d + front) / 2,
      1.19,
      0.28,
      d - front,
    );
    base.mark(
      "gold",
      (left + right) / 2,
      p.atrium.y + side * 1.77,
      1.2,
      right - left + 4,
      0.32,
    );
  }
  base.plate("primary", freight, d / 2, 1.1, 1, d - 2, 6);
  base.mark("secondary", freight, d / 2, 7.15, 0.7, d - 2);
  for (const gate of p.portals) {
    const q = base.child(gate.x, gate.y, (gate.turn * Math.PI) / 2);
    const width = gate.name === "FREIGHT" ? 8 : 4;
    const run =
      [
        cellY / 2 + d / 2 - gate.y,
        cellX / 2 + gate.x - p.width / 2,
        cellY / 2 + gate.y - d / 2,
        cellX / 2 + p.width / 2 - gate.x,
      ][gate.turn] - 1.88;
    const freightGate = gate.name === "FREIGHT";
    q.mark("blue", 0, run / 2, 0.22, width, run);
    q.plate("metal", 0, 4, 0, width, 8, 1.1);
    for (const side of [-1, 1]) {
      const u = side * (width / 2 - 0.4);
      q.mark("gold", u, run / 2, 0.235, 0.33, run);
      q.mark(freightGate ? "amber" : "ice", u, 4, 1.14, 0.34, 7.85);
    }
    chevron(q.child(0, 4, quarter), 0, 0, 1.17, "primary");
    if (run > 12)
      chevron(q.child(0, (8 + run) / 2, quarter), 0, 0, 0.26, "primary");
  }
  for (const room of p.rooms) {
    base.plate(
      "secondary",
      room.x + room.width / 2,
      room.y + room.depth / 2,
      1.4,
      room.width - 0.24,
      room.depth - 0.24,
      0.12,
    );
    for (const u of [-1.72, 1.72])
      base.plate("trim", room.door.x + u, room.door.y, 1.1, 0.48, 0.86, 3.89);
    base.plate("ice", room.door.x, room.door.y, 4.99, 3.92, 1, 0.35);
  }
  partitions(base, p);
  for (const piece of p.pieces) {
    if (piece.part === "shop" && piece.layer === "gallery") {
      const bay = base.child(piece.x, piece.y, (piece.turn * Math.PI) / 2);
      bay.plate("primary", 2, 1.8, 5.1, 3.92, 3.4, 3);
      bay.mark("amber", 2, 0.6, 8.27, 2.95, 0.4);
    }
    if (piece.part === "rack") {
      base.plate("secondary", piece.x + 2, piece.y + 1, 1.4, 3.8, 2.5, 5.4);
      base.mark("gold", piece.x + 2, piece.y + 1, 6.86, 2.9, 1.83);
      base.mark("dark", piece.x + 2, piece.y + 1, 6.9, 0.54, 1.9);
    }
    if (piece.part === "check") {
      base.plate("secondary", piece.x + 2, piece.y + 2, 1.1, 2.6, 3.8, 3.2);
      base.mark("ice", piece.x + 2, piece.y + 0.58, 4.34, 2.28, 0.48);
      base.mark("primary", piece.x + 2, piece.y + 2, 4.34, 2.28, 1.88);
    }
  }
  for (const y of t.program === "cargo" ? [10, 14] : [10]) {
    base.plate("dark", freight / 2 - 2, y, 1.4, freight - 4, 1.8, 0.8);
    for (const side of [-1, 1])
      base.mark(
        "amber",
        freight / 2 - 2,
        y + side * 0.74,
        2.26,
        freight - 4,
        0.23,
      );
    for (let x = 2; x < freight - 4; x += 2.5)
      base.mark("metal", x, y, 2.26, 1.42, 1.18);
  }
  base.plate(
    "metal",
    (w + freight) / 2,
    (landing + d) / 2,
    4,
    w - freight,
    d - landing,
    1.1,
  );
  base.mark("blue", (w + freight) / 2, landing + 2, 5.14, w - freight, 3.92);
  base.mark("ice", (w + freight) / 2, landing + 3.5, 5.19, w - freight, 0.31);
  for (const x of p.stairs)
    for (let i = 0; i < 5; i++)
      base.plate(
        "trim",
        x + 2,
        landing - 7.2 + i * 1.6,
        1.1,
        4,
        1.6,
        0.8 * (i + 1),
      );
  for (const shop of p.boutiques) {
    const bay = base.child(shop.x, shop.y);
    bay.plate(
      shop.kind === "outfitter" ? "accent" : "secondary",
      4,
      5.9,
      5.1,
      7.6,
      3.8,
      3.6,
    );
    bay.plate(
      shop.kind === "outfitter" ? "ice" : "amber",
      4,
      0.28,
      8.12,
      7.6,
      0.7,
      0.48,
    );
    for (const x of [0.4, 7.6]) bay.plate("trim", x, 2.05, 5.1, 0.5, 3.9, 3);
  }
  const circle = base.child(p.atrium.x, p.atrium.y);
  circle.drum("secondary", 5.02, 1.24, 0.56, 0, 12);
  for (let i = 0; i < 12; i++) {
    const arm = circle.child(0, 0, (i * Math.PI) / 6);
    arm.mark("ice", 4.46, 0, 1.87, 0.35, 1.74);
    if (i % 3 !== 0) arm.mark("accent", 2.92, 0, 1.88, 1.02, 1.42);
  }
  circle.drum("metal", 1.62, 1.8, 1.18, 0, 8);
  circle.drum(
    t.program === "resort" ? "amber" : "ice",
    1.24,
    2.98,
    2.15,
    0.6,
    8,
  );
}
export function stationCutawayGeometry(assembly: StationAssembly) {
  // The cutaway camera stays above the deck, so the undersides of
  // these slabs and fittings can never face the viewer.
  const builder = assemblyPanels({ undersides: false });
  const walk = new Set(
    assembly.modules.filter((m) => m.walkable).map((m) => m.id),
  );
  for (const m of assembly.modules) {
    const f = m.arc
      ? builder.frame(m.arc.x, m.arc.y, 0)
      : builder.frame(m.x, m.y, m.angle);
    if (m.kind === "corridor") route(f, m);
    else if (m.room) {
      district(f, m, walk);
      circulation(
        f,
        m,
        assembly.terminals.filter((t) => t.district === m.id),
      );
    } else {
      f.plate("metal", 0, 0, -8, m.length, m.width, 3.2);
      if (m.kind === "solar") {
        const count = Math.ceil(m.length / 24);
        for (let i = 0; i < count; i++)
          f.plate(
            "solar",
            m.length * ((i + 0.5) / count - 0.5),
            0,
            -4.8,
            m.length / count - 1.5,
            m.width - 3,
            1.4,
          );
      } else f.plate("secondary", 0, 0, -4.8, m.length, m.width * 0.55, 5);
    }
  }
  return { batches: builder.batches, bounds: builder.bounds() };
}
