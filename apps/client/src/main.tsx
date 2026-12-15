import { installCursorTheme } from "@sidereal/canvas-ui/cursors";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import { startCanvasClient } from "./canvas-entry";
document.body.style.margin = "0";
installCursorTheme();
const root = document.getElementById("root")!;
let client: { dispose(): void } | undefined;
let disposed = false;
if (new URLSearchParams(location.search).get("training") === "station") {
  // Practice has no SDK connection, account session or writable inventory.
  void import("./training").then(({ startPractice }) => {
    if (!disposed) client = startPractice(root);
  });
} else client = startCanvasClient(root);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    client?.dispose();
  });
