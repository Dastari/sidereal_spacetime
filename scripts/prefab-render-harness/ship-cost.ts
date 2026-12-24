/** What a ship costs on this graphics card: the ship of today and the same ship built
 * from layers (#509). It measures every case once by itself, then keys switch between
 * them. Each case is `ship-structure.html` in a frame of 1920 x 1080. */
interface Cost {
  whole: number;
  gpu: number;
  answers: number;
  cpu: number;
  frame: number;
  size: number[];
  card: string;
  draws: number;
  triangles: number;
}
interface Kit {
  look(shot: Record<string, number>): Promise<unknown>;
  measure(frames: number): Promise<Cost>;
}
type Frame = Window & {
  __kit?: Kit;
  __kitReady?: boolean;
  __kitError?: string;
};

const SHIPS = [
    {
      name: "Wayfarer",
      ids: ["fed.m.wayfarer", "fed.m.wayfarer-plan"],
      at: [
        { x: 0, y: 0, orbit: 244, zoom: 12.3, beta: 0.62 },
        { x: 12.6, y: 0, orbit: 244, zoom: 13.2, beta: 0.62 },
      ],
    },
    {
      name: "Lumen",
      ids: ["au.s.lumen", "au.s.lumen-plan"],
      at: [
        { x: 6, y: 0, orbit: 244, zoom: 8.2, beta: 0.62 },
        { x: 6.5, y: 0, orbit: 244, zoom: 8.7, beta: 0.62 },
      ],
    },
  ],
  stage = document.getElementById("stage")!,
  panel = document.getElementById("panel")!,
  results = new Map<string, Cost>(),
  asked = new URLSearchParams(location.search),
  frames = Number(asked.get("frames") ?? 240);
let ship = 0,
  fresh = 1,
  deck = 0,
  shown: { key: string; frame: HTMLIFrameElement } | undefined,
  note = "";

const keyOf = (s: number, n: number, d: number) => `${s}:${n}:${d}`;
function draw() {
  const ms = (v: number) => `${v.toFixed(2)} ms`,
    rows = SHIPS.flatMap(({ name }, s) =>
      [0, 1].flatMap((d) =>
        [0, 1].map((n) => {
          const r = results.get(keyOf(s, n, d)),
            here = s === ship && n === fresh && d === deck;
          return `<tr style="color:${here ? "#7fe3ff" : "inherit"}"><td>${name}, ${d ? "deck open" : "outside"}</td><td>${n ? "new" : "today"}</td><td>${r ? (r.answers ? ms(r.gpu) : "no timer") : ""}</td><td>${r ? ms(r.cpu) : ""}</td><td>${r ? ms(r.whole) : ""}</td><td>${r ? ms(r.frame) : ""}</td><td>${r ? Math.round(r.triangles).toLocaleString("en") : ""}</td><td>${r?.draws ?? ""}</td></tr>`;
        }),
      ),
    ).join("");
  panel.innerHTML = `<b>${note}</b><table><tr><th>Ship</th><th></th><th>Graphics card</th><th>Processor</th><th>Both, one after the other</th><th>From frame to frame</th><th>Triangles</th><th>Draws</th></tr>${rows}</table>Space: today or new · D: outside or deck open · 1, 2: Wayfarer or Lumen · H: hide this`;
}
async function open(s: number, n: number, d: number) {
  const key = keyOf(s, n, d);
  if (shown?.key === key) return shown.frame.contentWindow as Frame;
  shown?.frame.remove();
  shown = undefined;
  const frame = document.createElement("iframe"),
    { ids, at } = SHIPS[s]!;
  frame.src = `./ship-structure.html?measure&view=${d ? "deck" : "flight"}&prefab=${ids[n]}${n ? "&new=1" : ""}${d ? "" : "&burn=1"}`;
  stage.append(frame);
  shown = { key, frame };
  fit();
  const inner = frame.contentWindow as Frame;
  while (!inner.__kitReady) {
    if (shown.frame !== frame) throw Error("closed");
    if (inner.__kitError) throw Error(inner.__kitError);
    await new Promise((done) => setTimeout(done, 100));
  }
  // The server may load the frame again when it bundles something for the first time;
  // what was asked of the old page is then never answered.
  frame.addEventListener("load", () => location.reload());
  await inner.__kit!.look({ ...at[n]!, ...(d && { beta: 0.86 }) });
  return inner;
}
/** The picture has always the same number of points, whatever the window. */
function fit() {
  if (shown)
    shown.frame.style.transform = `scale(${Math.min(innerWidth / 1920, innerHeight / 1080)})`;
}
let turn = 0;
/** Keep the chosen ship moving, so that one can look at it. */
async function show() {
  const mine = ++turn,
    now = () => mine === turn;
  note = "Loading";
  draw();
  const inner = await open(ship, fresh, deck);
  while (now()) {
    const cost = await inner.__kit!.measure(60);
    if (!now()) return;
    results.set(keyOf(ship, fresh, deck), cost);
    note = `${SHIPS[ship]!.name}, ${fresh ? "new" : "today"}: ${cost.whole.toFixed(2)} ms for a picture, processor and graphics card together`;
    draw();
  }
}
addEventListener("resize", fit);
addEventListener("keydown", (event) => {
  if (measuring) return;
  if (event.code === "KeyH") panel.hidden = !panel.hidden;
  else {
    if (event.code === "Space") fresh = 1 - fresh;
    else if (event.code === "KeyD") deck = 1 - deck;
    else if (event.code === "Digit1") ship = 0;
    else if (event.code === "Digit2") ship = 1;
    else return;
    event.preventDefault();
    show().catch(() => {});
  }
});
let measuring = true;
void (async () => {
  let done = 0;
  for (const s of [0, 1])
    for (const d of [0, 1])
      for (const n of [0, 1]) {
        [ship, fresh, deck] = [s, n, d];
        note = `Measuring ${++done} of 8. Please keep this window in front.`;
        draw();
        const inner = await open(s, n, d);
        results.set(keyOf(s, n, d), await inner.__kit!.measure(frames));
        draw();
      }
  const report = {
    kind: "ship-cost",
    at: new Date().toISOString(),
    rows: [...results].map(([key, cost]) => ({ key, ...cost })),
  };
  Object.assign(window, { __shipCost: report });
  // Only a server that asks for it keeps the numbers.
  await fetch("/__ship-cost", {
    method: "POST",
    body: JSON.stringify(report),
  }).catch(() => {});
  measuring = false;
  [ship, fresh, deck] = [0, 1, 0];
  await show();
})().catch((error: unknown) => {
  note = `It stopped: ${String(error)}`;
  draw();
});
