import { mountNotice } from "@sidereal/canvas-ui/notice";
import { finishSignInPopup } from "./auth-popup";
import { entryAudio } from "./audio-session";
import { installAssetDownloads } from "@sidereal/render/asset-downloads";
import { installCursorTheme } from "@sidereal/canvas-ui/cursors";
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";
import { createTrainingRetry } from "@sidereal/canvas-ui/training-retry";
import { startCanvasClient } from "./canvas-entry";
declare global {
  /** Written into the page itself, see `packages/canvas-ui/src/first-screen.js`. */
  interface Window {
    siderealStarted?: () => void;
  }
}
installAssetDownloads();
document.body.style.margin = "0";
// A phone on its side keeps the page clear of the camera notch: the strips beside
// the game show this colour, not white.
document.documentElement.style.background = "#142936";
installCursorTheme();
const removeAudio = entryAudio.install();
const root = document.getElementById("root")!;
let client: { dispose(): void } | undefined;
let disposed = false;
const training = new URLSearchParams(location.search).get("training");
if (training === "station" || training === "wren") {
  // Practice has no SDK connection, account session or writable inventory.
  void (
    training === "wren" ? import("./wren-profile") : import("./training")
  ).then(
    ({ startPractice }) => {
      if (!disposed) client = startPractice(root);
    },
    () => {
      if (disposed) return;
      const overlay = mountCanvasOverlay("Training station unavailable");
      const retry = createTrainingRetry(overlay.canvas, () =>
        location.reload(),
      );
      client = {
        dispose() {
          retry.dispose();
          overlay.dispose();
        },
      };
    },
  );
} else if (
  !finishSignInPopup((text) => {
    client = mountNotice({ title: "Sign in", text });
  })
)
  client = startCanvasClient(root);
// The program is here: takes the first screen away.
window.siderealStarted?.();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    client?.dispose();
    removeAudio();
  });
