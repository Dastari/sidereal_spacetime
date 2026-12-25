import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

/** The pixels of a picture that is printed on a part: a poster, a screen, a label. */
export interface PrintImage {
  width: number;
  height: number;
  /** Red, green, blue and cover of each pixel, as stored (not linear). */
  data: ArrayLike<number>;
}
/** What is printed on the faces of one selected piece. */
export interface FacePrint {
  /** Place in the pictures of each corner, two numbers. */
  uv: Float32Array;
  /** What light falls on, and what shines by itself. */
  paint?: PrintImage;
  glow?: PrintImage;
  /** The picture has clear places: letters on a hull. */
  cutOut: boolean;
}
type Printed = Material & {
  albedoTexture?: BaseTexture | null;
  diffuseTexture?: BaseTexture | null;
  emissiveTexture?: BaseTexture | null;
};

/** Pictures of the size of the portrait at most: a smaller copy is also smoother. */
const LONG_PX = 256;
const read = new WeakMap<object, Promise<PrintImage | undefined>>();
function imageOf(texture: BaseTexture) {
  const source = texture.getInternalTexture() ?? texture;
  let image = read.get(source);
  if (!image) {
    const { width, height } = texture.getSize(),
      level = texture.noMipmap
        ? 0
        : Math.max(0, Math.ceil(Math.log2(Math.max(width, height) / LONG_PX)));
    image = Promise.resolve(texture.readPixels(0, level)).then(
      (data) =>
        data
          ? {
              width: Math.max(1, width >> level),
              height: Math.max(1, height >> level),
              data: data as Uint8Array,
            }
          : undefined,
      () => undefined,
    );
    read.set(source, image);
  }
  return image;
}
/** Grain and wear made by the game itself are no picture. */
const picture = (texture: BaseTexture | null | undefined) =>
  texture && texture.getClassName() !== "RawTexture" ? texture : undefined;

/** The print on some faces of a mesh. Its pictures come later: `changed` tells when. */
export function facePrint(
  mesh: Mesh,
  vertices: readonly number[],
  changed: () => void,
): FacePrint | undefined {
  const material = mesh.material as Printed | null,
    paint = picture(material?.albedoTexture ?? material?.diffuseTexture),
    glow = picture(material?.emissiveTexture),
    map = paint ?? glow,
    from =
      map && mesh.getVerticesData(map.coordinatesIndex === 1 ? "uv2" : "uv");
  if (!material || !from) return;
  const m = map.getTextureMatrix()?.m,
    uv = new Float32Array(vertices.length * 2);
  for (const [i, vertex] of vertices.entries()) {
    const u = from[vertex * 2]!,
      v = from[vertex * 2 + 1]!;
    uv[i * 2] = m ? u * m[0]! + v * m[4]! + m[8]! : u;
    uv[i * 2 + 1] = m ? u * m[1]! + v * m[5]! + m[9]! : v;
  }
  const print: FacePrint = {
    uv,
    cutOut: !!paint?.hasAlpha && !!material.transparencyMode,
  };
  for (const [kind, texture] of [
    ["paint", paint],
    ["glow", glow],
  ] as const)
    if (texture)
      void imageOf(texture).then((image) => {
        if (!image) return;
        print[kind] = image;
        changed();
      });
  return print;
}

/** Where the picture has this place: the first of its four numbers. */
export function texelAt({ width, height }: PrintImage, u: number, v: number) {
  const x = Math.min(width - 1, Math.floor((u - Math.floor(u)) * width)),
    y = Math.min(height - 1, Math.floor((v - Math.floor(v)) * height));
  return (y * width + x) * 4;
}
