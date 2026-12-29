/** Sheets for the owner: the pictures at full size with a line or two above each. */
export {};
type Shot = { src: string; w: number; head: string; text: string };
type Sheet = { title: string; lines: string[]; cols: number; shots: Shot[] };
const at = (src: string, head: string, text: string, w = 1920): Shot => ({
  src,
  head,
  text,
  w,
});
const SAMPLES =
  "Fuel, shield and rounds are example values: the game has these readings, your two pictures did not show them. Mass, thrust, power, battery and heat are the numbers of your window.";
const sheets: Record<string, Sheet> = {
  a: {
    title: "A. The ship is the map",
    lines: [
      "Choose a group and only its parts stay lit on your own ship. A line runs from every part to its card.",
      SAMPLES,
    ],
    cols: 1,
    shots: [
      at(
        "a-tractor",
        "Where is my tractor beam?",
        "Cargo and tractor beam is chosen. The TRACTOR PROJECTOR MD is on the roof, starboard side, above the wall between cargo hold and workshop.",
      ),
      at(
        "a-capacitor",
        "In a fight: the capacitor and what draws from it",
        "Today it helps only when reactors and battery are not enough. Your new rule for big lasers and shields fits into the same list. Charge and flow here are an example: the game has both. The share of each single part needs data.",
      ),
      at(
        "a-engines",
        "Twelve parts for engines and fuel",
        "Six thrusters are one card, and every one of the six is lit on the ship.",
      ),
    ],
  },
  b: {
    title: "B. Groups instead of rows",
    lines: [
      "One card for each kind of part: 33 cards instead of 59 rows. Every card has a picture, a count, the state and one sentence.",
      SAMPLES,
    ],
    cols: 1,
    shots: [
      at(
        "b",
        "All well",
        "The chosen part is explained at the right, with a small ship that shows the place.",
      ),
      at(
        "b-damaged",
        "Something is broken",
        "What needs you moves to the top, with the place and what it means for the ship.",
      ),
    ],
  },
  c: {
    title: "C. The real ship shows you",
    lines: [
      "No page in front of the game. You choose a part, the camera flies there, and the real part lights up on the real ship.",
      SAMPLES,
    ],
    cols: 1,
    shots: [
      at(
        "c-tractor",
        "Show me the tractor beam",
        "The picture is your ship in the game's own renderer. The small plan at the bottom left keeps you from getting lost.",
      ),
      at(
        "c-weapons",
        "A whole group",
        "All six weapons light up. With weapons and power, the capacitor stands beside them.",
      ),
    ],
  },
  all: {
    title: "The window today and three new ideas",
    lines: [
      "The same ship, the same 59 parts, the same question: where is the tractor beam?",
    ],
    cols: 2,
    shots: [
      at("today", "Today", '59 rows, and "tractor" as the place.', 1600),
      at(
        "a-tractor",
        "A. The ship is the map (my recommendation)",
        "One press on the group, and the part is lit on the ship.",
        1600,
      ),
      at(
        "b",
        "B. Groups instead of rows",
        "33 cards that say what each part does.",
        1600,
      ),
      at(
        "c-tractor",
        "C. The real ship shows you",
        "The camera flies to the part.",
        1600,
      ),
    ],
  },
  tabs: {
    title: "A for the other tabs",
    lines: [
      "The same ship every time, three to five large numbers that help you decide, and everything else behind Details.",
      `${SAMPLES} Heat and signature are the game's estimates for full work, as in your window today.`,
    ],
    cols: 2,
    shots: [
      at(
        "t-overview",
        "Overview",
        "Can I fly, can I fight, how long does it last? Every large number leads to its own tab.",
      ),
      at(
        "t-propulsion",
        "Propulsion",
        "What today is a list of times becomes advice: turning round first stops you 25 seconds sooner.",
      ),
      at(
        "t-power",
        "Power",
        "What is left, how long the battery lasts, and the capacitor with everything that draws from it.",
      ),
      at(
        "t-heat",
        "Heat",
        "How much room is left and how many radiators you can lose.",
      ),
      at(
        "t-signature",
        "Signature",
        "The distances follow from the game's own rule and the 6 km of a sensor dish. The server has to send the real figure: needs data.",
      ),
      at(
        "t-overview-damaged",
        "Overview with two broken parts",
        "Trouble comes first, with a button that leads to it.",
      ),
    ],
  },
  states: {
    title: "A in every state",
    lines: ["The page always says first what you should do next.", SAMPLES],
    cols: 2,
    shots: [
      at("a-weapons", "All well", "Weapons chosen: six parts, four cards."),
      at(
        "s-damaged",
        "Two parts are damaged",
        "Needs attention is the first group. Red is destroyed, amber is damaged.",
      ),
      at(
        "s-dark",
        "No power",
        "One cause instead of 59 alarms, and the two reactors that you have to start.",
      ),
      at(
        "s-search",
        'Search for "tractor"',
        "One hit, lit on the ship at once.",
      ),
    ],
  },
  sizes: {
    title: "A on a wide screen and on a phone",
    lines: [
      "The wide screen gets a larger ship and larger letters. The phone has pages of its own.",
    ],
    cols: 1,
    shots: [
      at(
        "wide",
        "3440 × 1440",
        "Everything 1.3 times as large, and the ship fills the middle.",
        3440,
      ),
      at(
        "phones",
        "Phone: all groups, one group, one part, power",
        "The ship stays on top. One list below it, one thing at a time.",
        3240,
      ),
    ],
  },
};
const s = sheets[new URLSearchParams(location.search).get("sheet")!]!;
const letters = new FontFace(
  "Rajdhani",
  `url(${new URL("../../packages/canvas-ui/src/fonts/Rajdhani-Bold.woff2", import.meta.url)})`,
);
document.fonts.add(await letters.load());
document.head.insertAdjacentHTML(
  "beforeend",
  `<style>
  html, body { overflow: visible; height: auto; background: #070d22; }
  body { width: max-content; padding: 56px; color: #fdf9ee; font: 700 26px/1.35 Rajdhani, sans-serif; }
  h1 { font-size: 58px; margin: 0 0 12px; } h2 { font-size: 36px; margin: 0; } p { margin: 4px 0 0; color: #c9d3ee; }
  main { display: grid; gap: 52px 48px; margin-top: 44px; } figure { margin: 0; } img { display: block; margin-top: 18px; }
  figcaption { min-height: 118px; }
</style>`,
);
const width = s.cols * Math.max(...s.shots.map((x) => x.w)) + (s.cols - 1) * 48;
document.body.innerHTML = `<header style="width:${width}px"><h1>${s.title}</h1>${s.lines.map((l) => `<p>${l}</p>`).join("")}</header>
<main style="grid-template-columns: repeat(${s.cols}, max-content)">${s.shots.map((x) => `<figure><figcaption style="width:${x.w}px"><h2>${x.head}</h2><p>${x.text}</p></figcaption><img src="/shots/${x.src}.png" width="${x.w}"></figure>`).join("")}</main>`;
const images = [...document.images];
await Promise.all([document.fonts.ready, ...images.map((i) => i.decode())]);
Object.assign(window, {
  review: {
    ready: () => true,
    settle: (ms: number) => new Promise((r) => setTimeout(r, ms)),
    size: () => [
      document.documentElement.scrollWidth,
      document.body.offsetWidth,
      document.body.offsetHeight,
    ],
  },
});
