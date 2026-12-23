import { createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

/** The only React root owns nonvisual world/SDK lifecycles. It renders no player
 * controls. Loaded after sign-in, with everything the game itself needs. */
export function createGameRoot(host: HTMLElement) {
  const root = createRoot(host);
  return {
    show: (props: ComponentProps<typeof App>) =>
      root.render(createElement(App, props)),
    clear: () => root.render(null),
    dispose: () => root.unmount(),
  };
}
