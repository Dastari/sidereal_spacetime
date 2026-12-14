import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import { installSessionTemplate } from "@sidereal/render/orbital-session";

type Picker = (options: { multiple: false }) => Promise<FileSystemFileHandle[]>;

// One explicitly saved compressed file per browser origin. The key is local
// to Cache Storage. No server route or service worker is involved.
const store = "sidereal-orbital-review";
const key = "/.sidereal-local/orbital.kit.gz";

/** Private, browser-local review. Never expose source assets on the web server. */
export function orbitalReview(
  entry: HTMLCanvasElement,
  game: HTMLCanvasElement,
  signal: AbortSignal,
  invalidate: () => void,
  proceed: () => void,
  manage = false,
) {
  const picker = (window as Window & { showOpenFilePicker?: Picker })
    .showOpenFilePicker;
  const events = new AbortController();
  let pending = false,
    remember = false,
    installed = false,
    storage = false,
    error = "";
  const finish = () => {
    if (pending || events.signal.aborted || signal.aborted) return;
    events.abort();
    proceed();
  };
  signal.addEventListener("abort", () => events.abort(), { once: true });
  const open = async (files: () => Promise<File[]>, restoring = false) => {
    if (pending || installed || events.signal.aborted) return;
    pending = true;
    error = "";
    invalidate();
    try {
      const selected = await files();
      if (signal.aborted) return;
      if (restoring && !selected.length) {
        pending = false;
        invalidate();
        return;
      }
      await installSessionTemplate(game, selected, signal);
      if (signal.aborted) return;
      installed = true;
      if (remember && !restoring) {
        const cache = await caches.open(store);
        if (signal.aborted) return;
        await cache.put(key, new Response(selected[0]));
      }
    } catch (e) {
      if (signal.aborted) return;
      pending = false;
      if (!(e instanceof DOMException && e.name === "AbortError"))
        error = installed
          ? "The kit is ready for this session. Browser storage could not save it."
          : restoring
            ? "The saved kit is unavailable or out of date. Choose the kit for this build."
            : "Unable to verify the kit. Choose the original orbital.kit.gz for this build.";
      invalidate();
      return;
    }
    pending = false;
    finish();
  };
  const forget = async () => {
    if (pending || installed || events.signal.aborted) return;
    pending = true;
    invalidate();
    try {
      await caches.delete(store);
      remember = false;
      error = "";
      manage = false;
    } catch {
      error =
        "Could not clear the saved kit. Check your browser storage settings.";
    } finally {
      pending = false;
      if (!signal.aborted) invalidate();
    }
  };
  try {
    storage = !!window.caches;
  } catch {
    // A browser may block storage access while allowing a one-time load.
  }
  if (storage && !manage)
    void open(async () => {
      const response = await caches.match(key, { cacheName: store });
      return response
        ? [new File([await response.blob()], "orbital.kit.gz")]
        : [];
    }, true);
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
    if (installed && !pending)
      return {
        title: "Orbital workshop",
        rows: [
          { kind: "text", text: error, tone: "warning" },
          {
            kind: "button",
            id: "orbital-continue",
            text: "Continue",
            run: finish,
          },
        ],
      };
    if (pending) rows.push({ kind: "text", text: "Checking the local kit…" });
    if (storage) {
      rows.push({
        kind: "button",
        id: "orbital-remember",
        text: remember
          ? "Keep a copy in this browser · On"
          : "Keep a copy in this browser · Off",
        disabled: pending,
        run: () => {
          remember = !remember;
          invalidate();
        },
      });
      if (remember)
        rows.push({
          kind: "text",
          text: "All accounts in this browser can reuse it with ?orbital=1. Remove it with ?orbital=manage.",
        });
      if (manage || error)
        rows.push({
          kind: "button",
          id: "orbital-forget",
          text: "Remove saved kit",
          disabled: pending,
          run: () => void forget(),
        });
    }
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
