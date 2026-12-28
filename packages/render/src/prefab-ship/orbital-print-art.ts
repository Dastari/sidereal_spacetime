import { useNativeShaders } from "../native-shaders";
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
import {
  instrumentCoordinates,
  InstrumentMotion,
} from "./orbital-instrument-motion";
import { drawInstrument } from "./orbital-instrument-art";
import { printAtlas, printVertices, type Transfer } from "./orbital-print";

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
      const plate = ctx.createLinearGradient(0, 0, 32, 128);
      plate.addColorStop(0, "#fffaff");
      plate.addColorStop(0.64, "#b8b9ce");
      plate.addColorStop(1, "#8b91a6");
      ctx.fillStyle = plate;
      ctx.fillRect(6, 3, 244, 120);
      ctx.fillStyle = "#daddef";
      ctx.fillRect(17, 9, 222, 106);
      for (const x of [27, 220])
        for (const y of [14, 105]) {
          ctx.fillStyle = "#60627c";
          ctx.fillRect(x, y, 10, 4);
          ctx.fillStyle = "#fbffff";
          ctx.fillRect(x, y + 4, 10, 1);
        }
      for (const [dy, ink] of [
        [4, "#8e2044"],
        [0, "#ff1548"],
      ] as const) {
        ctx.fillStyle = ink;
        ctx.fillRect(102, 24 + dy, 52, 76);
        ctx.fillRect(42, 51 + dy, 172, 22);
      }
      ctx.fillStyle = "#ff8396";
      ctx.fillRect(103, 24, 50, 2);
      ctx.fillRect(44, 51, 58, 2);
      ctx.fillRect(154, 51, 58, 2);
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
  } else if (p.art === "registry") {
    ctx.fillStyle = accent;
    ctx.fillRect(12, 106, 83, 10);
    ctx.fillStyle = ink;
    ctx.fillRect(101, 106, 141, 10);
    lettering(55, 89, 240, ink);
  } else drawInstrument(ctx, p.art, p.width > p.height * 1.3);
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
  const { slots, cells, width, height } = printAtlas(prints);
  const tex = new DynamicTexture(
    "Orbital/print",
    { width, height },
    scene,
    true,
  );
  tex.hasAlpha = true;
  tex.anisotropicFilteringLevel = 4;
  const faces = instrumentCoordinates(prints);
  const material = new StandardMaterial(
    "Orbital/print",
    scene,
    !!faces && !useNativeShaders(scene),
  );
  const motion = faces && new InstrumentMotion(material);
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
  const vd = new VertexData();
  vd.positions = prints.flatMap((p) => printVertices(p, origin));
  vd.normals = prints.flatMap((p) => {
    const slope = p.slope ?? 0,
      d = Math.hypot(1, slope);
    return Array(4)
      .fill([-p.ny / d, slope / d, -p.nx / d])
      .flat();
  });
  vd.indices = prints.flatMap((_, i) =>
    [0, 1, 2, 0, 2, 3].map((k) => 4 * i + k),
  );
  vd.uvs = prints.flatMap((_, i) => {
    const { x, y, w, h } = cells[i],
      l = (x + 2) / width,
      r = (x + w - 2) / width,
      b = 1 - (y + h - 2) / height,
      t = 1 - (y + 2) / height;
    return [l, b, r, b, r, t, l, t];
  });
  vd.applyToMesh(mesh);
  if (faces) mesh.setVerticesData("instrumentFace", faces, false, 4);
  let active: ShipThemeId | undefined;
  return {
    triangles: 2 * prints.length,
    motion,
    paint(theme: ShipThemeId) {
      if (theme === active) return;
      const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
      ctx.clearRect(0, 0, width, height);
      slots.forEach(({ tile: p, x, y, w, h }) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(w / W, h / H);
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
