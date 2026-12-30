import { createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { mountConnectionLost } from "@sidereal/canvas-ui/connection-lost";

/** The only React root owns nonvisual world/SDK lifecycles. It renders no player
 * controls. Loaded after sign-in, with everything the game itself needs. */
export function createGameRoot(host: HTMLElement) {
  const root = createRoot(host);
  return {
    // Load the outage overlay with the world, before a connection can fail.
    mountConnectionLost,
    show: (props: ComponentProps<typeof App>) =>
      root.render(createElement(App, props)),
    clear: () => root.render(null),
    dispose: () => root.unmount(),
  };
}
