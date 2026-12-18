import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { Scene } from "@babylonjs/core/scene";
import {
  BAY,
  type StationLayer,
  type StationLayout,
  type StationPlacement,
} from "@sidereal/content/station-layout";

import {
  apron,
  chevron,
  eyelet,
  floorLights,
  grille,
  insetBar,
  lane,
  path,
  perimeter,
  ring,
  stencil,
  threshold,
  warning,
} from "./floor-decals";

type Paint = CanvasRenderingContext2D;
const size = 2048,
  border = 12;
// Allocate half the map to the ground floor where the close-up cameras live.
// Rows are measured from the bottom of the texture, as in plan coordinates.
const sheets = {
  ground: [0, 1024],
  gallery: [1024, 640],
  roof: [1664, 384],
} as const;
export function deckUV(
  plan: StationLayout,
  x: number,
  y: number,
  layer: StationLayer,
): [number, number] {
  const [bottom, height] = sheets[layer];
  return [
    (border + (x * (size - 2 * border)) / plan.width) / size,
    (bottom + border + (y * (height - 2 * border)) / plan.depth) / size,
  ];
}

const ink = "#24314b",
  gold = "#ffca51",
  cyan = "#5aeaff";

function plates(
  ctx: Paint,
  plan: StationLayout,
  layer: StationLayer,
  west = 0,
  south = 0,
  east = plan.width,
  north = plan.depth,
) {
  const roof = layer === "roof";
  const span = roof ? BAY : 2;
  for (let x = west; x < east; x += span)
    for (let y = south; y < north; y += span) {
      const freight = x < plan.freightWidth;
      const index = ((x * 37 + y * 19 + plan.seed) >>> 1) % 7;
      if (roof) ctx.fillStyle = index === 1 ? "#77879e" : "#576984";
      else if (freight) ctx.fillStyle = index < 3 ? "#71757d" : "#80848b";
      else if (layer === "gallery" && y >= plan.depth - 8)
        ctx.fillStyle = index < 2 ? "#74757a" : "#83858a";
      else ctx.fillStyle = index < 2 ? "#989da4" : "#a4a8b0";
      ctx.fillRect(x + 0.021, y + 0.021, span - 0.042, span - 0.042);
      if (!roof) {
        // Alternate rolling direction on adjacent bays. A single sampled
        // highlight and darker return pick out the stamped metal at a distance.
        const along = ((x + y) / span) % 2 === 0;
        const roll = ctx.createLinearGradient(
          x,
          y,
          x + (along ? span : 0),
          y + (along ? 0 : span),
        );
        roll.addColorStop(0, "#07173540");
        roll.addColorStop(0.08, "#09173100");
        roll.addColorStop(0.5, freight ? "#ffd68f11" : "#daeaff21");
        roll.addColorStop(0.9, "#111f3408");
        roll.addColorStop(1, "#0a172f55");
        ctx.fillStyle = roll;
        ctx.fillRect(x + 0.03, y + 0.03, span - 0.06, span - 0.06);
        path(
          ctx,
          "#0d1d389a",
          0.045,
          x + 0.08,
          y + 0.08,
          x + span - 0.07,
          y + 0.08,
          x + span - 0.07,
          y + span - 0.08,
        );
        if (index === 1 || index === 6) {
          path(ctx, "#101b347c", 0.045, x + 0.07, y + 0.48, x + 0.49, y + 0.07);
          path(ctx, "#edf2ff77", 0.036, x + 0.09, y + 0.54, x + 0.55, y + 0.08);
          path(
            ctx,
            "#101b347c",
            0.045,
            x + span - 0.48,
            y + span - 0.07,
            x + span - 0.07,
            y + span - 0.48,
          );
        }
      }
      // The cutouts and bright rolled lip stay continuous across mesh seams.
      path(
        ctx,
        "#ffffff59",
        0.049,
        x + 0.08,
        y + 0.14,
        x + 0.08,
        y + span - 0.09,
        x + span - 0.15,
        y + span - 0.09,
      );
      // The shop apron has its own pair of grilles flanking the sector
      // stencil. Keep all automatically placed service cuts outside it.
      if (
        layer === "gallery" &&
        plan.boutiques.some(
          (shop) => x >= shop.x && x < shop.x + 8 && y >= shop.y,
        )
      )
        continue;
      if (!roof && index === 5) {
        grille(ctx, x + 0.29, y + 0.21, 1.42);
      } else if (index === 3 || roof) {
        ctx.fillStyle = "#273959ab";
        for (let n = 0; n < 3; n++)
          ctx.fillRect(x + 0.21, y + 0.16 + 0.105 * n, 0.48, 0.056);
      }
      if (!roof) {
        ctx.fillStyle = "#1a2339b8";
        for (const u of [0.13, 1.78])
          for (const v of [0.13, 1.78])
            ctx.fillRect(x + u, y + v, 0.096, 0.096);
      }
    }
  // Anchor plates at tile junctions once all four neighbours have been painted.
  for (let x = BAY; x < plan.width; x += BAY)
    for (let y = BAY; y < plan.depth; y += BAY) eyelet(ctx, x, y);
}

function routes(ctx: Paint, plan: StationLayout, layer: StationLayer) {
  const { freightWidth: split, coreWidth: w, landing, depth: h, stairs } = plan;
  if (layer === "roof") {
    for (const y of [6, h - 6]) {
      path(ctx, ink, 3.7, 8, y, w - 8, y);
      for (let x = 9; x < w - 11; x += 4) {
        ctx.fillStyle = x % 16 === 1 ? "#ce5264" : "#8c9bb5";
        ctx.fillRect(x, y - 1.72, 3.84, 3.44);
        ctx.fillStyle = "#23314c";
        for (let i = 0; i < 5; i++)
          ctx.fillRect(x + 0.41 + i * 0.32, y - 1.15, 0.18, 2.3);
      }
    }
    return;
  }
  if (layer === "gallery") {
    const side = gallerySide(plan);
    // A single chamfered path keeps the edge stripes joined on either
    // gallery return. Separate crossing strokes would cap the walk-through.
    const west = side === split + 4;
    lane(
      ctx,
      floorLights.gallery,
      side,
      18,
      side,
      landing + 0.5,
      side + (west ? 2 : -2),
      landing + 2.5,
      west ? w - 5 : split + 2,
      landing + 2.5,
    );
    for (let y = 20; y < landing; y += 4) chevron(ctx, side, y, 0, "#e9edff");
    stencil(
      ctx,
      "G2   /   PROMENADE",
      (stairs[0] + stairs[1]) / 2 + 2,
      landing + 2.42,
      9,
      1.05,
    );
    for (const x of stairs) {
      warning(ctx, x + 0.24, landing + 0.25, 3.52);
      chevron(ctx, x + 2, landing + 1.5, Math.PI, gold);
    }
    return;
  }
  // Route through the customs passage, keeping the branch to Gate 01 on
  // the approach side of both staircases and beyond the last bench.
  const entry = plan.portals.find((p) => p.name === "ARRIVALS")!.x;
  const gate = plan.portals.find((p) => p.name === "GATE 01")!.y;
  const branch = plan.atrium.y;
  lane(
    ctx,
    gold,
    stairs[0] + 2,
    branch,
    w - 11,
    branch,
    w - 10,
    branch + 1,
    w - 10,
    gate - 1,
    w - 9,
    gate,
    plan.width,
    gate,
  );
  if (plan.wing.width) {
    for (let x = w - 2; x < plan.width - 3; x += 4)
      chevron(ctx, x, gate, -Math.PI / 2, gold);
    if (plan.wing.width >= 12) {
      stencil(ctx, "GATE 01", w + plan.wing.width / 2, gate - 2.37, 5.22, 0.92);
    }
  }
  lane(ctx, cyan, entry, plan.forecourt.depth, entry, landing + 5);
  for (let y = 2; y < landing + 5; y += 5)
    if (Math.abs(y - branch) > 1.5) chevron(ctx, entry, y, 0, "#d5fbff");
  for (let x = entry + 4; x < w - 11; x += 5)
    if (stairs.every((a) => Math.abs(a + 2 - x) > 1.5))
      chevron(ctx, x, branch, -Math.PI / 2, gold);
  for (const x of stairs) chevron(ctx, x + 2, branch, 0, "#fff5bd");
  for (const x of plan.lanes) {
    const centre = x + 2;
    if (centre === entry) continue;
    lane(ctx, cyan, centre, 6, centre, 18);
    chevron(ctx, centre, 8, 0, cyan);
    stencil(ctx, "0" + (plan.lanes.indexOf(x) + 1), centre, 16, 1.74, 1.18);
  }
  // Both through lanes meet a clear loop around the projection and benches.
  ring(ctx, plan.atrium.x, branch, 5);
  const dispatch = plan.rooms.find((room) => room.id === "dispatch")!;
  lane(ctx, gold, split - 2, 9, split - 2, dispatch.y - 1);
  if (dispatch.door.x < split - 2)
    path(
      ctx,
      gold,
      0.16,
      split - 2,
      dispatch.y - 1,
      dispatch.door.x,
      dispatch.y - 1,
    );
  for (let y = 16; y < dispatch.y - 2; y += 6)
    chevron(ctx, split - 2, y, 0, gold);
  for (const y of new Set(
    plan.pieces.filter((p) => p.part === "rack").map((p) => p.y),
  )) {
    path(ctx, gold, 0.17, 3.7, y - 0.58, split - 4, y - 0.58);
    path(ctx, gold, 0.17, 3.7, y + 2.58, split - 4, y + 2.58);
    for (let x = 4; x < split - 4; x += 4)
      warning(ctx, x + 0.25, y - 0.49, 3.5);
  }
}

function halo(
  ctx: Paint,
  x: number,
  y: number,
  width: number,
  depth: number,
  colour: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width, depth);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, colour);
  gradient.addColorStop(1, colour.slice(0, 7) + "00");
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function gallerySide(plan: StationLayout) {
  const west = plan.pieces.some(
    (p) =>
      p.layer === "gallery" &&
      p.part === "floor" &&
      p.y < plan.landing &&
      p.x === plan.freightWidth,
  );
  return west ? plan.freightWidth + 4 : plan.coreWidth - 4;
}

// The infeed occupies the west end of the belt bank. Its east stop feeds
// the dispatch aisle. Keep both stencils in front of the first roller.
export function freightZones(plan: StationLayout) {
  const end = plan.freightWidth - BAY;
  const width = Math.min(7.2, (end - 2.3) / 2);
  return [
    {
      text: "INBOUND",
      x: 2 + width / 2,
      y: 6.25,
      width,
      colour: floorLights.inbound,
      base: "#286561",
    },
    {
      text: "DISPATCH",
      x: end - width / 2,
      y: 6.25,
      width,
      colour: floorLights.dispatch,
      base: "#49475a",
    },
  ];
}

function signals(
  ctx: Paint,
  plan: StationLayout,
  layer: StationLayer,
  lighting: boolean,
) {
  if (layer === "roof") return;
  const { landing, coreWidth: width, atrium } = plan;
  if (layer === "gallery") {
    const side = gallerySide(plan);
    for (let y = 20; y < landing - 1; y += 4)
      for (const sign of [-1, 1])
        insetBar(
          ctx,
          lighting,
          floorLights.gallery,
          side + sign * 1.39,
          y,
          1.62,
          Math.PI / 2,
        );
    for (let x = plan.freightWidth + 3; x < width - 5; x += 4) {
      if (
        Math.abs(x - side) < 3 ||
        plan.stairs.some((s) => Math.abs(s + 2 - x) < 2.8)
      )
        continue;
      insetBar(ctx, lighting, floorLights.gallery, x, landing + 1.1, 2);
    }
    for (const shop of plan.boutiques) {
      if (!lighting && shop.kind === "outfitter") {
        const { x, y } = shop;
        apron(ctx, x + 0.67, y + 6.31, 6.66, 1.33);
        stencil(ctx, "G2", x + 4, y + 5.16, 2.26, 1.41);
        for (const u of [x + 2, x + 6]) grille(ctx, u - 0.46, y + 4.91, 0.92);
      }
      insetBar(
        ctx,
        lighting,
        shop.kind === "diner" ? floorLights.threshold : floorLights.passage,
        shop.x + 4,
        shop.y - 0.48,
        3.28,
      );
    }
    return;
  }
  for (const room of plan.rooms) {
    const { door } = room;
    const colour =
      room.id === "dispatch"
        ? floorLights.dispatch
        : room.id === "operations"
          ? floorLights.gallery
          : floorLights.passage;
    ctx.save();
    ctx.translate(door.x, door.y);
    ctx.rotate((door.turn * Math.PI) / 2);
    threshold(ctx, lighting, 2.85, colour);
    if (!lighting) {
      path(ctx, ink, 1.35, -1.48, 1.59, 1.48, 1.59);
      stencil(ctx, room.label, 0, 1.59, 2.67, 0.55);
    }
    insetBar(ctx, lighting, colour, 0, 2.52, 2.4);
    ctx.restore();
  }
  if (plan.wing.width) {
    const gate = plan.portals.find((p) => p.name === "GATE 01")!;
    for (let x = width + 1; x < plan.width - 2; x += 3)
      for (const offset of [-1.48, 1.48])
        insetBar(ctx, lighting, floorLights.dispatch, x, gate.y + offset, 1.7);
  }
  const zones = freightZones(plan);
  // Additional long conveyors have room for individual pallet reserves.
  if (!lighting) {
    const start = zones[0].x + zones[0].width / 2;
    const gap = zones[1].x - zones[1].width / 2 - start;
    const count = Math.floor(gap / 3.8);
    for (let i = 0; i < count; i++) {
      const w = gap / count,
        centre = start + w * (i + 0.5);
      perimeter(ctx, centre - w / 2 + 0.28, 4.56, w - 0.56, 3.4, gold);
      path(ctx, ink, 0.1, centre - 0.45, 6.26, centre + 0.45, 6.26);
      path(ctx, ink, 0.1, centre, 5.81, centre, 6.71);
    }
  }
  for (const zone of zones) {
    const { x, y, width: w, colour, text } = zone;
    if (!lighting) {
      ctx.fillStyle = zone.base;
      ctx.fillRect(x - w / 2, y - 2, w, 4);
      perimeter(ctx, x - w / 2 + 0.1, y - 1.9, w - 0.2, 3.8, colour);
      stencil(ctx, text, x, y - 0.57, w - 0.78, 0.91);
      for (const step of [-1, 0, 1])
        chevron(ctx, x + step * 1.2, y + 0.87, -Math.PI / 2, colour);
    }
    insetBar(ctx, lighting, colour, x, y - 1.78, w * 0.47);
  }
  for (const portal of plan.portals) {
    if (portal.name === "FREIGHT") continue;
    ctx.save();
    ctx.translate(portal.x, portal.y);
    ctx.rotate((portal.turn * Math.PI) / 2);
    threshold(
      ctx,
      lighting,
      3.76,
      portal.name === "ARRIVALS" ? floorLights.passage : floorLights.dispatch,
    );
    if (portal.turn === 0) {
      if (!lighting) {
        ctx.fillStyle = ink;
        ctx.fillRect(-1.64, -3.76, 3.28, 1.56);
        stencil(ctx, portal.name, 0, -3, 2.95, 0.72);
        chevron(ctx, 0, -5.3, 0, ink);
      }
      for (const u of [-1.45, 1.45])
        insetBar(
          ctx,
          lighting,
          floorLights.dispatch,
          u,
          -5.42,
          2.46,
          Math.PI / 2,
        );
    }
    ctx.restore();
  }
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * Math.PI) / 4;
    insetBar(
      ctx,
      lighting,
      floorLights.passage,
      atrium.x + Math.cos(angle) * 5.84,
      atrium.y + Math.sin(angle) * 5.84,
      1.36,
      angle + Math.PI / 2,
    );
  }
  for (const p of plan.pieces) {
    if (p.layer !== "ground") continue;
    if (p.part === "bench") {
      const d = p.turn === 2 ? -1 : 1;
      insetBar(
        ctx,
        lighting,
        floorLights.passage,
        p.x + d * 2,
        p.y - d * 0.19,
        3.48,
      );
    } else if (p.part === "console") {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.turn * Math.PI) / 2);
      insetBar(ctx, lighting, floorLights.gallery, 0, -0.79, 1.61);
      ctx.restore();
    } else if (p.part === "rack") {
      if (!lighting) perimeter(ctx, p.x + 0.08, p.y - 0.55, 3.84, 3.1, gold);
      insetBar(ctx, lighting, floorLights.dispatch, p.x + 2, p.y + 2.46, 1.54);
    } else if (p.part === "check") {
      for (const sign of [-1, 1])
        insetBar(
          ctx,
          lighting,
          floorLights.passage,
          p.x + 2 + sign * 0.82,
          p.y + 2,
          3.44,
          Math.PI / 2,
        );
    } else if (p.part === "belt") {
      insetBar(
        ctx,
        lighting,
        p.x === 0 ? floorLights.inbound : floorLights.dispatch,
        p.x + 2,
        p.y + 2.25,
        1.56,
      );
    } else if (p.part === "stair") {
      for (const side of [0.35, 3.65])
        insetBar(
          ctx,
          lighting,
          floorLights.threshold,
          p.x + side,
          p.y - 1.06,
          0.78,
          Math.PI / 2,
        );
    }
  }
}

function fixture(
  ctx: Paint,
  { x, y, turn, part }: StationPlacement,
  lighting: boolean,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((turn * Math.PI) / 2);
  if (lighting) {
    const cool = "#78bfed40",
      warm = "#ffbb6539";
    switch (part) {
      case "rack":
        // Amber work strips and a short pool on the picking face.
        halo(ctx, 2, -0.32, 2.3, 1.82, "#ffa12d59");
        for (const u of [0.35, 3.65]) halo(ctx, u, -0.47, 0.18, 1, "#ffbc6a87");
        break;
      case "stair":
        halo(ctx, 2, -0.15, 2.8, 2.7, "#a2dbff50");
        for (const u of [0.22, 3.78])
          halo(ctx, u, -0.2, 0.44, 1.85, "#67cdff7c");
        break;
      case "console":
        halo(ctx, 0, -0.4, 1.42, 1.86, "#348cff72");
        break;
      case "dais":
        halo(ctx, 0, 0, 4.36, 4.36, "#379dff9c");
        break;
      case "window":
      case "rail":
      case "wall":
        halo(ctx, 2, -0.38, 2.6, 2.85, part === "wall" ? warm : cool);
        if (part !== "rail")
          halo(
            ctx,
            2,
            -0.39,
            1.69,
            0.44,
            part === "wall" ? "#ffd4868c" : "#71cfff73",
          );
        break;
      case "diner":
        halo(ctx, 2, 0, 4, 3, "#ff8c3775");
        break;
      case "lantern":
        halo(ctx, 2, 0.2, 3, 1.8, "#ffaf4e68");
        break;
      case "case":
      case "locker":
      case "cubby":
        // Narrow reflected bars sit inside a wider pool under each shelf.
        halo(ctx, 1, -0.47, 1.26, 1.22, "#9cc4ec34");
        halo(ctx, 1, -0.38, 0.93, 0.19, "#a5d4ff50");
        for (const u of [0.18, 1.82])
          halo(ctx, u, -0.33, 0.14, 0.56, "#ffb96050");
        break;
      case "island":
        halo(ctx, 1, -0.22, 1.42, 0.56, "#ffa65a38");
        halo(ctx, 1, -0.15, 1.12, 0.13, "#ffb76556");
        break;
      case "orbit":
        ctx.beginPath();
        ctx.arc(0, 0, 3.46, (Math.PI * 14) / 180, (Math.PI * 76) / 180);
        ctx.strokeStyle = "#fea34a3b";
        ctx.lineWidth = 0.29;
        ctx.stroke();
        break;
      case "door":
      case "store":
      case "shop":
        halo(ctx, 2, -0.16, 2.72, 3.25, warm);
        for (const u of [0.28, 3.72])
          halo(ctx, u, -0.24, 0.26, 1.82, "#ffb44680");
        halo(ctx, 2, -0.38, 1.96, 0.56, "#ffe7ab78");
        break;
      case "check":
        for (const u of [0.68, 3.32]) halo(ctx, u, 1.6, 1.2, 3.8, cool);
        break;
    }
    ctx.restore();
    return;
  }
  switch (part) {
    case "orbit":
      // Follow the 14°–76° sweeps of the four bench quadrants so that
      // access gaps remain bright, even during a complete power cut.
      for (const [width, colour] of [
        [2.08, "#0509144d"],
        [1.66, "#02081892"],
        [1.34, "#030714eb"],
      ] as const) {
        ctx.beginPath();
        ctx.arc(0, 0, 2.77, (Math.PI * 14) / 180, (Math.PI * 76) / 180);
        ctx.strokeStyle = colour;
        ctx.lineWidth = width;
        ctx.stroke();
      }
      break;
    case "dais":
      halo(ctx, 0, 0, 2.18, 2.18, "#000510ff");
      break;
    case "plant":
    case "console":
    case "planter":
      halo(ctx, 0, 0, part === "plant" ? 0.88 : 1.35, 0.85, "#050d22ef");
      break;
    case "arc":
      for (const [radius, width, colour] of [
        [8, 2, "#12367748"],
        [8, 0.95, "#1e3054a4"],
        [7.38, 0.11, cyan],
      ] as const) {
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI / 2);
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.stroke();
      }
      break;
    case "rail":
    case "wall":
    case "window":
      path(ctx, "#12234359", 1.24, 0, 0, 4, 0);
      path(ctx, "#09173595", 0.64, 0, 0, 4, 0);
      if (part === "window") path(ctx, cyan, 0.11, 0.29, -0.38, 3.71, -0.38);
      break;
    case "diner":
      path(ctx, ink, 0.24, 0, -0.23, 4, -0.23);
      break;
    case "case":
    case "locker":
    case "cubby":
      halo(ctx, 1, 0.1, 1.82, 0.97, "#0c101ffe");
      path(ctx, ink, 0.22, 0, -0.02, 2, -0.02);
      for (const u of [0.15, 1.85])
        halo(ctx, u, -0.08, 0.32, 0.27, "#03091cde");
      break;
    case "island":
      halo(ctx, 1, 0.45, 2, 1.42, "#060b19fa");
      path(ctx, "#090d1ac4", 1.18, -0.04, 0.46, 2.04, 0.46);
      apron(ctx, -0.39, -0.49, 2.78, 1.88);
      for (const u of [0.16, 1.84])
        for (const v of [0.07, 0.83]) halo(ctx, u, v, 0.41, 0.39, "#06091adc");
      break;
    case "door":
    case "store":
    case "shop":
      path(ctx, ink, 0.37, 0, -0.46, 4, -0.46);
      path(ctx, gold, 0.14, 0.28, -0.46, 3.72, -0.46);
      halo(ctx, 2, 0.24, 2.95, 0.8, "#152045cf");
      break;
    case "check":
      for (const u of [0.68, 3.32]) {
        path(ctx, "#132447bd", 0.92, u, 0.12, u, 3.88);
      }
      break;
    case "belt":
    case "stair":
      if (part === "belt") path(ctx, "#0c1325ae", 2.22, 0, 1, 4, 1);
      warning(ctx, 0, -0.58, 4);
      if (part === "belt") warning(ctx, 0, 2.1, 4);
      else
        for (const u of [0.39, 3.61]) path(ctx, "#16274491", 1.36, u, 0, u, 8);
      break;
    case "bench":
    case "rack":
      path(
        ctx,
        "#080f1ea8",
        part === "rack" ? 2.2 : 1.14,
        0,
        part === "rack" ? 1 : 0.48,
        4,
        part === "rack" ? 1 : 0.48,
      );
      halo(
        ctx,
        2,
        part === "rack" ? 1 : 0.44,
        3.5,
        part === "rack" ? 2.28 : 1.46,
        "#122038ed",
      );
      break;
  }
  ctx.restore();
}

function deckMap(scene: Scene, plan: StationLayout, lighting: boolean) {
  const pixels = lighting ? size / 2 : size;
  const texture = new DynamicTexture(
    lighting ? "station-deck-lights" : "station-deck",
    pixels,
    scene,
    true,
  );
  texture.coordinatesIndex = 1;
  const ctx = texture.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = lighting ? "#000000" : ink;
  ctx.fillRect(0, 0, pixels, pixels);
  for (const layer of ["ground", "gallery", "roof"] as const) {
    const [u, v] = deckUV(plan, 0, 0, layer);
    const [um, vm] = deckUV(plan, 1, 1, layer);
    ctx.save();
    ctx.translate(pixels * u, pixels * (1 - v));
    ctx.scale(pixels * (um - u), -pixels * (vm - v));
    ctx.beginPath();
    ctx.rect(0, 0, plan.width, plan.depth);
    ctx.clip();
    if (!lighting) {
      plates(ctx, plan, layer);
      routes(ctx, plan, layer);
    }
    if (layer !== "roof")
      for (const p of plan.pieces)
        if (p.layer === layer && p.part !== "floor") fixture(ctx, p, lighting);
    signals(ctx, plan, layer, lighting);
    ctx.restore();
  }
  texture.update(true);
  return texture;
}

export function stationDeck(scene: Scene, plan: StationLayout): DynamicTexture {
  return deckMap(scene, plan, false);
}
export function stationDeckLights(
  scene: Scene,
  plan: StationLayout,
): DynamicTexture {
  return deckMap(scene, plan, true);
}

/** Allocate extra texels to the two storefronts and landing. All changes
 * of scale lie on complete bay edges, so the affine interpolation on a
 * single floor mesh matches the painter even on the curved end cap. */
export function galleryProjection(plan: StationLayout) {
  const west = plan.freightWidth;
  const start = Math.min(...plan.boutiques.map((shop) => shop.x));
  const end = Math.max(...plan.boutiques.map((shop) => shop.x)) + 2 * BAY;
  const shopPixels =
    Math.ceil((3 * (size - 2 * border)) / plan.width) * (end - start);
  const remaining = size - 2 * border - shopPixels;
  const left =
    border +
    2 *
      Math.round(
        (0.5 * remaining * (start - west)) / (plan.width - west - end + start),
      );
  const columns = [west, start, end, plan.width];
  const rows = [4 * BAY, plan.landing, plan.depth];
  const u = [border, left, left + shopPixels, size - border];
  // Keep 56 texels per metre in depth across the 12 m shop and landing
  // strip. Align split texels on even pixels for the half-size light map.
  const top = size / 2 - border;
  const v = [border, top - 56 * (plan.depth - plan.landing), top];
  function project(value: number, metres: number[], pixels: number[]) {
    let i = 0;
    while (i < metres.length - 2 && value > metres[i + 1]) i++;
    return (
      pixels[i] +
      ((pixels[i + 1] - pixels[i]) * (value - metres[i])) /
        (metres[i + 1] - metres[i])
    );
  }
  const uv = (x: number, y: number): [number, number] => [
    project(x, columns, u) / size,
    project(y, rows, v) / (size / 2),
  ];
  return { columns, rows, uv };
}

export function galleryDeck(scene: Scene, plan: StationLayout) {
  const { columns, rows, uv } = galleryProjection(plan);
  const side = gallerySide(plan);
  const fixtures = plan.pieces.filter(
    (p) => p.layer === "gallery" && p.part !== "floor",
  );
  function draw(lighting: boolean) {
    const width = lighting ? size / 2 : size,
      height = width / 2;
    const texture = new DynamicTexture(
      lighting ? "gallery-inlays" : "gallery-deck",
      { width, height },
      scene,
      true,
    );
    texture.coordinatesIndex = 1;
    texture.anisotropicFilteringLevel = 8;
    const ctx = texture.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = lighting ? "#000000" : ink;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < columns.length - 1; i++)
      for (let j = 0; j < rows.length - 1; j++) {
        const x = columns[i],
          y = rows[j],
          east = columns[i + 1],
          north = rows[j + 1];
        // The lower strip is only the narrow return along one side.
        if (!j && (east <= side - BAY || x >= side + BAY)) continue;
        const [u, v] = uv(x, y),
          [um, vm] = uv(east, north);
        const sx = (width * (um - u)) / (east - x),
          sy = (height * (v - vm)) / (north - y);
        ctx.save();
        ctx.translate(width * u, height * (1 - v));
        ctx.scale(sx, sy);
        ctx.translate(-x, -y);
        ctx.beginPath();
        ctx.rect(x, y, east - x, north - y);
        ctx.clip();
        if (!lighting) {
          plates(ctx, plan, "gallery", x, y, east, north);
          routes(ctx, plan, "gallery");
        }
        for (const p of fixtures) fixture(ctx, p, lighting);
        signals(ctx, plan, "gallery", lighting);
        ctx.restore();
      }
    texture.update(true);
    return texture;
  }
  return { deck: draw(false), inlays: draw(true), uv };
}
