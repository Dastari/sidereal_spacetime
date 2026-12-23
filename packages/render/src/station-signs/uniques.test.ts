import { expect, it } from "vitest";
import {
  UNIQUE_FACTIONS,
  type UniqueFaction,
} from "@sidereal/content/faction-uniques";
import type { SignAtlas } from "./atlas";
import { SignQuads } from "./quads";
import { uniquesSign } from "./uniques";

function drawn(faction?: UniqueFaction) {
  const marks: string[] = [];
  let words = "";
  const uv = [0, 0, 1, 1] as [number, number, number, number];
  const atlas: SignAtlas = {
    icon: () => uv,
    mark: (name) => (marks.push(name), uv),
    glyph: (_, char) => (
      (words += char),
      { uv, x: 0, y: 0, w: 0.5, h: 1, advance: 0.5 }
    ),
    cap: () => 0.7,
  };
  const piece = { at: [0, 0], rotationDeg: 0 } as unknown as Parameters<
    typeof uniquesSign
  >[1]["piece"];
  const quads = new SignQuads(atlas);
  for (const view of [0, 1, 2, 3] as const)
    uniquesSign(quads, { piece, faction }, 0, view);
  return { marks, words, quads };
}

it("heads each faction's rack with its name and emblem", () => {
  const { marks, words } = drawn("aurelian");
  expect(words).toContain("AURELIAN");
  expect(marks).toContain("faction-sun");
});

it("never shows the name or the emblem of a faction players only hear rumours of", () => {
  const { marks, words } = drawn("covert");
  expect(words).toContain("UNKNOWN");
  expect(marks.filter((m) => m.startsWith("faction-"))).toEqual([]);
  for (const word of UNIQUE_FACTIONS.covert.name.toUpperCase().split(" "))
    expect(words).not.toContain(word);
});

it("stands in front of the rack's hood, so that every line can be read", () => {
  const { positions, normals } = drawn("aurelian").quads;
  const face = positions.flatMap((_, i) =>
    i % 3 === 2 && normals[i]! > 0.9 ? [positions[i]!] : [],
  );
  expect(face.length).toBeGreaterThan(40);
  // rack.gun in station_furnish/displays.py: the hood ends 0.16 m out.
  expect(Math.min(...face)).toBeGreaterThan(0.165);
});
