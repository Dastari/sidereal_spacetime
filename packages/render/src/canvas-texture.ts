import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";

/** Whole pixels from the top left. */
interface CanvasPart {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The parts of both engines that send a piece of a canvas. */
interface PartEngine {
  readonly isWebGPU?: boolean;
  generateMipmaps?(texture: InternalTexture): void;
  _gl?: WebGL2RenderingContext;
  _bindTextureDirectly?(
    target: number,
    texture: InternalTexture | null,
    forTextureDataUpdate?: boolean,
    force?: boolean,
  ): boolean;
  _unpackFlipY?(value: boolean): void;
  _device?: {
    queue: {
      writeTexture(
        target: object,
        data: Uint8ClampedArray,
        layout: object,
        size: object,
      ): void;
      copyExternalImageToTexture(
        source: object,
        target: object,
        size: object,
      ): void;
    };
  };
}

/** Read just a dirty rectangle of a CPU canvas. Babylon stores the bottom
 * row first. Swap in place, with only one row of temporary storage. */
function readPart(
  context: CanvasRenderingContext2D,
  { x, y, w, h }: CanvasPart,
) {
  const { data } = context.getImageData(x, y, w, h);
  const row = w * 4,
    scratch = data.slice(0, row);
  for (
    let top = 0, bottom = data.length - row;
    top < bottom;
    top += row, bottom -= row
  ) {
    if (top) scratch.set(data.subarray(top, top + row));
    data.copyWithin(top, bottom, bottom + row);
    data.set(scratch, bottom);
  }
  return data;
}

/** A canvas texture of which only the changed part is sent to the graphics
 * card. The picture on the card stands on its head, as Babylon sends it. */
export class CanvasTexture extends DynamicTexture {
  /** Its size and content are on the card, so a part may follow. */
  private sent?: InternalTexture | null;
  /** `part` in pixels from the top left. Without it everything is sent. */
  send(part?: CanvasPart, bottomUp?: Uint8ClampedArray) {
    if (part && (part.w <= 0 || part.h <= 0)) return;
    const texture = this.getInternalTexture();
    const canvas = (this.getContext() as unknown as CanvasRenderingContext2D)
      .canvas;
    const clamped = part && {
      x: Math.max(0, Math.floor(part.x)),
      y: Math.max(0, Math.floor(part.y)),
      w:
        Math.min(canvas.width, Math.ceil(part.x + part.w)) -
        Math.max(0, Math.floor(part.x)),
      h:
        Math.min(canvas.height, Math.ceil(part.y + part.h)) -
        Math.max(0, Math.floor(part.y)),
    };
    if (clamped && (clamped.w <= 0 || clamped.h <= 0)) return;
    if (
      !clamped ||
      !texture ||
      (texture.width !== undefined &&
        (texture.width !== canvas.width || texture.height !== canvas.height)) ||
      (texture !== this.sent && (texture.isReady || texture.generateMipMaps)) ||
      (clamped.w >= canvas.width && clamped.h >= canvas.height) ||
      !this.sendPart(texture, canvas, clamped, bottomUp)
    )
      this.update(true);
    else if (texture !== this.sent) {
      // Like updateDynamicTexture, keep the backing canvas for context loss.
      texture._dynamicTextureSource = canvas;
      texture._premulAlpha = false;
      texture.invertY = true;
      texture.isReady = true;
    } else if (texture.generateMipMaps)
      (this._getEngine() as unknown as PartEngine).generateMipmaps?.(texture);
    this.sent = texture;
  }
  private sendPart(
    texture: InternalTexture,
    canvas: HTMLCanvasElement,
    { x, y, w, h }: CanvasPart,
    bottomUp?: Uint8ClampedArray,
  ) {
    const engine = this._getEngine() as unknown as PartEngine;
    const flipped = canvas.height - y - h;
    const context = this.getContext() as unknown as CanvasRenderingContext2D;
    if (!bottomUp && context.getContextAttributes?.().willReadFrequently)
      bottomUp = readPart(context, { x, y, w, h });
    if (engine.isWebGPU) {
      const target = (
        texture as unknown as {
          _hardwareTexture?: {
            underlyingResource?: {
              format?: string;
              width?: number;
              height?: number;
            };
          };
        }
      )._hardwareTexture?.underlyingResource;
      if (
        !engine._device ||
        !target ||
        (target.width !== undefined &&
          (target.width !== canvas.width || target.height !== canvas.height))
      )
        return false;
      if (
        bottomUp &&
        bottomUp.length === w * h * 4 &&
        target.format === "rgba8unorm"
      ) {
        engine._device.queue.writeTexture(
          { texture: target, origin: { x, y: flipped } },
          bottomUp,
          { bytesPerRow: w * 4 },
          { width: w, height: h },
        );
        return true;
      }
      engine._device.queue.copyExternalImageToTexture(
        { source: canvas, origin: { x, y }, flipY: true },
        {
          texture: target,
          origin: { x, y: flipped },
          premultipliedAlpha: false,
        },
        { width: w, height: h },
      );
      return true;
    }
    const gl = engine._gl;
    if (
      !gl?.UNPACK_SKIP_PIXELS ||
      !engine._bindTextureDirectly ||
      !engine._unpackFlipY
    )
      return false;
    const bound = engine._bindTextureDirectly(gl.TEXTURE_2D, texture, true);
    try {
      // WebGPU allocates zeroed storage at creation. WebGL needs the
      // allocation before the first subimage, with no canvas upload.
      if (texture !== this.sent)
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          canvas.width,
          canvas.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null,
        );
      if (bottomUp && bottomUp.length === w * h * 4) {
        engine._unpackFlipY(false);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          x,
          flipped,
          w,
          h,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          bottomUp,
        );
        return true;
      }
      engine._unpackFlipY(true);
      // The rows are counted in the turned picture, on both sides.
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, flipped);
      try {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          x,
          flipped,
          w,
          h,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          canvas,
        );
      } finally {
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      }
      return true;
    } finally {
      if (!bound) engine._bindTextureDirectly(gl.TEXTURE_2D, null);
    }
  }
}
