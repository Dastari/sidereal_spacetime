import { AtlasBar } from "./AtlasShell";
import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
const channels = [
  "Pigment",
  "Occlusion",
  "Roughness",
  "Metallic",
  "Normal",
  "Height",
];
export function textureChannel(bytes: Uint8Array, index: number) {
  const stride = 512 * 512 * 4;
  if (
    bytes.length !== 3 * stride ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= channels.length
  )
    throw Error("Unknown texture plane");
  const offset = index === 0 ? 0 : index < 4 ? stride : stride * 2;
  const pixels = new Uint8ClampedArray(stride);
  for (let i = 0; i < stride; i += 4) {
    if (index === 0 || index === 4) {
      for (let k = 0; k < 3; k++) pixels[i + k] = bytes[offset + i + k];
    } else
      pixels[i] =
        pixels[i + 1] =
        pixels[i + 2] =
          bytes[offset + i + (index === 5 ? 3 : index - 1)];
    pixels[i + 3] = 255;
  }
  return pixels;
}

export default function Textures({
  maps,
  load,
  status,
  close,
}: {
  maps?: Uint8Array;
  load: () => void;
  status: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!maps) return;
    const pixels = textureChannel(maps, index);
    canvas
      .current!.getContext("2d")!
      .putImageData(new ImageData(pixels, 512), 0, 0);
  }, [maps, index]);
  return (
    <dialog
      aria-label="Orbital surfaces"
      className="at-textures"
      ref={dialog}
      onCancel={close}
    >
      <AtlasBar>
        <button onClick={load}>Load kit</button>
        {maps && (
          <>
            <select
              value={index}
              aria-label="Texture channel"
              onChange={(e) => setIndex(+e.target.value)}
            >
              {channels.map((c, i) => (
                <option key={c} value={i}>
                  {c}
                </option>
              ))}
            </select>
            <small>512 × 512</small>
            <button
              onClick={() => {
                const a = document.createElement("a");
                a.download = "orbital-" + channels[index] + ".png";
                a.href = canvas.current!.toDataURL();
                a.click();
              }}
            >
              <Download /> PNG
            </button>
          </>
        )}
      </AtlasBar>
      {maps ? (
        <canvas
          width={512}
          height={512}
          ref={canvas}
          aria-label={channels[index] + " texture"}
        />
      ) : (
        <p role="status">{status}</p>
      )}
    </dialog>
  );
}
