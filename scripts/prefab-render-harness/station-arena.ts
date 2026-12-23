/**
 * The station arena in the game's own renderer and windows, playing a fight again that
 * `scripts/drone-smoke.ts <file>` recorded on a private server. No database and no sign-in:
 * the page puts the recorded rows where the client puts live ones and steps time evenly.
 * Driven by weapon-feel-capture.mjs --page station-arena through window.__feel.
 */
const q = new URLSearchParams(location.search);
let clock = 1000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}
const paint = (blob: Blob, clip: string, n: number) =>
  fetch(`/frame/${clip}/${n}`, { method: "POST", body: blob });

interface Recording {
  self: string;
  order: Record<string, unknown>;
  worn: { definitionId: string; equipmentSlot: string }[];
  frames: {
    t: number;
    at: [number, number];
    health: number;
    combat?: { weaponDefinitionId: string; magazine: number };
    drones: import("@sidereal/render/station-drones").SceneDrone[];
    actions: Parameters<
      typeof import("../../apps/client/src/crewmates").combatActionsFromView
    >[0] extends Iterable<infer Row>
      ? Row[]
      : never;
    board?: { scores: { own: boolean }[]; deaths: unknown[]; standing: number };
  }[];
}
/** A press on a control of a window, at a moment of the clip. */
interface Press {
  at: number;
  id: string;
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { CanvasUI } = await import("../../packages/canvas-ui/src/toolkit");
  const { sceneSurface } =
    await import("../../packages/canvas-ui/src/scene-surface");
  const { drawText } =
    await import("../../packages/canvas-ui/src/kit/display/text");
  const { drawStationWayNotice } =
    await import("../../packages/canvas-ui/src/station-lift");
  const { SceneInstrumentation } =
    await import("@babylonjs/core/Instrumentation/sceneInstrumentation");
  const { openDroneService } =
    await import("../../apps/client/src/station-arena");
  const { combatActionsFromView } =
    await import("../../apps/client/src/crewmates");
  const { characterEquipmentFromInventory, inventoryDefinition } =
    await import("@sidereal/content/inventory");
  const { KEYSTONE_PLAN } = await import("@sidereal/content/station-plan");
  const { stationDeckId, stationStructure } =
    await import("@sidereal/sim/station-structure");
  const { DRONE_TYPES } = await import("@sidereal/sim/drones");
  type State = import("@sidereal/render").SceneState;

  const rec: Recording = JSON.parse(
    await (await fetch("/data/recording.json")).text(),
    (_k, v) => (v && typeof v === "object" && "big" in v ? BigInt(v.big) : v),
  );
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = Number(q.get("w") ?? 1280);
  canvas.height = Number(q.get("h") ?? 720);
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px;display:block`;
  const pump = setInterval(() => tick(16), 4);

  let zooming = false;
  const deck = 2,
    station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    elevation = station.decks.get(deck)!.elevationM;
  let ui: InstanceType<typeof CanvasUI> | undefined,
    counts: InstanceType<typeof SceneInstrumentation> | undefined,
    failed = "";
  const world = await createWorld(canvas, () => {}, {
    station: {
      id: "arena-review",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    },
    blocksCameraInput: () => !zooming,
    onLoadError: (m) => (failed = m),
    onScene: (scene) => {
      ui = new CanvasUI(canvas, sceneSurface(scene));
      counts = new SceneInstrumentation(scene);
    },
  });
  if (failed) throw Error(failed);

  const frameAt = (t: number) => {
    let i = rec.frames.findIndex((f) => f.t > t);
    if (i < 0) i = rec.frames.length;
    return rec.frames[Math.max(0, i - 1)]!;
  };
  let row = rec.frames[0]!,
    windowOn = false,
    caption = "",
    warning: "warned" | "answered" | undefined,
    pointer: { x: number; y: number; press: number } | undefined;
  const sent: unknown[] = [];
  const table = <T>(rows: () => T[]) => ({ iter: () => rows().values() });
  const connection = {
    isActive: true,
    db: {
      arenaBoard: table(() =>
        row.board
          ? [row.board]
          : [
              {
                usable: true,
                standing: 0,
                room: 20,
                wave: 0,
                endlessAmmo: false,
                scores: [],
                deaths: [],
              },
            ],
      ),
    },
    reducers: {
      spawnDrones: async (order: unknown) => void sent.push(order),
      clearDrones: async () => {},
      setArenaAmmo: async () => {},
    },
  };
  const open = (page: "setup" | "board") =>
    openDroneService(
      connection as never,
      () => (windowOn = false),
      () => ui!.invalidate(),
      page,
    );
  let service = open("setup");
  ui!.draw = () => {
    if (windowOn) service.display.draw(ui!);
    if (caption)
      drawText(ui!, caption, 16, ui!.height - 30, {
        size: 15,
        width: ui!.width - 32,
      });
    if (warning)
      drawStationWayNotice(
        ui!,
        { x: ui!.width / 2 - 150, y: ui!.height * 0.24, w: 300, h: 58 },
        { kind: "watch", stage: warning },
      );
    if (!pointer) return;
    const c = ui!.ctx,
      { x, y, press } = pointer;
    c.save();
    c.fillStyle = "#fff";
    c.strokeStyle = "#0b1020";
    c.lineWidth = 1.5;
    c.beginPath();
    for (const [px, py] of [
      [0, 0],
      [0, 17],
      [4.5, 13],
      [7.5, 19.5],
      [10, 18.4],
      [7.2, 12],
      [12.5, 12],
    ])
      c.lineTo(x + px!, y + py!);
    c.closePath();
    c.fill();
    c.stroke();
    if (press > 0) {
      c.beginPath();
      c.arc(x, y, 8 + 14 * (1 - press), 0, 7);
      c.globalAlpha = press;
      c.strokeStyle = "#fff";
      c.stroke();
    }
    c.restore();
  };

  const look = {
    bodyType: "male",
    weapon: "none",
    equippedComponents: characterEquipmentFromInventory(rec.worn as never),
  } as never;
  const deckId = stationDeckId("arena-review", deck);
  let aim = 1.5;
  /** What the client hands the renderer, from one recorded moment. */
  function sceneOf(f: Recording["frames"][number], extra: Partial<State> = {}) {
    const mine = f.drones.filter((d) => d.intent !== "dead"),
      own = f.actions.find((a) => a.characterId === rec.self);
    const near = mine.sort(
      (a, b) =>
        Math.hypot(a.x - f.at[0], a.y - f.at[1]) -
        Math.hypot(b.x - f.at[0], b.y - f.at[1]),
    )[0];
    if (near) aim = Math.atan2(near.x - f.at[0], near.y - f.at[1]);
    const weapon = f.combat && inventoryDefinition(f.combat.weaponDefinitionId);
    return {
      heading: 0,
      x: 0,
      y: 0,
      localX: f.at[0],
      localY: f.at[1],
      interior: true,
      inspect: false,
      grid: false,
      constructionDeckId: deckId,
      constructionSupportElevation: elevation,
      selfCharacterId: rec.self,
      crewAppearance: look,
      heldItem: weapon?.crewItemId ?? null,
      combat: {
        drawn: mine.length > 0,
        active: mine.length > 0,
        angle: aim,
        range: 30,
        itemId: f.combat?.weaponDefinitionId,
        shotSequence: own?.shotSequence,
      },
      combatActions: combatActionsFromView(f.actions),
      drones: f.drones,
      arenaBoard: f.board as State["arenaBoard"],
      ...extra,
    } as State;
  }
  world.update(sceneOf(row));

  /** The player's wheel. 1 is the view a station opens with. */
  function zoomTo(part: number) {
    zooming = true;
    for (let left = Math.log(part) * 1000; Math.abs(left) > 1;) {
      const deltaY = Math.max(-300, Math.min(300, left));
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      left -= deltaY;
    }
    zooming = false;
  }
  async function shoot(clip: string, n: number) {
    const blob = await new Promise<Blob>((r) =>
      canvas.toBlob((b) => r(b!), "image/jpeg", 0.92),
    );
    await paint(blob, clip, n);
  }
  /** Textures and shaders arrive in real time while the clock runs. */
  /** At least this long and this many frames: a busy machine draws only a few a second. */
  async function settle(ms: number, frames = 0) {
    const end = Date.now() + ms;
    for (let n = 0; n < frames || Date.now() < end; n++) {
      tick(16);
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  const events = { sent, errors: [] as string[] };
  const api = {
    events,
    /** `take`: recorded milliseconds [from, to]; `lead`: seconds at the console first. */
    async play(
      clip: string,
      take: {
        lead: number;
        to: number;
        presses: Press[];
        close: number;
        zoom?: number;
      },
      _mode: string,
      options: { every?: number; from?: number; until?: number } = {},
    ) {
      clearInterval(pump);
      const every = options.every ?? 2,
        total = take.lead + take.to / 1000,
        first = options.from ?? 0,
        last = Math.min(total, options.until ?? total),
        step = every / 60;
      const start = Math.max(0, Math.round(first / step) - 40),
        spawnAt = take.presses.at(-1)!.at;
      let shot = 0,
        boardOpen = false;
      row = frameAt((start * step - take.lead) * 1000);
      world.update(sceneOf(row));
      windowOn = start * step < take.close;
      zoomTo(take.zoom ?? 1);
      await settle(6000);
      for (let i = start; i * step < last; i++) {
        const t = i * step;
        row = frameAt((t - take.lead) * 1000);
        windowOn = t > 0.6 && t < take.close;
        if (t >= total - 2.6) {
          if (!boardOpen) service = open("board");
          boardOpen = windowOn = true;
        }
        const next = take.presses.find((p) => p.at + 0.25 > t),
          before = take.presses.filter((p) => p.at + 0.25 <= t).at(-1);
        const middle = (id?: string) => {
          const hit = ui!.hits.find((h) => h.id === id)?.rect;
          return hit && { x: hit.x + hit.w / 2, y: hit.y + hit.h / 2 };
        };
        const to = middle(next?.id),
          from = middle(before?.id) ?? {
            x: canvas.width * 0.6,
            y: canvas.height * 0.7,
          };
        pointer = undefined;
        if (to && next && t < take.close) {
          const began = before ? before.at + 0.25 : 0.6,
            k = Math.min(1, Math.max(0, (t - began) / (next.at - began))),
            e = k * k * (3 - 2 * k);
          pointer = {
            x: from.x + (to.x - from.x) * e,
            y: from.y + (to.y - from.y) * e,
            press: t >= next.at ? 1 - (t - next.at) / 0.25 : 0,
          };
          const due = t >= next.at && t - step < next.at;
          for (const type of [
            "pointermove",
            ...(due ? ["pointerdown", "pointerup"] : []),
          ])
            canvas.dispatchEvent(
              new PointerEvent(type, {
                clientX: pointer.x,
                clientY: pointer.y,
                bubbles: true,
                button: type === "pointermove" ? -1 : 0,
                buttons: type === "pointerdown" ? 1 : 0,
                pointerId: 1,
                pointerType: "mouse",
              }),
            );
        }
        caption =
          t < spawnAt || t >= take.close
            ? "Test page. A real fight on a private server, played again."
            : "";
        ui!.invalidate();
        world.update(sceneOf(row));
        tick(step * 1000);
        if (t < first) continue;
        await shoot(clip, shot++);
      }
      return { frames: shot, draws: counts!.drawCallsCounter.current };
    },
    /** The five types in a row at the arena's floor, one picture for each light. */
    async stills(
      clip: string,
      take: {
        intents: string[];
        health?: number;
        zoom?: number;
        /** Stand here instead, alone, with the numbers of the finished fight. */
        board?: [number, number];
      },
    ) {
      clearInterval(pump);
      zoomTo(take.zoom ?? 1);
      const y = 12.5,
        out: unknown[] = [];
      for (const [n, intent] of take.intents.entries()) {
        row = {
          ...(take.board ? rec.frames.at(-1)! : rec.frames[0]!),
          at: take.board ?? [147, y - 2.5],
          drones: (take.board ? [] : DRONE_TYPES).map((droneType, i) => ({
            id: `d${i}`,
            droneType,
            deck,
            x: 141 + i * 3,
            y,
            yaw: 2.6,
            aim: 2.6,
            ducked: false,
            intent,
            health: take.health ?? 100,
            maxHealth: 100,
            guard: 1,
            shotSequence: 0,
            hitSequence: 0,
            raysJson: "[]",
          })),
        } as never;
        const began = clock + 16;
        world.update(sceneOf(row, { combat: undefined }));
        await settle(n ? 1500 : 6000);
        // The lit half of the slow blink, 400 ms long.
        for (tick(16); (clock - began) % 400 > 160;) tick(16);
        await shoot(clip, n);
        out.push({ intent, draws: counts!.drawCallsCounter.current });
      }
      return out;
    },
    /** The Watch on its round: one picture for each moment. */
    async patrol(
      clip: string,
      take: {
        zoom?: number;
        at: [number, number];
        moments: {
          drones: Partial<
            import("@sidereal/render/station-drones").SceneDrone
          >[];
          notice?: "warned" | "answered";
        }[];
      },
    ) {
      clearInterval(pump);
      zoomTo(take.zoom ?? 1);
      for (const [n, moment] of take.moments.entries()) {
        row = {
          ...rec.frames[0]!,
          at: take.at,
          drones: moment.drones.map((d, i) => ({
            id: `w${i}`,
            droneType: "trooper",
            deck,
            yaw: 0,
            aim: d.yaw ?? 0,
            ducked: false,
            intent: "calm",
            health: 100,
            maxHealth: 100,
            guard: 1,
            shotSequence: 0,
            hitSequence: 0,
            raysJson: "[]",
            paint: "security",
            signal: "patrol",
            ...d,
          })),
        } as never;
        warning = moment.notice;
        ui!.invalidate();
        world.update(sceneOf(row));
        await settle(n ? 1500 : 6000, n ? 10 : 60);
        await shoot(clip, n);
      }
      warning = undefined;
      return { draws: counts!.drawCallsCounter.current };
    },
    /** One body and a cover: it walks, ducks, aims and goes over, all from a list of steps. */
    async cover(
      clip: string,
      take: {
        zoom?: number;
        caption?: string;
        /** A ready made outfit by name, and the weapon in the hands. */
        set: string;
        weapon?: string;
        from: [number, number];
        steps: (
          | { go: [number, number]; pace?: "walk" | "sprint" | "crouch" }
          | { wait: number; crouched?: boolean; aim?: number }
          | { over: "climb" | "leap"; bearing: number }
        )[];
      },
      _mode: string,
      options: { every?: number; settleMs?: number; hz?: number } = {},
    ) {
      clearInterval(pump);
      const { CHARACTER_COMPONENT_SETS } =
        await import("@sidereal/content/character-components");
      const { SPRINT_SPEED_MPS, WALK_SPEED_MPS } =
        await import("@sidereal/sim");
      const { vaultSeconds } = await import("@sidereal/sim/vault");
      const { findVault } = await import("@sidereal/sim/cover");
      const { stationDeckFrame } = await import("@sidereal/sim/station-walk");
      // The same solid things and the same question as in the game.
      const solid = stationDeckFrame(station, "arena-review", deck, {
        doors: new Set(),
      })!;
      // A couch is one box in the data so far; a seat and a back follow its shape.
      const { KEYSTONE_FURNISH } =
        await import("@sidereal/content/station-furnish");
      const couches = Object.entries(KEYSTONE_FURNISH.rooms).flatMap(
        ([room, rows]) =>
          rows.flatMap(([piece, x, y, , turn]) =>
            /^(seat\.row\.[23]|booth\.seat)$/.test(piece)
              ? (KEYSTONE_FURNISH.blockers[room] ?? []).flatMap((b, i) =>
                  Math.hypot(b[0] - x, b[1] - y) < 0.05
                    ? [{ id: `${room}:furnish:${i}`, turn }]
                    : [],
                )
              : [],
          ),
      );
      const shaped = {
        ...solid,
        obstacles: solid.obstacles.flatMap((o) => {
          const couch = couches.find(({ id }) => id === o.id);
          if (!couch) return [o];
          const a = (couch.turn * Math.PI) / 180,
            back = [-Math.sin(a), Math.cos(a)] as const,
            along = o.vertices.map(([x, y]) => x * back[0] + y * back[1]),
            least = Math.min(...along),
            // The back is the last 0.34 m.
            cut = Math.max(...along) - 0.34,
            part = (id: string, topM: number, to: (d: number) => number) => ({
              ...o,
              id,
              topM,
              vertices: o.vertices.map(([x, y], i): [number, number] => {
                const by = to(along[i]!) - along[i]!;
                return [x + back[0] * by, y + back[1] * by];
              }),
            });
          return [
            part(o.id, 0.31, (d) => Math.min(d, cut)),
            part(`${o.id}:back`, o.topM!, (d) => (d <= least + 0.01 ? cut : d)),
          ];
        }),
      };
      zoomTo(take.zoom ?? 1);
      caption = take.caption ?? "";
      ui!.invalidate();
      const every = options.every ?? 4,
        pace = { walk: WALK_SPEED_MPS, sprint: SPRINT_SPEED_MPS, crouch: 2.9 },
        // A slow machine draws half as many frames; the shown ones stay evenly spaced.
        hz = options.hz ?? 60;
      let at = [...take.from] as [number, number],
        crouched = false,
        aiming: number | undefined,
        sprinting = false,
        accepted: State["vault"],
        time = 0,
        shot = 0;
      const step = async (still = false) => {
        row = { ...rec.frames[0]!, at: [...at], drones: [], actions: [] };
        world.update({
          ...sceneOf(row),
          crewAppearance: {
            bodyType: "male",
            weapon: "none",
            equippedComponents: CHARACTER_COMPONENT_SETS[take.set],
          } as never,
          heldItem: take.weapon ?? null,
          combat: {
            drawn: !!take.weapon,
            active: aiming !== undefined,
            angle: aiming ?? 0,
            range: 30,
          } as State["combat"],
          crouched,
          sprinting,
          vault: accepted,
        });
        tick(1000 / hz);
        if (!still && time++ % every === 0) await shoot(clip, shot++);
      };
      const end = Date.now() + (options.settleMs ?? 8000);
      while (Date.now() < end) {
        await step(true);
        await new Promise((r) => setTimeout(r, 5));
      }
      for (const s of take.steps) {
        sprinting = false;
        if ("go" in s) {
          crouched = s.pace === "crouch";
          sprinting = s.pace === "sprint";
          const speed = pace[s.pace ?? "walk"] / hz;
          for (let left = 1; left > 0;) {
            const dx = s.go[0] - at[0],
              dy = s.go[1] - at[1];
            left = Math.hypot(dx, dy);
            const k = Math.min(1, speed / (left || 1));
            at = [at[0] + dx * k, at[1] + dy * k];
            left -= speed;
            await step();
          }
        } else if ("wait" in s) {
          crouched = !!s.crouched;
          aiming = s.aim;
          for (let i = 0; i < s.wait * hz; i++) await step();
          aiming = undefined;
        } else {
          crouched = false;
          const over = findVault(
            shaped,
            { x: at[0], y: at[1] },
            (s.bearing * Math.PI) / 180,
            s.over === "leap",
          );
          if (!over || over.quick !== (s.over === "leap"))
            throw new Error(`${clip}: no ${s.over} from ${at.join(", ")}`);
          world.beginVault(over);
          const frames = Math.ceil(vaultSeconds(over) * hz);
          for (let i = 0; i < frames; i++) {
            // The server's answer, a tenth of a second later.
            if (i === Math.round(hz / 10)) {
              accepted = { at: BigInt(time + 1), over };
              at = [over.toX, over.toY];
            }
            await step();
          }
        }
      }
      return { frames: shot, draws: counts!.drawCallsCounter.current };
    },
    ids: () => (ui!.invalidate(), tick(16), ui!.hits.map((h) => h.id)),
    show: (page: "setup" | "board") => {
      service = open(page);
      windowOn = true;
    },
  };
  Object.assign(window, { __feel: api, __ready: true });
}
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
