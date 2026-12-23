import { fetchAhead } from "@sidereal/render/asset-downloads";

const idle = () =>
  new Promise<void>((done) =>
    typeof requestIdleCallback === "function"
      ? requestIdleCallback(() => done(), { timeout: 3000 })
      : setTimeout(done, 500),
  );

/**
 * Brings the program of the game into the browser's cache while somebody looks
 * at the sign-in screen: only when that screen is drawn with its picture and
 * letters, behind everything else, and without running any of it.
 */
export async function fetchGameFiles(signal: AbortSignal) {
  // Written by the build (`scripts/game-files.ts`).
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  if (import.meta.env.DEV || connection?.saveData) return;
  if (document.readyState !== "complete")
    await new Promise((done) =>
      addEventListener("load", done, { once: true, signal }),
    );
  await document.fonts?.ready;
  await idle();
  if (signal.aborted) return;
  try {
    const answer = await fetch("/assets/game-files.json", {
      priority: "low",
      signal,
    });
    if (!answer.ok) return;
    const release = fetchAhead((await answer.json()) as string[]);
    signal.addEventListener("abort", release, { once: true });
  } catch {
    // Then the files come after sign-in.
  }
}
