import { Constants } from "@babylonjs/core/Engines/constants";
import type { Engine } from "@babylonjs/core/Engines/engine";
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
/** The regular WebGL texture read is synchronous even though it returns a
 * promise. Queue the read into Babylon's pixel pack buffer and let its fence
 * signal when the bytes are ready, leaving the draw framebuffer alone. */
function readPrint(texture: BaseTexture, level: number, w: number, h: number) {
  const internal = texture.getInternalTexture();
  const engine = internal?.getEngine() as Engine | undefined;
  const gl = engine?._gl,
    handle = internal?._hardwareTexture?.underlyingResource;
  if (
    !engine ||
    !gl ||
    !handle ||
    engine.webGLVersion < 2 ||
    !engine._readPixelsAsync ||
    internal?.type !== Constants.TEXTURETYPE_UNSIGNED_BYTE
  )
    return texture.readPixels(0, level);
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) return null;
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.READ_FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      handle,
      level,
    );
    return engine._readPixelsAsync(
      0,
      0,
      w,
      h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(w * h * 4),
    );
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, engine._currentFramebuffer);
    gl.deleteFramebuffer(framebuffer);
  }
}
function imageOf(texture: BaseTexture) {
  const source = texture.getInternalTexture() ?? texture;
  let image = read.get(source);
  if (!image) {
    const { width, height } = texture.getSize(),
      level = texture.noMipmap
        ? 0
        : Math.max(0, Math.ceil(Math.log2(Math.max(width, height) / LONG_PX)));
    const w = Math.max(1, width >> level),
      h = Math.max(1, height >> level);
    image = Promise.resolve(readPrint(texture, level, w, h)).then(
      (data) =>
        data
          ? {
              width: w,
              height: h,
              data: data as Uint8Array,
            }
          : undefined,
      () => undefined,
    );
    read.set(source, image);
  }
  return image;
}
/** Babylon reports both raw coatings and actual prints as "Texture".
 * Reading a coating as a print would replace the batch's vertex colours. */
const picture = (texture: BaseTexture | null | undefined) =>
  texture && !texture.metadata?.surfaceCoating ? texture : undefined;

/** The print on some faces of a mesh. Its pictures come later: `changed` tells when. */
export function facePrint(mesh: Mesh, changed: () => void) {
  const material = mesh.material as Printed | null,
    paint = picture(material?.albedoTexture ?? material?.diffuseTexture),
    glow = picture(material?.emissiveTexture),
    map = paint ?? glow;
  if (!material || !map) return;
  const kind = map.coordinatesIndex === 1 ? "uv2" : "uv";
  if (!mesh.isVerticesDataPresent(kind)) return;
  const print: Omit<FacePrint, "uv"> = {
    cutOut: !!paint?.hasAlpha && !!material.transparencyMode,
  };
  function load() {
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
  }
  return { kind, matrix: map.getTextureMatrix()?.m, print, load };
}

/** Where the picture has this place: the first of its four numbers. */
export function texelAt({ width, height }: PrintImage, u: number, v: number) {
  const x = Math.min(width - 1, Math.floor((u - Math.floor(u)) * width)),
    y = Math.min(height - 1, Math.floor((v - Math.floor(v)) * height));
  return (y * width + x) * 4;
}
