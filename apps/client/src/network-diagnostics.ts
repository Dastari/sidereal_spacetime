import { useEffect, useMemo } from "react";
import type { DbConnection } from "@sidereal/net";
import type { NetworkReading, SimulationStats } from "@sidereal/canvas-ui";

type Source = NetworkReading["source"];
type Arrival = { at: number; interval: number; ticks: number };
type Answer = { at: number; elapsed: number; ok: boolean };
type StatsRow = SimulationStats & { tick: bigint };
type Table<T> = {
  onInsert(cb: (context: unknown, row: T) => void): void;
  onUpdate(cb: (context: unknown, old: T, row: T) => void): void;
  removeOnInsert(cb: (context: unknown, row: T) => void): void;
  removeOnUpdate(cb: (context: unknown, old: T, row: T) => void): void;
};

// Count actual SDK deliveries. Rendering, React batching and interpolation
// can all combine successive rows or re-read an unchanged row.
function listen<T>(table: Table<T>, accept: (row: T) => void) {
  const insert = (_: unknown, row: T) => accept(row);
  const update = (_: unknown, _old: T, row: T) => accept(row);
  table.onInsert(insert);
  table.onUpdate(update);
  return () => {
    table.removeOnInsert(insert);
    table.removeOnUpdate(update);
  };
}

const recent = <T extends { at: number }>(samples: T[], time: number) =>
  samples.filter((s) => time - s.at <= 10_000);
const p95 = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];

export function createNetworkMonitor(now: () => number) {
  let generation = 0;
  let active: ReturnType<typeof session> | undefined;
  function session(
    connection: object,
    source: Source,
    server: () => StatsRow | undefined,
  ) {
    const id = ++generation;
    const arrivals: Arrival[] = [],
      replies: Answer[] = [];
    const pending = new Set<{ at: number }>();
    let last: { at: number; tick: bigint } | undefined;
    let report: { at: number; tick: bigint } | undefined;
    let regressions = 0;
    return {
      connection,
      receive(tick: bigint) {
        if (last && tick <= last.tick) {
          if (tick < last.tick) regressions++;
          return;
        }
        const at = now();
        if (last) {
          arrivals.push({
            at,
            interval: at - last.at,
            ticks: Number(tick - last.tick),
          });
          if (arrivals.length > 256) arrivals.shift();
        }
        last = { at, tick };
      },
      async intent<T>(send: () => Promise<T>) {
        const token = { at: now() };
        pending.add(token);
        let ok = false;
        try {
          const result = await send();
          ok = true;
          return result;
        } finally {
          const at = now();
          pending.delete(token);
          replies.push({ at, elapsed: at - token.at, ok });
          if (replies.length > 512) replies.shift();
        }
      },
      read(): NetworkReading {
        const at = now();
        const row = server();
        if (!row) report = undefined;
        else if (row.tick !== report?.tick) report = { tick: row.tick, at };
        const reportAge = report && at - report.at;
        const motion = recent(arrivals, at);
        const ack = recent(replies, at);
        const successful = ack.filter((a) => a.ok);
        const head = pending.values().next().value;
        const age = last && at - last.at;
        const latest = motion.at(-1);
        const seconds =
          latest &&
          Math.min(10, (at - motion[0].at + motion[0].interval) / 1000);
        const lastReply = successful.at(-1);
        // Tick stamps are 50 ms wall-clock slots, not a count of physics calls.
        const slotMs = 50;
        return {
          id,
          source,
          slotMs,
          age,
          reportAge,
          server: reportAge !== undefined && reportAge < 3000 ? row : undefined,
          hz: seconds
            ? motion.length / seconds
            : age !== undefined && age > 10000
              ? 0
              : undefined,
          interval: latest?.interval,
          ticks: latest?.ticks,
          p95: p95(motion.map((m) => m.interval)),
          jitter: motion.length
            ? motion.reduce(
                (sum, m) => sum + Math.abs(m.interval - m.ticks * slotMs),
                0,
              ) / motion.length
            : undefined,
          gaps: motion.reduce((sum, m) => sum + m.ticks - 1, 0),
          stalls:
            motion.filter((m) => m.interval >= 250).length +
            Number((age ?? 0) >= 250),
          regressions,
          pending: pending.size,
          oldest: head && at - head.at,
          ack: lastReply?.elapsed,
          ackAge: lastReply && at - lastReply.at,
          ack95: p95(successful.map((a) => a.elapsed)),
          accepted: successful.length,
          rejected: ack.length - successful.length,
        };
      },
    };
  }
  return {
    read: () => active?.read(),
    intent<T>(c: object, send: () => Promise<T>) {
      return active?.connection === c ? active.intent(send) : send();
    },
    bind(c: DbConnection, source: Source, target: string | undefined) {
      const current = session(c, source, () => {
        for (const row of c.db.ownSimulationStats?.iter() ?? []) return row;
      });
      active = current;
      const remove =
        source === "eva"
          ? listen(c.db.ownEvaBody, (row) => {
              if (row.characterId === target) current.receive(row.serverTick);
            })
          : source === "passenger"
            ? listen(c.db.visibleShipMotion, (row) => {
                if (row.shipId === target) current.receive(row.serverTick);
              })
            : listen(c.db.ownShips, (row) => {
                if (row.id === target) current.receive(row.tick);
              });
      return () => {
        remove();
        if (active === current) active = undefined;
      };
    },
  };
}

export function useNetworkDiagnostics(
  connection: DbConnection | null,
  character: string | undefined,
  source: Source,
  shipId: string | undefined,
  enabled: boolean,
) {
  const monitor = useMemo(
    () => createNetworkMonitor(() => performance.now()),
    [],
  );
  useEffect(() => {
    if (enabled && connection && character)
      return monitor.bind(
        connection,
        source,
        source === "eva" ? character : shipId,
      );
  }, [connection, character, source, shipId, enabled, monitor]);
  return monitor;
}
