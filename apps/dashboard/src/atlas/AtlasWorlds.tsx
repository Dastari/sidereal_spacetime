import { AtlasBar } from "./AtlasShell";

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
      aria-label="Planets, moons and stars"
      onCancel={close}
    >
      <AtlasBar>
        <span>Drag to orbit · Scroll to zoom</span>
      </AtlasBar>
      <ReviewedPlanetStudio />
    </dialog>,
    document.body,
  );
}
