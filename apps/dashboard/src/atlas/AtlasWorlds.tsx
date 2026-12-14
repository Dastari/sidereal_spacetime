import { ArrowLeft, Orbit } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ReviewedPlanetStudio } from "../planet-studio/ReviewedPlanetStudio";
import "./worlds.css";

export default function AtlasWorlds({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Give Babylon a visible, fully sized canvas before the studio starts its
  // engine. The native modal handles Escape, keyboard focus and the backdrop.
  useLayoutEffect(() => {
    const pane = dialog.current!;
    pane.showModal();
    return () => pane.close();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="atlas-worlds"
      aria-labelledby="atlas-worlds-title"
      onCancel={close}
    >
      <header>
        <button type="button" onClick={close}>
          <ArrowLeft aria-hidden size={18} /> Atlas
        </button>
        <h1 id="atlas-worlds-title">
          <Orbit aria-hidden size={23} /> Planets, moons and stars
        </h1>
        <span>Drag to orbit · Scroll to zoom</span>
      </header>
      <ReviewedPlanetStudio />
    </dialog>,
    document.body,
  );
}
