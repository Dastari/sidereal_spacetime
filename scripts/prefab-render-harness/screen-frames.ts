/**
 * The frames round the glass of a screen (#2588), put together from the parts of
 * `assets/runtime/station/screen-frames-r001/frames.glb`, with the shared material of the housings.
 * For asset-sheet-capture.mjs: window.__frames.show({ look, size, old, view, zoom, at })
 */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import url from "../../assets/runtime/station/screen-frames-r001/frames.glb?url";

const SIZES = {
  desk: [0.62, 0.36],
  panel: [0.42, 0.32],
  board: [1.04, 0.68],
  map: [0.62, 1.04],
  jobs: [1.8, 1.0125],
} as const;
const ARM = 0.1;
/** Parts of a frame: corners from the lower left against the clock, the edge piece, what lies on the lower edge. */
const LOOKS = {
  mine: {
    corners: ["corner", "corner", "corner", "corner"],
    extra: "plate",
    shell: "#c98f14",
    patches: [] as string[],
    page: ["#1b1406", "#f2b431"],
  },
  federation: {
    corners: ["corner", "corner", "corner", "corner"],
    extra: "line",
    shell: "#d8d2c2",
    patches: [],
    page: ["#0b1322", "#dfe6f2"],
  },
  pirate: {
    corners: ["corner.a", "corner.b", "corner.c", "corner.d"],
    extra: "patch",
    shell: "#6a2414",
    patches: ["#c96a1c", "#5b6068", "#2c5a4e"],
    page: ["#1a0b08", "#ff7a3a"],
  },
};
type Look = keyof typeof LOOKS;
interface Take {
  look: Look;
  size: keyof typeof SIZES;
  /** The box of today. */
  old?: boolean;
  /** Turn from the front and up, degrees. */
  view?: [number, number];
  /** Width of the picture, metres, and the place looked at from the middle of the glass. */
  wide?: number;
  at?: [number, number];
}

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement;
canvas.width = Number(q.get("w") ?? 1280);
canvas.height = Number(q.get("h") ?? 720);
canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px;display:block`;

async function main() {
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true }),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.075, 0.085, 0.1, 1);
  const camera = new ArcRotateCamera("eye", 0, 0, 1, Vector3.Zero(), scene);
  camera.minZ = 0.01;
  camera.fov = 0.6;
  const sky = new HemisphericLight("room", new Vector3(0, 1, 0.4), scene);
  sky.intensity = 0.75;
  sky.groundColor = new Color3(0.34, 0.35, 0.4);
  const lamp = new DirectionalLight("lamp", new Vector3(-0.5, -1, -0.8), scene);
  lamp.intensity = 0.55;
  // As in page-screens.ts.
  const housing = new StandardMaterial("page-screen housing", scene);
  housing.specularColor = Color3.FromHexString("#1a1e24");
  housing.emissiveColor = Color3.FromHexString("#0b0d11");
  const file = await LoadAssetContainerAsync(url, scene, {
    pluginExtension: ".glb",
  });
  const parts = new Map<string, VertexData>();
  for (const mesh of file.meshes)
    if (mesh.getTotalVertices()) {
      const data = VertexData.ExtractFromMesh(mesh as Mesh);
      // A file counts its faces the other way round than the boxes that share the material.
      data.indices = [...data.indices!].reverse();
      parts.set(mesh.name, data);
    }
  let shown: Mesh[] = [];

  function frame(look: Look, w: number, h: number) {
    const { corners, extra } = LOOKS[look],
      set: VertexData[] = [];
    const lay = (kind: string, to: Matrix) => {
      const data = parts.get(`frame.${look}.${kind}`)!.clone();
      set.push(data.transform(to));
    };
    for (let i = 0; i < 4; i++) {
      const wide = i % 2 ? h : w,
        turn = Matrix.RotationZ((i * Math.PI) / 2).multiply(
          Matrix.Translation(
            (i === 1 || i === 2 ? 1 : -1) * (w / 2),
            (i > 1 ? 1 : -1) * (h / 2),
            0,
          ),
        );
      lay(corners[i]!, turn);
      lay(
        "straight",
        Matrix.Scaling((wide - 2 * ARM) / ARM, 1, 1)
          .multiply(Matrix.Translation(ARM, 0, 0))
          .multiply(turn),
      );
    }
    // Ivory runs along the whole edge, a plate or a patch lies there once.
    lay(
      extra,
      Matrix.Scaling(
        look === "federation" ? (w - 2 * ARM) / 0.16 : 1,
        1,
        1,
      ).multiply(
        Matrix.Translation(look === "pirate" ? w * 0.05 : 0, -h / 2, 0),
      ),
    );
    const mesh = new Mesh("frame", scene);
    set[0]!.merge(set.slice(1)).applyToMesh(mesh);
    return mesh;
  }
  /** The housing before the kit (`standOf`). */
  function box(look: Look, w: number, h: number) {
    const { shell, patches } = LOOKS[look];
    const plain = (
      a: number,
      b: number,
      d: number,
      at: [number, number, number],
      color: string,
    ) => {
      const mesh = CreateBox("old", { width: a, height: b, depth: d }, scene),
        { r, g, b: blue } = Color3.FromHexString(color);
      mesh.position.set(...at);
      mesh.setVerticesData(
        VertexBuffer.ColorKind,
        Array.from({ length: mesh.getTotalVertices() }, () => [
          ...[r, g, blue, 1],
        ]).flat(),
      );
      return mesh;
    };
    return Mesh.MergeMeshes([
      plain(w + 0.05, h + 0.05, 0.05, [0, 0, -0.029], shell),
      ...patches.map((color, i) => {
        const a = Math.min(0.16, w * 0.22) * (i ? 0.8 : 1);
        return plain(
          ...([a, 0.0275, 0.012] as const),
          [
            (i % 2 ? 1 : -1) * (w / 2 - a * 0.55),
            (i % 3 ? -1 : 1) * (h / 2 + 0.0125),
            0.004,
          ],
          color,
        );
      }),
    ])!;
  }
  function page(look: Look, w: number, h: number) {
    const glass = CreatePlane("glass", { width: w, height: h }, scene),
      [dark, light] = LOOKS[look].page as [string, string],
      picture = new DynamicTexture(
        "page",
        { width: Math.round(w * 1000), height: Math.round(h * 1000) },
        scene,
        true,
      ),
      c = picture.getContext() as unknown as CanvasRenderingContext2D,
      [pw, ph] = [w * 1000, h * 1000];
    c.fillStyle = dark;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = light;
    c.fillRect(18, 18, pw - 36, 44);
    c.globalAlpha = 0.55;
    for (let y = 84; y < ph - 30; y += 34)
      c.fillRect(18, y, (pw - 36) * (0.35 + 0.6 * Math.abs(Math.sin(y))), 12);
    picture.update();
    const lit = new StandardMaterial("glass", scene);
    lit.disableLighting = true;
    lit.emissiveTexture = picture;
    lit.emissiveColor = Color3.Black();
    lit.backFaceCulling = false;
    glass.material = lit;
    // A plane of Babylon looks along -Z.
    glass.rotation.y = scene.useRightHandedSystem ? 0 : Math.PI;
    glass.position.z = 0.006;
    return glass;
  }
  Object.assign(window, {
    __frames: {
      async show({ look, size, old, view = [0, 0], wide, at = [0, 0] }: Take) {
        for (const mesh of shown) mesh.dispose(false, mesh.name === "glass");
        const [w, h] = SIZES[size],
          stand = old ? box(look, w, h) : frame(look, w, h);
        stand.material = housing;
        shown = [stand, page(look, w, h)];
        const ratio = canvas.width / canvas.height,
          across = wide ?? Math.max(w + 0.18, (h + 0.18) * ratio);
        camera.setTarget(new Vector3(at[0], at[1], 0));
        camera.alpha = Math.PI / 2 - (view[0] * Math.PI) / 180;
        camera.beta = Math.PI / 2 - (view[1] * Math.PI) / 180;
        camera.radius = across / ratio / 2 / Math.tan(camera.fov / 2);
        await scene.whenReadyAsync();
        scene.render();
        scene.render();
        return { triangles: stand.getTotalIndices() / 3 };
      },
    },
    __framesReady: true,
  });
}
main().catch((e) =>
  Object.assign(window, { __framesError: String(e.stack ?? e) }),
);
