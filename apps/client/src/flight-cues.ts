import { createWayMemory } from "@sidereal/canvas-ui/way-notice";
import type { DbConnection } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import type { gameAudio } from "./game-audio";
import { serverSeconds } from "./station-docking";

type Notice = Parameters<ReturnType<typeof createWayMemory>["read"]>[0];
export interface FlightInput {
  db: DbConnection["db"];
  notice?: Notice;
  boost?: boolean;
}

/** Only the helm hears the receiver. No guesses from visible meshes, ship
 * names, undisclosed ranges or input. A late subscription starts quietly. */
export function createFlightCues(
  audio: Pick<typeof gameAudio, "play" | "cameraAlpha">,
) {
  let listener = "",
    danger = false,
    ways = createWayMemory();
  const sent = new Map<string, number>(),
    echoes = new Set<string>();
  let own = "",
    nextEcho = 0,
    nextDistant = 0,
    count = 0;
  return (
    s: SceneState,
    input?: FlightInput,
    system?: string,
    fog = 0,
    clock?: number,
  ) => {
    const ship = s.mountShipId;
    const key =
      input &&
      system &&
      ship &&
      s.selfCharacterId &&
      s.seated &&
      !s.stationWays &&
      !s.eva &&
      !s.dead
        ? [s.selfCharacterId, system, ship].join("/")
        : "";
    const baseline = listener !== key;
    if (baseline) {
      listener = key;
      ways = createWayMemory();
      sent.clear();
      echoes.clear();
      own = "";
      nextDistant = 0;
      danger = false;
    }
    if (!key || !input || !ship) return false;
    const warning = !!ways.read(input.notice, performance.now())?.danger;
    if (!baseline && warning && !danger) audio.play("helm-danger", 0.62);
    danger = warning;
    const view = input.db.visibleSensorPings;
    if (!view || view.count?.() === 0n) return false;
    const now = clock ?? Math.max(Date.now(), serverSeconds([]) * 1000);
    for (const [id, expiry] of sent) if (now > expiry) sent.delete(id);
    const pan = (x: number, y: number) => {
      const a = audio.cameraAlpha(),
        dx = x - s.x,
        dy = y - s.y;
      return (dx * Math.sin(a) + dy * Math.cos(a)) / Math.hypot(3, dx, dy);
    };
    const from = { muffle: Math.min(1, Math.max(0, fog)) * 0.78 };
    let pulse:
        { id: string; startMicros: bigint; holdSeconds: number } | undefined,
      sounding = false;
    for (const p of view.iter()) {
      if (p.systemId !== system) continue;
      const age = now - Number(p.startMicros) / 1000;
      if (age < -100) continue;
      if (p.shipId === ship && age <= (1000 * p.rangeM) / p.speedMs + 500)
        pulse = p;
      if (sent.has(p.id)) continue;
      if (age > 500) continue;
      sent.set(p.id, now + 650);
      if (baseline) continue;
      if (p.shipId === ship) {
        audio.play("ping-send", 0.84, 0, 0, 1, from);
        sounding = true;
      } else if (now >= nextDistant) {
        audio.play("ping-distant", 0.32, pan(p.x, p.y), 0, 1, from);
        nextDistant = now + 400;
        sounding = true;
      }
    }
    if (!pulse) return sounding;
    if (pulse.id !== own) {
      own = pulse.id;
      echoes.clear();
      count = nextEcho = 0;
    }
    if (count >= 5) return sounding;
    const plot = input.db.ownScannerPlot.sourceId.find(ship);
    if (!plot || plot.systemId !== system) return sounding;
    // Arrival is the beginning of the server's hold, including in fog.
    // One shimmer for a cluster. Consume the others so none play late.
    for (const hit of plot.echoes) {
      const until = hit.pingedUntilMs;
      if (!until || hit.channel === "Cargo" || echoes.has(hit.contactId))
        continue;
      const at = until - pulse.holdSeconds * 1000;
      if (at > now || at < Number(pulse.startMicros) / 1000 - 1) continue;
      echoes.add(hit.contactId);
      if (baseline || now - at > 500 || now < nextEcho) continue;
      nextEcho = now + 180;
      count++;
      audio.play("ping-return", 0.58, pan(hit.x, hit.y), 0, 1, from);
      sounding = true;
    }
    return sounding;
  };
}
