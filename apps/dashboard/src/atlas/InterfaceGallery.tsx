import { useEffect, useRef } from "react";
import { mountComponentGallery } from "@sidereal/canvas-ui";

export default function InterfaceGallery({ close }: { close: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const dispose = mountComponentGallery(canvas.current!, close);
    return () => {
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
      <canvas ref={canvas} />
    </dialog>
  );
}
