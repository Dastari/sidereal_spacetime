import { useEffect, useRef, useState } from "react";
import { mountComponentGallery } from "@sidereal/canvas-ui";
import { ArrowLeft, ArrowUpRight, RotateCcw } from "lucide-react";

export default function InterfaceGallery({
  close,
  editor,
}: {
  close: () => void;
  editor?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [width, setWidth] = useState("100%");
  const [contrast, setContrast] = useState(100);
  const [mono, setMono] = useState(false);
  const [size, setSize] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const target = canvas.current!;
    const dispose = mountComponentGallery(target, close);
    const observer = new ResizeObserver(() =>
      setSize(target.clientWidth + " × " + target.clientHeight),
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
      dispose();
      node.close();
    };
  }, [close]);
  return (
    <dialog
      className="at-interface"
      aria-label="Interface gallery"
      ref={dialog}
      onCancel={close}
    >
      <div className="at-screen-checks">
        <button onClick={close}>
          <ArrowLeft />
          Atlas
        </button>
        <h3>UI kit</h3>
        <label>
          Viewport
          <select value={width} onChange={(e) => setWidth(e.target.value)}>
            <option value="100%">Full width</option>
            <option value="1280px">Laptop · 1280</option>
            <option value="820px">Tablet · 820</option>
            <option value="390px">Mobile · 390</option>
          </select>
        </label>
        <small>{size}</small>
        <label>
          Contrast
          <input
            type="range"
            min={50}
            max={150}
            value={contrast}
            onChange={(e) => setContrast(e.target.valueAsNumber)}
          />
          <output>{contrast}%</output>
        </label>
        <label>
          <input
            type="checkbox"
            checked={mono}
            onChange={(e) => setMono(e.target.checked)}
          />
          Monochrome
        </label>
        <button
          onClick={() => {
            setWidth("100%");
            setMono(false);
            setContrast(100);
          }}
        >
          <RotateCcw />
          Reset
        </button>
        {editor && (
          <a href={editor} target="_blank" rel="noreferrer">
            Interface editor
            <ArrowUpRight />
          </a>
        )}
      </div>
      <div className="at-preview-window">
        <canvas
          ref={canvas}
          style={{
            maxWidth: width,
            filter:
              mono || contrast !== 100
                ? `contrast(${contrast}%) grayscale(${mono ? 1 : 0})`
                : "none",
          }}
        />
      </div>
    </dialog>
  );
}
