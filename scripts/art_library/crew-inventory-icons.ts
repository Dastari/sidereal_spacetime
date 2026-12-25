/** Offline renderer only. Capture the actual fitted meshes without the wearer. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { crewStudyPartFile } from "@sidereal/content/crew-study";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createStudyCrewOutfit } from "../../packages/render/src/crew/crew-study-outfit";
import { paintChannels } from "../../packages/canvas-ui/src/gear-paint";
import { gearIconPlan, gearIconSource } from "./crew-inventory-icon-source";

/** Two pieces with nothing between them. */
const isPair = (slot: string, part: string) =>
  slot === "gloves" || slot === "shoulders" || part === "acc.earring_gold";

// Grip and shoulder pairs span the whole skeleton in their bind pose.
// Remove only a transparent centre gap so both parts read in one small slot.
function framePair(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  x: number,
  y: number,
  size: number,
) {
  const alpha = ctx.getImageData(x, y, size, size).data;
  const visible = (col: number) => {
    for (let row = 0; row < size; row++)
      if (alpha[(row * size + col) * 4 + 3] > 4) return true;
    return false;
  };
  let l = size / 2,
    r = l;
  while (l > 0 && !visible(l - 1)) l--;
  while (r < size && !visible(r)) r++;
  const gap = r - l - 6;
  if (gap <= 0) return;
  const width = size - gap;
  const u = tile.width / size;
  ctx.clearRect(x, y, size, size);
  for (const [source, target, w] of [
    [0, 0, l],
    [r, l + 6, size - r],
  ]) {
    ctx.drawImage(
      tile,
      source * u,
      (gap * u) / 2,
      w * u,
      width * u,
      x + (target * size) / width,
      y,
      (w * size) / width,
      size,
    );
  }
}

/** A light edge outside the silhouette, only where the piece itself is dark, so that its shape
 * still reads on a dark cell at 40 px. It belongs to the picture, never to the model. */
function lightDarkEdge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
) {
  const image = ctx.getImageData(x, y, size, size);
  const { data } = image;
  const reach = 2;
  const dark = new Float32Array(size * size);
  const edge = new Float32Array(size * size);
  for (let i = 0; i < dark.length; i++) {
    const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (a > 127) dark[i] = Math.min(1, Math.max(0, (95 - light) / 45));
  }
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const from = dark[row * size + col];
      if (!from) continue;
      for (let dy = -reach; dy <= reach; dy++)
        for (let dx = -reach; dx <= reach; dx++) {
          const [tx, ty] = [col + dx, row + dy];
          if (tx < 0 || ty < 0 || tx >= size || ty >= size) continue;
          const near = Math.min(1, reach + 0.5 - Math.hypot(dx, dy));
          const at = ty * size + tx;
          if (near > 0) edge[at] = Math.max(edge[at], from * near * 0.9);
        }
    }
  const colour = [150, 172, 200];
  for (let i = 0; i < edge.length; i++) {
    const a = data[i * 4 + 3] / 255;
    const under = edge[i] * (1 - a);
    const total = a + under;
    if (!(under > 0)) continue;
    for (let c = 0; c < 3; c++)
      data[i * 4 + c] = (data[i * 4 + c] * a + colour[c] * under) / total;
    data[i * 4 + 3] = total * 255;
  }
  ctx.putImageData(image, x, y);
}

export async function bake(revision?: string) {
  const { cells, rows } = gearIconPlan(revision);
  const source = await gearIconSource(
    async (url) => (await fetch(url)).arrayBuffer(),
    revision,
  );
  const size = 96,
    columns = Math.ceil(Math.sqrt(rows.length));
  const atlas = document.createElement("canvas");
  atlas.width = columns * size;
  atlas.height = Math.ceil(rows.length / columns) * size;
  const ctx = atlas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const mask = document.createElement("canvas");
  mask.width = atlas.width;
  mask.height = atlas.height;
  const masks = mask.getContext("2d")!;
  const probe = document.createElement("canvas");
  probe.width = probe.height = size;
  const sample = probe.getContext("2d", { willReadFrequently: true })!;
  sample.imageSmoothingQuality = "high";
  const tile = document.createElement("canvas");
  tile.width = tile.height = size * 3;
  const engine = new Engine(tile, true, {
    preserveDrawingBuffer: true,
    alpha: true,
  });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  const camera = new ArcRotateCamera(
    "icon",
    -1.05,
    1.21,
    5,
    Vector3.Zero(),
    scene,
  );
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.01;
  const key = new DirectionalLight("key", new Vector3(-0.3, -0.7, 0.75), scene);
  key.diffuse = new Color3(0.92, 0.95, 1);
  key.intensity = 2.8;
  const fill = new HemisphericLight("fill", Vector3.Up(), scene);
  fill.diffuse = new Color3(0.68, 0.8, 1);
  fill.groundColor = new Color3(0.12, 0.18, 0.32);
  fill.intensity = 0.64;
  const rim = new DirectionalLight("rim", new Vector3(0.4, -0.45, -0.7), scene);
  rim.diffuse = new Color3(0.58, 0.72, 1);
  rim.intensity = 1.65;
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("root", scene),
    undefined,
    { faceAtlas: false },
  );
  scene.animationsEnabled = false;
  const outfit = createStudyCrewOutfit(scene, crew, { face: false });
  for (const [index, { id, slot, part }] of rows.entries()) {
    const look = {
      bodyType: "male" as const,
      hairStyle: "none",
      equippedComponents: { [slot]: id },
    };
    outfit.apply(look);
    while (outfit.pending)
      await new Promise((resolve) => setTimeout(resolve, 1));
    if (outfit.armour[slot] !== part) throw Error("Missing garment " + id);
    // Meshes carry the name of their model, which a faction's issue shares with a released piece,
    // or the name of the part when only the file was renamed.
    const visible = Object.values(outfit.armour).flatMap((name) => [
      name,
      /([^/]+)@/.exec(crewStudyPartFile(name, false)!.file)?.[1] ?? name,
    ]);
    const meshes = crew.root.getChildMeshes().filter((m) => {
      if (!m.getTotalVertices()) return false;
      m.isVisible = visible.some((name) =>
        m.name.startsWith("GEO-" + name + "-"),
      );
      return m.isEnabled() && m.isVisible;
    });
    camera.alpha =
      slot === "back"
        ? 2.13
        : isPair(slot, part)
          ? // Straight from the front, or one of the two shows only its inside.
            -Math.PI / 2
          : -1.05;
    // Belts, trousers and neckwear are closed on top. From lower down that lid does not show.
    camera.beta =
      slot === "belt" ||
      slot === "legs" ||
      /^(?:wear\.(?:bow|neck|scarf|shawl)\.|acc\.(?:scarf|balaclava))/.test(
        part,
      )
        ? 1.46
        : 1.21;
    key.direction.z = slot === "back" ? -0.75 : 0.75;
    rim.direction.z = -key.direction.z;
    // Look at the whole wearer first. A part outside the last item's frame is
    // culled, and its skeleton is then not ready to be measured or drawn.
    camera.orthoRight = camera.orthoTop = 2;
    camera.orthoLeft = camera.orthoBottom = -2;
    await scene.whenReadyAsync();
    scene.render();
    // Fit indexed vertices only. Some garments select a subset of the full uniform.
    const view = camera.getViewMatrix(),
      point = Vector3.Zero();
    let left = Infinity,
      bottom = Infinity,
      right = -Infinity,
      top = -Infinity;
    for (const mesh of meshes) {
      const pos = mesh.getPositionData(true)!;
      const world = mesh.computeWorldMatrix(true).multiply(view);
      for (const i of mesh.getIndices()!) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          pos[i * 3],
          pos[i * 3 + 1],
          pos[i * 3 + 2],
          world,
          point,
        );
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        bottom = Math.min(bottom, point.y);
        top = Math.max(top, point.y);
      }
    }
    const half = Math.max(right - left, top - bottom) * 0.545;
    if (!(half > 0)) throw Error("Empty bounds " + id);
    camera.orthoLeft = (left + right) / 2 - half;
    camera.orthoRight = (left + right) / 2 + half;
    camera.orthoTop = (top + bottom) / 2 + half;
    camera.orthoBottom = (top + bottom) / 2 - half;
    scene.render();
    const x = (index % columns) * size,
      y = Math.floor(index / columns) * size;
    ctx.drawImage(tile, x, y, size, size);
    if (isPair(slot, part)) framePair(ctx, tile, x, y, size);
    const pixels = ctx.getImageData(x, y, size, size).data;
    let count = 0;
    for (let i = 0; i < size * size; i++)
      if (pixels[i * 4 + 3] > 24) {
        if (
          i < size ||
          i >= size * (size - 1) ||
          i % size === 0 ||
          i % size === size - 1
        )
          throw Error("Clipped " + id);
        count++;
      }
    if (count < 30) throw Error("Empty thumbnail " + id);
    lightDarkEdge(ctx, x, y, size);
    // Turn every paint channel off, then isolate one at a time. The
    // difference identifies the actual visible coverage, including the
    // crown, pack and role-specific overrides. Fixed fittings stay untouched.
    const renderProbe = (enabled?: string) => {
      const paint = Object.fromEntries(
        paintChannels.map((key) => [
          key,
          key === enabled ? "#ffffff" : "#000000",
        ]),
      );
      outfit.apply({ ...look, ...paint });
      scene.render();
      sample.clearRect(0, 0, size, size);
      sample.drawImage(tile, 0, 0, size, size);
      if (isPair(slot, part)) framePair(sample, tile, 0, 0, size);
      return sample.getImageData(0, 0, size, size).data;
    };
    const black = renderProbe();
    const encoded = masks.createImageData(size, size);
    for (const [channel, key] of paintChannels.entries()) {
      const white = renderProbe(key);
      for (let i = 0; i < black.length; i += 4) {
        if (black[i + 3] < 12) continue;
        const base = (black[i] + 2 * black[i + 1] + black[i + 2]) / 4;
        const light = (white[i] + 2 * white[i + 1] + white[i + 2]) / 4;
        const gain = Math.round((light - base) / 4) * 4;
        if (gain < 12 || gain <= encoded.data[i + 2]) continue;
        // Opaque PNG avoids colour drift through alpha premultiplication.
        encoded.data.set([channel + 1, Math.round(base / 4) * 4, gain, 255], i);
      }
    }
    masks.putImageData(encoded, x, y);
  }
  outfit.dispose();
  crew.dispose();
  scene.dispose();
  engine.dispose();
  return {
    source,
    size,
    columns,
    cells,
    channels: paintChannels,
    mask: mask.toDataURL("image/png"),
    data: atlas.toDataURL("image/webp", 0.87),
  };
}
