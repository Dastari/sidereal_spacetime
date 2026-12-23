/** The picture on the screens of the drone consoles: a drone, and how many stand. */
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";

const PX = 512;

/** The words beside the drone: large, and below it small. */
export const consoleWords = (standing: number, wave: number) =>
  standing > 0
    ? ([String(standing), wave > 1 ? `WAVE ${wave}` : "STANDING"] as const)
    : (["READY", "DRONES"] as const);

export function createConsoleScreen(scene: Scene) {
  const texture = new DynamicTexture(
      "drone console screen",
      { width: PX, height: PX / 2 },
      scene,
      true,
    ),
    material = new StandardMaterial("drone console screen", scene);
  material.disableLighting = true;
  material.emissiveTexture = texture;
  // The picture is added to this colour, so anything but black washes it out.
  material.emissiveColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  let drawn = "";
  function draw(standing: number, wave: number) {
    const [large, small] = consoleWords(standing, wave),
      key = `${large}/${small}`;
    if (key === drawn) return;
    drawn = key;
    const g = texture.getContext() as CanvasRenderingContext2D,
      { width: w, height: h } = texture.getSize();
    g.fillStyle = "#140a03";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = g.fillStyle = standing > 0 ? "#ff9a2e" : "#c26a1c";
    g.lineWidth = 9;
    // A drone from above: body, arms and rings.
    const [x, y, r] = [w * 0.2, h * 0.5, h * 0.33];
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + a * r * 0.55, y + b * r * 0.55);
        g.stroke();
        g.beginPath();
        g.arc(x + a * r * 0.78, y + b * r * 0.78, r * 0.32, 0, 2 * Math.PI);
        g.stroke();
      }
    g.fillRect(x - r * 0.24, y - r * 0.32, r * 0.48, r * 0.64);
    g.textAlign = "left";
    for (const [words, size, at] of [
      [large, standing > 0 ? 170 : 104, 0.57],
      [small, 60, 0.86],
    ] as const) {
      g.font = `700 ${size}px Rajdhani, "Arial Narrow", sans-serif`;
      g.fillText(words, w * 0.41, h * at);
    }
    texture.update();
  }
  // The first frame of the game waits for every texture, so this one is never empty.
  draw(0, 0);
  return {
    material,
    draw,
    dispose() {
      material.dispose();
      texture.dispose();
    },
  };
}
