import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Constants } from "@babylonjs/core/Engines/constants";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type {
  ShipPrefabDocumentV1,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import type { LocalTemplate } from "./ship-view";
import { drawEmblemMask } from "./decal-art";
import { setMeshRole } from "../mesh-roles";
import { printVertices, type Transfer } from "./orbital-print";

const W = 256,
  H = 128;
function draw(
  ctx: CanvasRenderingContext2D,
  p: Transfer,
  doc: ShipPrefabDocumentV1,
  theme: ShipThemeId,
  kit: LocalTemplate,
) {
  const t = SHIP_THEMES[theme];
  const swatch = (k: "primary" | "secondary" | "accent" | "emit_a") =>
    Color3.FromArray(kit.colours[theme]?.[k] ?? t.slots[k].colour);
  const backing = swatch(p.light ? "primary" : "secondary");
  const ink = Color3.FromArray(
    backing.toLuminance() > 0.18 ? t.inkOnLight : t.inkOnDark,
  )
    .toGammaSpace()
    .toHexString();
  const accent = swatch("accent").toGammaSpace().toHexString();
  const light = swatch("emit_a").toGammaSpace().toHexString();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lettering = (y: number, h: number, w: number, colour: string) => {
    ctx.font = "900 " + h + "px Arial, sans-serif";
    ctx.fillStyle = colour;
    ctx.fillText(p.text.toUpperCase(), 128, y, w);
  };
  if (p.art === "orbit") {
    // A second copy of the mounted crew slogan would sit right beside it.
    // Compensate for the portrait panel's proportions inside the wide atlas tile.
    ctx.fillStyle = "#14152c";
    ctx.fillRect(0, 0, W, H);
    const dusk = ctx.createLinearGradient(0, 0, 0, H);
    dusk.addColorStop(0, "#131438");
    dusk.addColorStop(0.72, "#4825a1");
    dusk.addColorStop(1, accent);
    ctx.fillStyle = dusk;
    ctx.fillRect(9, 5, 238, 118);
    ctx.fillStyle = "#ffffff";
    for (const [x, y] of [
      [39, 21],
      [189, 27],
      [52, 78],
      [166, 95],
      [207, 75],
      [95, 32],
    ]) {
      ctx.fillRect(x - 6, y, 12, 1);
      ctx.fillRect(x - 1, y - 2, 3, 5);
    }
    ctx.translate(128, 60);
    ctx.scale(2.46, 1);
    ctx.rotate(-0.48);
    const planet = ctx.createLinearGradient(-16, -20, 11, 22);
    planet.addColorStop(0, "#fffaff");
    planet.addColorStop(0.42, light);
    planet.addColorStop(1, "#46136b");
    ctx.fillStyle = planet;
    ctx.beginPath();
    ctx.arc(0, 0, 23, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "#ffd5ff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 41, 7, 0, -0.78, Math.PI + 0.78);
    ctx.stroke();
  } else if (p.art === "poster") {
    ctx.fillStyle = "#20223c";
    ctx.fillRect(0, 0, W, H);
    if (p.type === "medbay") {
      ctx.fillStyle = "#e3edf9";
      ctx.fillRect(12, 6, 232, 116);
      ctx.fillStyle = "#ff1246";
      ctx.fillRect(102, 26, 52, 76);
      ctx.fillRect(42, 53, 172, 22);
    } else {
      const wash = ctx.createLinearGradient(0, 0, W, H);
      wash.addColorStop(0, "#20115c");
      wash.addColorStop(0.6, "#650aa5");
      wash.addColorStop(1, "#ea2698");
      ctx.fillStyle = wash;
      ctx.fillRect(10, 5, 236, 118);
      ctx.fillStyle = "#ffeaff";
      ctx.font = "900 32px sans-serif";
      ctx.fillText("GOOD", 128, 29, 174);
      ctx.fillText("CREW", 128, 56, 174);
      ctx.fillStyle = "#ffc6ff";
      ctx.font = "800 14px sans-serif";
      ctx.fillText("BRIGHTER TOMORROW", 128, 79, 192);
      ctx.translate(128, 103);
      ctx.scale(2.5, 1);
      ctx.rotate(-0.38);
      ctx.fillStyle = "#ffa7ff";
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 29, 6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (p.art === "room") {
    const stripe =
      (
        {
          medbay: "#ff3457",
          engineering: "#ffa62d",
          airlock: "#ffb52f",
          hydro: "#75fca3",
          lounge: "#fd57ca",
          galley: "#ff814d",
        } as Record<string, string>
      )[p.type!] ?? light;
    ctx.fillStyle = "#111630";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#333953";
    ctx.fillRect(0, 0, W, 8);
    ctx.fillStyle = "#050819";
    ctx.fillRect(5, 10, 246, 110);
    ctx.fillStyle = stripe;
    for (const x of [5, 246]) {
      ctx.fillRect(x, 17, 5, 88);
      ctx.fillRect(x, 109, 5, 8);
    }
    lettering(69, 89, 211, "#f4fbff");
  } else if (p.art === "badge") {
    if (doc.markings.emblem !== "none") {
      ctx.save();
      ctx.translate(53, 2);
      ctx.scale(1.55, 1);
      drawEmblemMask(ctx, 96, 96, doc.markings.emblem);
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = ink;
      ctx.fillRect(0, 0, 96, 96);
      ctx.restore();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(59, 75);
      ctx.lineTo(199, 26);
      ctx.stroke();
    }
    lettering(107, 37, 237, ink);
  } else {
    ctx.fillStyle = accent;
    ctx.fillRect(12, 106, 83, 10);
    ctx.fillStyle = ink;
    ctx.fillRect(101, 106, 141, 10);
    lettering(55, 89, 240, ink);
  }
}

// One mipmapped decal batch per active bank. No billboard, picking target,
// per-frame canvas work or per-room material. The print moves with its wall.
export function attachPrints(
  parent: TransformNode,
  prints: Transfer[],
  origin: readonly [number, number],
  doc: ShipPrefabDocumentV1,
  kit: LocalTemplate,
) {
  if (!prints.length) return;
  const scene = parent.getScene();
  const tiles: Transfer[] = [];
  const keys = new Map<string, number>();
  const cells = prints.map((p) => {
    const key = JSON.stringify([p.art, p.text, p.type, p.light]);
    const cell = keys.get(key);
    if (cell !== undefined) return cell;
    keys.set(key, tiles.length);
    return tiles.push(p) - 1;
  });
  const count = Math.min(4, tiles.length);
  const width = count * W,
    height = Math.ceil(tiles.length / count) * H;
  const tex = new DynamicTexture(
    "Orbital/print",
    { width, height },
    scene,
    true,
  );
  tex.hasAlpha = true;
  tex.anisotropicFilteringLevel = 4;
  const material = new StandardMaterial("Orbital/print", scene);
  material.disableLighting = true;
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.diffuseTexture = tex;
  material.useAlphaFromDiffuseTexture = true;
  material.emissiveTexture = tex;
  const mesh = new Mesh("Orbital/print", scene);
  mesh.isPickable = false;
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  setMeshRole(mesh, "hull");
  mesh.material = material;
  mesh.parent = parent;
  mesh.onDisposeObservable.addOnce(() => {
    material.dispose();
    tex.dispose();
  });
  const xy = (i: number) => [(i % count) * W, Math.floor(i / count) * H];
  const vd = new VertexData();
  vd.positions = prints.flatMap((p) => printVertices(p, origin));
  vd.normals = prints.flatMap((p) => Array(4).fill([-p.ny, 0, -p.nx]).flat());
  vd.indices = prints.flatMap((_, i) =>
    [0, 1, 2, 0, 2, 3].map((k) => 4 * i + k),
  );
  vd.uvs = prints.flatMap((_, i) => {
    const [x, y] = xy(cells[i]),
      l = (x + 2) / width,
      r = (x + W - 2) / width,
      b = 1 - (y + H - 2) / height,
      t = 1 - (y + 2) / height;
    return [l, b, r, b, r, t, l, t];
  });
  vd.applyToMesh(mesh);
  let active: ShipThemeId | undefined;
  return {
    triangles: 2 * prints.length,
    paint(theme: ShipThemeId) {
      if (theme === active) return;
      const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
      ctx.clearRect(0, 0, width, height);
      tiles.forEach((p, i) => {
        const [x, y] = xy(i);
        ctx.save();
        ctx.translate(x, y);
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.clip();
        draw(ctx, p, doc, theme, kit);
        ctx.restore();
      });
      tex.update(true);
      active = theme;
    },
  };
}
