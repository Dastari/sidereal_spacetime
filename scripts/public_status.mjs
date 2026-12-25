// The public answer to "is the game up?": /status for people, /status.json for a monitor (#387).
// It says only what a player may know, and asks the database at most once in ten seconds.
const FRESH = 10_000;

/** Work the world step has used so far; it grows with every step. Null: the world is not loaded. */
export function worldSteps(metrics, identity) {
  const found = metrics.match(
    new RegExp(
      `^reducer_wasmtime_fuel_used\\{db="${identity}",reducer="step_world"\\} (\\d+)`,
      "m",
    ),
  );
  return found && Number(found[1]) ? Number(found[1]) : null;
}

const WORDS = {
  up: ["The game is running.", ""],
  starting: [
    "The game is starting.",
    "The world is loading. This page looks again by itself.",
  ],
  down: [
    "The game server is not answering.",
    "It starts again by itself, most often within a minute. Your character, ship and items are saved.",
  ],
};

export function gameStatus(
  { target, database },
  request = fetch,
  pause = (ms) => new Promise((done) => setTimeout(done, ms)),
) {
  let last,
    lastAt = -Infinity,
    steps = null;
  async function ask() {
    const get = async (path, ms) => {
      const answer = await request(target + path, {
        signal: AbortSignal.timeout(ms),
      });
      if (!answer.ok) throw Error(path);
      return answer.text();
    };
    try {
      await get("/v1/ping", 5000);
    } catch {
      steps = null;
      return "down";
    }
    try {
      const identity = (
        await get(`/v1/database/${database}/identity`, 5000)
      ).trim();
      if (!/^[0-9a-f]{64}$/.test(identity)) return "starting";
      const count = async () =>
        worldSteps(await get("/v1/metrics", 8000), identity);
      let before = steps;
      if (before === null) {
        before = await count();
        if (before === null) return "starting";
        await pause(1500);
      }
      steps = await count();
      return steps === null || steps === before ? "starting" : "up";
    } catch {
      steps = null;
      return "starting";
    }
  }
  function status() {
    if (Date.now() - lastAt >= FRESH) {
      lastAt = Date.now();
      last = ask();
    }
    return last;
  }
  return async function middleware(req, res, next) {
    const path = req.url.split("?")[0];
    if (path !== "/status" && path !== "/status.json") return next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      return res.end();
    }
    const state = await status();
    const json = path === "/status.json";
    const [title, more] = WORDS[state];
    res.writeHead(state === "up" ? 200 : 503, {
      "Cache-Control": "no-store",
      "Content-Type": json ? "application/json" : "text/html; charset=utf-8",
      ...(state === "up" ? {} : { "Retry-After": "15" }),
    });
    res.end(
      req.method === "HEAD"
        ? undefined
        : json
          ? JSON.stringify({ game: state })
          : `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="15"><title>${title}</title><body style="background:#050b19;color:#dbe7ff;font:18px system-ui;max-width:34em;margin:20vh auto;padding:0 1em"><h1 style="font-size:1.4em">${title}</h1><p>${more}</p><p><a href="/" style="color:#7fb4ff">Go to the game</a></p></body></html>`,
    );
  };
}
