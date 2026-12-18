import { gameAudio } from "./game-audio";
import { installCursorTheme } from "@sidereal/canvas-ui/cursors";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";
import { createTrainingRetry } from "@sidereal/canvas-ui/training";
import { startCanvasClient } from "./canvas-entry";
document.body.style.margin = "0";
installCursorTheme();
const removeAudio = gameAudio.install();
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
} else client = startCanvasClient(root);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    client?.dispose();
    removeAudio();
  });
