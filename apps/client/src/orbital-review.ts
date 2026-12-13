import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { installSessionTemplate } from "@sidereal/render/orbital-session";

type Picker = (options: { multiple: false }) => Promise<FileSystemFileHandle[]>;

/** Private, browser-local review. Never expose source assets on the web server. */
export function orbitalReview(
  entry: HTMLCanvasElement,
  game: HTMLCanvasElement,
  signal: AbortSignal,
  invalidate: () => void,
  proceed: () => void,
) {
  const picker = (window as Window & { showOpenFilePicker?: Picker })
    .showOpenFilePicker;
  const events = new AbortController();
  let pending = false,
    error = "";
  const finish = () => {
    if (pending || events.signal.aborted || signal.aborted) return;
    events.abort();
    proceed();
  };
  signal.addEventListener("abort", () => events.abort(), { once: true });
  const open = async (files: () => Promise<File[]>) => {
    if (pending || events.signal.aborted) return;
    pending = true;
    error = "";
    invalidate();
    try {
      const selected = await files();
      await installSessionTemplate(game, selected, signal);
    } catch (e) {
      pending = false;
      if (!(e instanceof DOMException && e.name === "AbortError"))
        error =
          "Unable to verify the kit. Choose the original orbital.kit.gz for this build.";
      invalidate();
      return;
    }
    pending = false;
    finish();
  };
  entry.addEventListener("dragover", (e) => e.preventDefault(), {
    signal: events.signal,
  });
  entry.addEventListener(
    "drop",
    (e) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      void open(async () => files);
    },
    { signal: events.signal },
  );
  return createServiceWindow(() => {
    const rows: ServiceRow[] = [
      {
        kind: "text",
        text: "Drop orbital.kit.gz here to try the new hulls and furnishings on your ship.",
        tone: "normal",
      },
      {
        kind: "text",
        text: "The file stays on this device. Other players keep their own visuals.",
      },
    ];
    if (error) rows.push({ kind: "text", text: error, tone: "error" });
    if (pending) rows.push({ kind: "text", text: "Verifying the local kit…" });
    if (picker)
      rows.push({
        kind: "button",
        id: "orbital-choose",
        text: "Choose kit",
        disabled: pending,
        run: () =>
          void open(async () => {
            const [handle] = await picker.call(window, { multiple: false });
            return [await handle.getFile()];
          }),
      });
    rows.push({
      kind: "button",
      id: "orbital-skip",
      text: "Use standard assets",
      disabled: pending,
      run: finish,
    });
    return { title: "Orbital workshop", rows, pending };
  }, finish);
}
