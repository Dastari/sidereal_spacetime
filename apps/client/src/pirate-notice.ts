/** What everybody aboard reads while a pirate deals with their ship (#1224). */
import type { ContextNotice } from "@sidereal/canvas-ui";
import type { DbConnection } from "@sidereal/net";
import { replyId } from "./flight-calls";
import { serverSeconds } from "./station-docking";

type Tables = DbConnection["db"];
type Db = {
  ownFlightCalls?: Pick<Tables["ownFlightCalls"], "shipId">;
  ownPirateNotices: Pick<Tables["ownPirateNotices"], "iter">;
  ownPatrolNotices: Pick<Tables["ownPatrolNotices"], "iter">;
  visibleShipMotion: {
    shipId: Pick<Tables["visibleShipMotion"]["shipId"], "find">;
  };
};
/** For so long it says how the fight ended, and longer to somebody who has to mend the helm first. */
const NEWS_S = 10,
  HELM_NEWS_S = 60;

const SIDES = ["Ahead", "To starboard", "Behind", "To port"] as const;
/** Where it is, seen from the bow of the ship. Only while the pilot could see it: the pirate itself often
 * sees farther. */
function whereItIs(db: Db, shipId: string, pirateId: string) {
  const own = db.visibleShipMotion.shipId.find(shipId),
    it = db.visibleShipMotion.shipId.find(pirateId);
  if (!own || !it) return "Too far away for your ship to see it.";
  const x = it.x - own.x,
    y = it.y - own.y,
    turn = Math.atan2(x, y) + own.heading,
    side = SIDES[((Math.round(turn / (Math.PI / 2)) % 4) + 4) % 4];
  // In steps, so that the plate is not drawn again for every metre.
  return `${side}, ${Math.max(10, Math.round(Math.hypot(x, y) / 10) * 10)} m away.`;
}

/** What the patrol of a station does about it. */
function patrolLine(db: Db) {
  const [patrol] = [...db.ownPatrolNotices.iter()].filter(
    ({ stage }) => stage !== "home" && stage !== "beaten",
  );
  if (!patrol) return [];
  return [
    patrol.stage === "coming"
      ? `Help is on its way: ${patrol.name} of the Common Watch.`
      : patrol.stage === "warning"
        ? `${patrol.name} tells it to stop.`
        : `${patrol.name} shoots at it. Keep out of the line.`,
  ];
}

/** The ship a pirate deals with, and how long the news stands that it stopped (s of this page). */
let dealt: { shipId: string; pirateId: string; until?: number } | undefined;

/** So long the mark leads to the wreck (s). */
const WRECK_S = 300;
/** The pirate that warns or shoots, or its wreck, while it can be seen: it often lies outside of the picture. */
export function pirateMark(db: Db) {
  let left;
  for (const { shipId, stage, stageMicros } of db.ownPirateNotices.iter()) {
    const wreck =
      stage === "beaten" &&
      serverSeconds([stageMicros]) - Number(stageMicros) / 1e6 < WRECK_S;
    if (!wreck && stage !== "warning" && stage !== "attack") continue;
    const at = db.visibleShipMotion.shipId.find(shipId);
    if (!at) continue;
    const name = wreck ? "Wreck" : "Pirate",
      mark = { key: `space:ship:${shipId}`, name, wreck, x: at.x, y: at.y };
    if (!wreck) return mark;
    left = mark;
  }
  return left;
}

/** `shipId`: the ship the player is aboard. `outside`: the key that shows the view outside, for a pilot who
 * looks at the deck. `returnFire`: for a pilot with guns, the key for it and whether it is on. `helmOut`: their helm is broken, which is why it stopped. */
export function pirateNotice(
  db: Db,
  shipId: string | undefined,
  {
    outside,
    helmOut,
    returnFire,
    payment,
  }: {
    outside?: string;
    helmOut?: boolean;
    returnFire?: { key: string; on: boolean };
    payment?: { key: string; send: (key: string, id: string) => void };
  } = {},
  nowS = performance.now() / 1000,
): ContextNotice | undefined {
  const rows = [...db.ownPirateNotices.iter()];
  if (!shipId || (dealt && dealt.shipId !== shipId)) dealt = undefined;
  if (!shipId) return;
  if (!rows.length) {
    // The server names nobody any more: the ship is out of its area, has no cargo or cannot fight back.
    if (!dealt) return;
    dealt.until ??= nowS + NEWS_S;
    if (helmOut && nowS < dealt.until + HELM_NEWS_S - NEWS_S)
      return {
        ...{ icon: "helm", tone: "warning", folds: true },
        title: "Your helm is broken",
        short: "Stand up and patch it",
        lines: [
          "The pirate stops now.",
          "Stand up and patch the helm. That costs nothing.",
          "Then fly away: with cargo aboard it warns you again.",
        ],
      };
    if (nowS >= dealt.until) return void (dealt = undefined);
    if (!db.visibleShipMotion.shipId.find(dealt.pirateId))
      return {
        title: "Pirate out of sight",
        icon: "siren",
        seconds: 6,
        short: "",
        lines: ["The pirate may still be nearby."],
      };
    return {
      title: "The pirate lets you go",
      ...{ icon: "siren", tone: "good", short: "", seconds: 6 },
      lines: ["It wants nothing more from this ship for now."],
    };
  }
  const now = serverSeconds(rows.map(({ stageMicros }) => stageMicros)),
    fresh = rows.filter(
      ({ stage, stageMicros }) =>
        stage === "warning" ||
        stage === "attack" ||
        stage === "hunting" ||
        now - Number(stageMicros) / 1e6 < NEWS_S,
    );
  // The latest news of all of them, and first of all about this ship itself.
  const row = fresh.sort(
    (a, b) =>
      Number(a.stage === "hunting") - Number(b.stage === "hunting") ||
      Number(b.stageMicros - a.stageMicros),
  )[0];
  dealt =
    row && (row.stage === "warning" || row.stage === "attack")
      ? { shipId, pirateId: row.shipId }
      : undefined;
  if (!row) return;
  // How far, and on which side: enough for the line.
  const at = whereItIs(db, shipId, row.shipId),
    near = at.includes(" m away")
      ? `It is ${at[0]!.toLowerCase()}${at.slice(1).replace(" away.", "")}`
      : "";
  const place = [
    whereItIs(db, shipId, row.shipId) +
      (outside ? ` ${outside} looks outside.` : ""),
  ];
  switch (row.stage) {
    case "hunting":
      return {
        title: "A supply ship calls for help",
        ...{ icon: "siren", tone: "warning", folds: true },
        short: near.replace("It", "The pirate"),
        lines: [
          "A pirate shoots at it.",
          db.visibleShipMotion.shipId.find(row.shipId)
            ? `The pirate is ${place[0]![0]!.toLowerCase()}${place[0]!.slice(1)}`
            : "Your scanners may show you where.",
        ],
      };
    case "watching":
      return {
        title: "Pirate ship",
        ...{ icon: "siren", tone: "warning", seconds: 8 },
        short: row.tooSmall
          ? "It watches you, and wants nothing"
          : "It watches you",
        lines: [
          row.tooSmall
            ? "It watches you. It takes no cargo from a ship this small."
            : `It watches you. Here it takes cargo only from level ${row.fromLevel} on.`,
          "If you shoot at it, it shoots back.",
          ...place,
        ],
      };
    case "warning": {
      const left = Math.ceil(Number(row.attackMicros) / 1e6 - now),
        offer = db.ownFlightCalls?.shipId.find(row.shipId),
        pay =
          offer?.kind === "toll" &&
          offer.since === row.stageMicros &&
          left > 0 &&
          payment
            ? {
                id: "passage:" + replyId(offer),
                label: `Pay ${offer.credits} cr${payment.key ? " · " + payment.key : ""}`,
                note: "Pay this pirate to leave your ship alone",
                run: () =>
                  payment.send("space:ship:" + row.shipId, replyId(offer)),
              }
            : undefined;
      return {
        title: "Pirate wants your cargo",
        ...{ icon: "siren", tone: "danger", rank: 2, folds: true },
        action: pay,
        short:
          left > 0 ? `Flee or fight. It fires in ${left}\u00a0s` : "Fly away",
        lines: [
          pay
            ? "Pay here or in Comms, fly away or fight."
            : "It wants your cargo. Fly away, and it lets you go.",
          ...place,
          left > 0 ? `It opens fire in ${left} s.` : "It opens fire.",
          ...patrolLine(db),
        ],
      };
    }
    case "attack":
      return {
        title: "Pirate ship attacks",
        ...{ icon: "siren", tone: "danger", rank: 2, folds: true },
        short: [
          !returnFire || returnFire.on
            ? "Fly away"
            : `${returnFire.key}: shoot back. Or fly away`,
          // Its mark says how far it is and where, so the line has room for the help.
          [...db.ownPatrolNotices.iter()].some(
            ({ stage }) => stage === "coming",
          )
            ? "Help is coming"
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
        lines: [
          "It shoots at your guns and engines.",
          !returnFire
            ? "Shoot back, or fly away."
            : returnFire.on
              ? "Your guns shoot back by themselves."
              : `${returnFire.key}: your guns shoot back. Or fly away.`,
          ...place,
          ...patrolLine(db),
        ],
      };
    case "leaving":
      return {
        title: "The pirate flees",
        ...{ icon: "siren", tone: "good", short: "", seconds: 6 },
        lines: [
          [...db.ownPatrolNotices.iter()].some((p) => p.stage === "attack")
            ? "The Common Watch has driven it off."
            : "It is badly damaged or out of rounds.",
        ],
      };
    case "beaten":
      return {
        title: "The pirate has given up",
        ...{ icon: "container", tone: "good", seconds: 8 },
        short: "Its wreck is yours for 30 minutes",
        lines: [
          "Rounds, scrap and often a whole ship part lie at its wreck.",
          `They are yours for 30 minutes. ${place[0]}`,
        ],
      };
  }
}
