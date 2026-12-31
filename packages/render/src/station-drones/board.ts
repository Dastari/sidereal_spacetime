/**
 * The damage board on the arena's wall: the same numbers as the console's page,
 * large enough to read from the floor. Painted again only when they change.
 */
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";

export interface ArenaBoardState {
  standing: number;
  wave: number;
  scores: readonly {
    name: string;
    own: boolean;
    damage: number;
    shots: number;
    hits: number;
    kills: number;
    farthestM: number;
    bestDps: number;
  }[];
}
export const BOARD_W = 4,
  BOARD_H = 1.8;
const PX = 256,
  ROWS = 5;
const COLUMNS = [
  { title: "PLAYER", x: 0.03, end: false },
  { title: "DAMAGE/S", x: 0.5, end: true },
  { title: "DAMAGE", x: 0.65, end: true },
  { title: "HITS", x: 0.77, end: true },
  { title: "RANGE", x: 0.88, end: true },
  { title: "DRONES", x: 0.98, end: true },
];

/** The words on the board, best player first. */
export function boardLines(board: ArenaBoardState) {
  return [...board.scores]
    .sort((a, b) => b.bestDps - a.bestDps || b.damage - a.damage)
    .slice(0, ROWS)
    .map((s) => ({
      own: s.own,
      cells: [
        s.name.length > 16 ? `${s.name.slice(0, 15)}…` : s.name,
        String(Math.round(s.bestDps)),
        Math.round(s.damage).toLocaleString("en"),
        `${s.shots ? Math.round((100 * s.hits) / s.shots) : 0}%`,
        `${Math.round(s.farthestM)} m`,
        String(s.kills),
      ],
    }));
}

export function createArenaBoard(
  scene: Scene,
  parent: TransformNode,
  /** Station frame: the middle of the board, and the way it faces. */
  at: {
    x: number;
    y: number;
    z: number;
    facing: number;
    /** Leans back by this much, towards the camera over the player. */
    lean?: number;
  },
) {
  const mesh = setMeshRole(
    CreatePlane("arena-board", { width: BOARD_W, height: BOARD_H }, scene),
    "equipment",
  );
  mesh.parent = parent;
  mesh.position.set(at.x, at.z, -at.y);
  // Unturned it reads from the south; `facing` is clockwise from north.
  mesh.rotation.y = Math.PI - at.facing;
  mesh.rotation.x = -(at.lean ?? 0);
  mesh.isPickable = false;
  const texture = new DynamicTexture(
    "arena-board",
    { width: BOARD_W * PX, height: BOARD_H * PX },
    scene,
    true,
  );
  const material = new StandardMaterial("arena-board", scene);
  material.disableLighting = true;
  material.emissiveTexture = texture;
  // The picture is added to this colour, so anything but black washes it out.
  material.emissiveColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  mesh.material = material;
  let drawn = "";
  const update = (board: ArenaBoardState | undefined, broken = false) => {
    if (broken) {
      if (drawn === "broken") return false;
      drawn = "broken";
      const g = texture.getContext() as CanvasRenderingContext2D,
        { width: w, height: h } = texture.getSize();
      g.fillStyle = "#080b12";
      g.fillRect(0, 0, w, h);
      texture.update();
      return true;
    }
    const lines = board ? boardLines(board) : [],
      note = board?.standing
        ? `${board.standing} STANDING${board.wave > 1 ? ` · WAVE ${board.wave}` : ""}`
        : "ARENA CLEAR",
      key = JSON.stringify([lines, note]);
    if (key === drawn) return false;
    drawn = key;
    const g = texture.getContext() as CanvasRenderingContext2D,
      { width: w, height: h } = texture.getSize();
    const text = (
      words: string,
      x: number,
      y: number,
      size: number,
      colour: string,
      end = false,
    ) => {
      g.font = `700 ${size}px Rajdhani, "Arial Narrow", sans-serif`;
      g.fillStyle = colour;
      g.textAlign = end ? "right" : "left";
      g.fillText(words, x * w, y);
    };
    g.fillStyle = "#0b1120";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#ff8a1e";
    g.fillRect(0, 0, w, 8);
    text("DAMAGE BOARD", 0.03, 62, 50, "#f2f5fb");
    text(note, 0.98, 60, 38, board?.standing ? "#ffd23c" : "#7f8ca6", true);
    for (const c of COLUMNS) text(c.title, c.x, 118, 28, "#7f8ca6", c.end);
    lines.forEach((line, i) => {
      const y = 178 + i * 62;
      if (line.own) {
        g.fillStyle = "#1c2a47";
        g.fillRect(0.015 * w, y - 45, 0.97 * w, 58);
      }
      line.cells.forEach((cell, c) =>
        text(
          cell,
          COLUMNS[c]!.x,
          y,
          46,
          line.own ? "#ffffff" : "#c4cde0",
          COLUMNS[c]!.end,
        ),
      );
    });
    if (!lines.length) text("NO NUMBERS YET", 0.03, 190, 46, "#7f8ca6");
    texture.update();
    return true;
  };
  // A texture without a picture is never ready, and the first frame of the game
  // waits for every texture, also those in other rooms.
  update(undefined);
  return {
    mesh,
    update,
    dispose() {
      mesh.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
