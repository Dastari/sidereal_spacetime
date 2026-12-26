import {
  drawSignAtlas,
  SignPage,
  SignQuads,
  signColor,
  type SignFace,
} from "@sidereal/render/station-signs/print";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { stationSignKit } from "./signs";

/** Flat proofs for the gallery. Replay the very same quads as the room, using
 * canvas compositing for the tint instead of starting another GPU scene. */
export function signSamples(
  canvasOf: (width: number, height: number) => HTMLCanvasElement,
) {
  const sheet = canvasOf(2048, 2048),
    atlas = drawSignAtlas(sheet.getContext("2d")!),
    stamp = canvasOf(256, 256),
    mask = stamp.getContext("2d")!;
  const faces: SignFace[] = [
    {
      kind: "door",
      badge: { letter: "F", color: "#f9ac21" },
      lines: ["Freight", "exchange"],
      scale: 1,
      code: "F7",
      state: "locked",
      end: 2.5,
    },
    {
      kind: "way-out",
      way: {
        at: [0, 0],
        aim: [1, 0],
        metres: 150,
        exit: "N4",
        toDeck: 3,
        drill: false,
      },
      facing: 0,
    },
  ];
  return (theme: ScreenTheme) =>
    faces.map((face) => {
      const w = 7,
        h = 1.72,
        scale = 100,
        canvas = canvasOf(w * scale, h * scale),
        ctx = canvas.getContext("2d")!,
        painter = stationSignKit(theme),
        out = new SignQuads(atlas, painter);
      painter.paint(
        new SignPage(out, [0, 0, 0], [1, 0, 0], [0, 1, 0]),
        w,
        h,
        signColor("#f9ac21"),
        face,
      );
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.scale(scale, scale);
      const { positions, uvs, colors } = out;
      for (let i = 0; i < positions.length / 3; i += 4) {
        const x = (k: number) => positions[(i + k) * 3]!,
          y = (k: number) => positions[(i + k) * 3 + 2]!,
          rgb = colors.slice(i * 4, i * 4 + 3).map((n) => Math.round(n * 255)),
          ink = `rgba(${rgb.join(",")},${colors[i * 4 + 3]})`,
          u = uvs[i * 2]!,
          v = uvs[i * 2 + 1]!,
          s = uvs[i * 2 + 4]!,
          t = uvs[i * 2 + 5]!;
        const solid = atlas.mark("solid");
        if (u === solid[0] && v === solid[1]) {
          ctx.fillStyle = ink;
          ctx.beginPath();
          for (let k = 0; k < 4; k++) ctx.lineTo(x(k), y(k));
          ctx.fill();
          continue;
        }
        mask.globalCompositeOperation = "copy";
        mask.drawImage(
          sheet,
          u * sheet.width,
          (1 - t) * sheet.height,
          (s - u) * sheet.width,
          (t - v) * sheet.height,
          0,
          0,
          stamp.width,
          stamp.height,
        );
        mask.globalCompositeOperation = "source-in";
        mask.fillStyle = ink;
        mask.fillRect(0, 0, stamp.width, stamp.height);
        ctx.save();
        ctx.transform(
          x(2) - x(3),
          y(2) - y(3),
          x(0) - x(3),
          y(0) - y(3),
          x(3),
          y(3),
        );
        ctx.drawImage(stamp, 0, 0, 1, 1);
        ctx.restore();
      }
      return { label: `${theme}, ${face.kind}`, canvas };
    });
}
