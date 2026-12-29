/** The one sheet with what is printed on freight: company marks with their names, numbers and signs. */
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import {
  FREIGHT_COMPANIES,
  freightCompanyName,
} from "@sidereal/content/freight-look";
import { drawEmblemMask } from "./prefab-ship/decal-art";
import { signFontReady } from "./station-signs/atlas";

const SIZE = 1024,
  ROW = SIZE / 8;
/** As `NUMBERS` and the signs in `scripts/art_library/freight.py`. */
const NUMBERS = [4, 8, 16, 32, 48, 64, 192];
type Paint = CanvasRenderingContext2D;
const font = (px: number) => `700 ${px}px Rajdhani, "Arial Narrow", sans-serif`;

export function drawFreightPrints(c: Paint) {
  const at = (x: number, y: number, draw: () => void) => {
    c.save();
    c.translate(x, y);
    draw();
    c.restore();
  };
  c.clearRect(0, 0, SIZE, SIZE);
  c.fillStyle = "#fff";
  c.textBaseline = "middle";
  c.textAlign = "left";
  FREIGHT_COMPANIES.forEach((company, i) =>
    at((i % 2) * ROW * 4, Math.floor(i / 2) * ROW, () => {
      drawEmblemMask(c, ROW, ROW, FACTION_EMBLEMS[company].emblem);
      const [first, ...rest] = freightCompanyName(i).toUpperCase().split(" "),
        lines = [first!, rest.join(" ")];
      c.font = font(64);
      // Both lines are as wide as the longer one, as on a stencil.
      const wide = Math.min(
        ROW * 2.86,
        Math.max(...lines.map((l) => c.measureText(l)?.width ?? 0)),
      );
      lines.forEach((line, n) => {
        const own = c.measureText(line)?.width || wide,
          stretch = Math.min(1.35, wide / own);
        at(ROW + 6, ROW * (n ? 0.75 : 0.29), () => {
          c.scale(stretch, 1);
          c.fillText(line, 0, 0);
        });
      });
    }),
  );
  c.textAlign = "center";
  c.font = font(78);
  NUMBERS.forEach((n, i) =>
    c.fillText(String(n), (i + 0.5) * ROW, ROW * 4 + 36, ROW - 10),
  );
  // A drop, for tanks.
  at(0, ROW * 5, () => {
    c.beginPath();
    c.moveTo(64, 10);
    c.bezierCurveTo(84, 46, 102, 62, 102, 82);
    c.arc(64, 82, 38, 0, Math.PI);
    c.bezierCurveTo(26, 62, 44, 46, 64, 10);
    c.fill();
    c.globalCompositeOperation = "destination-out";
    c.lineWidth = 8;
    c.beginPath();
    c.arc(64, 82, 23, 0.15, 1.45);
    c.stroke();
  });
  // A gear, for ship parts.
  at(ROW, ROW * 5, () => drawEmblemMask(c, ROW, ROW, "gear"));
}

const sheets = new WeakMap<Scene, DynamicTexture>();
export function freightPrints(scene: Scene) {
  let sheet = sheets.get(scene);
  if (sheet) return sheet;
  sheet = new DynamicTexture(
    "freight-prints",
    { width: SIZE, height: SIZE },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  sheets.set(scene, sheet);
  sheet.hasAlpha = true;
  sheet.anisotropicFilteringLevel = 8;
  sheet.wrapU = sheet.wrapV = Texture.CLAMP_ADDRESSMODE;
  const own = sheet,
    paint = sheet.getContext() as unknown as Paint,
    draw = () => {
      drawFreightPrints(paint);
      own.update(false);
    };
  draw();
  // The typeface may come later than the first case.
  const fonts = globalThis.document?.fonts;
  if (fonts?.addEventListener && !signFontReady(paint)) {
    const again = () => {
      if (!signFontReady(paint)) return;
      fonts.removeEventListener("loadingdone", again);
      draw();
    };
    fonts.addEventListener("loadingdone", again);
    sheet.onDisposeObservable.addOnce(() =>
      fonts.removeEventListener("loadingdone", again),
    );
  }
  return sheet;
}
