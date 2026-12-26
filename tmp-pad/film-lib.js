// The shots of the film. `PART` is set in front of this file: which shot, from which frame to which.
const F = (js) => ev(js), set = (o) => F(`__film.set(${JSON.stringify(o)})`);
const P = await F("({x:__film.pose.x,y:__film.pose.y,h:__film.pose.heading})");
const OUT = await F("__info.half.out"), at = (dx = 0) => ({ x: P.x - OUT[0] * dx, y: P.y - OUT[1] * dx, heading: P.h, vx: 0, vy: 0 });
const built = `(() => { const r = __scene.getTransformNodeByName("station-exterior:${PART.st ?? "keystone"}"); return r && r.isEnabled() ? r.getChildMeshes().filter((m) => m.isEnabled()).length : 0; })()`;
const mix = (a, b, t) => a + (b - a) * t, clamp = (t) => Math.max(0, Math.min(1, t)), ease = (t) => t * t * (3 - 2 * t);
const FPS = PART.fps ?? 30, S = PART.shot;
// Every shot: how long, and what is where at a second of it.
const SHOTS = {
  still: { seconds: 1, station: !!PART.walker, at: () => ({ phase: PART.phase ?? "assigned", seconds: PART.since ?? 0, ship: at(-(PART.away ?? 0)), walker: PART.walker, others: PART.others, inside: !!PART.walker, shot: PART.view }) },
  // The new corner of the station from outside, the ship in front of its bay.
  outside: { seconds: 1, at: () => ({ phase: "assigned", seconds: 0, ship: at(-(PART.away ?? 45)), shot: { beta: PART.beta ?? 0.6, radius: PART.radius ?? 200, shift: PART.shift } }) },
  // Fly in, taken, down, hatch.
  land: { seconds: 21.5, at(t) {
    const dx = -40 * (1 - clamp(t / 5.5)) ** 1.8, before = -40 * (1 - clamp((t - 0.05) / 5.5)) ** 1.8,
      [phase, seconds] = t < 3 ? ["assigned", 0] : t < 5.5 ? ["clamping", t - 3] : t < 18.5 ? ["sinking", t - 5.5] : ["docked", t - 18.5],
      low = ease(clamp((t - 0.5) / 5));
    return { phase, seconds, ship: { ...at(dx), vx: (dx - before) / 0.05 }, thrust: { main: 0, retro: t < 5 ? 0.7 : 0 }, shot: { beta: mix(0.35, 0.8, low), radius: mix(PART.far ?? 96, PART.near ?? 66, low) } };
  } },
  // Stairs fold out, down them.
  stairs: { seconds: 5, station: true, at(t) {
    const down = clamp((t - 2) / 2.2);
    return { phase: "docked", seconds: 0.6 + t, ship: at(0), walker: STAIR(down * 5.5), shot: { beta: 0.95, radius: 34 } };
  } },
  // Through the lock into the passage, where somebody else walks.
  lock: { seconds: 7, station: true, at(t) {
    // They wait in the chamber until the inner door is shut and the outer one opens.
    const y = t < 3.1 ? Math.min(19.5, 14 + Math.max(0, t - 0.2) * 1.9) : Math.min(23, 19.5 + Math.max(0, t - 4.4) * 1.9), x = 47 + Math.max(0, t - 6.2) * 1.5;
    return { phase: "docked", seconds: 60 + t, ship: at(0), walker: { at: [x, y], deck: -1 }, others: [{ id: "two", at: [60 - t * 1.3, 24.4] }], shot: { beta: 0.95, radius: 30 } };
  } },
  // Up again and out.
  leave: { seconds: 9.5, at(t) {
    const rise = 7.5 + t, out = Math.max(0, t - 5.9), dx = -0.95 * out ** 2.6, before = -0.95 * Math.max(0, out - 0.05) ** 2.6;
    const [phase, seconds] = rise < 13 ? ["rising", rise] : ["departing", rise - 13], up = ease(clamp((t - 5) / 4));
    return { phase, seconds, ship: { ...at(dx), vx: (dx - before) / 0.05 }, thrust: { main: 0, retro: out ? 1 : 0 }, shot: { beta: mix(0.8, 0.45, up), radius: mix(66, 96, up) } };
  } },
};
const top = await F("__film.stairs.top"), n = await F("__info.n");
const STAIR = (m) => ({ at: [top[0] + n[0] * m, top[1] + n[1] * m], deck: -1 });
const shotNow = SHOTS[S], from = Math.round((PART.from ?? 0) * FPS), to = Math.round(Math.min(shotNow.seconds, PART.to ?? 99) * FPS);
const put = (f) => shotNow.at(f / FPS);
const first = put(from);
// The clock of the station is read from the newest stamp: one that is new, as in the game.
await set({ ...first, seconds: 0 }); await F("__film.settle(2, 1)");
if (shotNow.station) { await set({ ...first, inside: true, seconds: PART.since ?? 5 }); say("vessel", await F("__film.vessel('station')")); }
const hold = async (o) => { await set(o); await F("__film.settle(4, 30)"); };
for (let i = 0; i < 150; i++) { await hold(first); if (i > 8 && await F("__scene.isReady()") && (S === "stairs" ? await F("__scene.getActiveMeshes().length") > 100 : shotNow.station || first.phase === "docked" || await F(built) > 5)) break; }
if (PART.sweep) {
  // Shaders and rooms of the whole shot are ready before the first picture.
  for (let f = from; f < to; f += 12) { const o = put(f); await set({ ...o, thrust: undefined }); await F("__film.settle(2, 40)"); for (let k = 0; k < 60 && !(await F("__scene.isReady()")); k++) await F("__film.settle(2, 10)"); }
  for (let i = 0; i < 6; i++) await hold(first);
}
await F("__film.settle(4, 200)");
say("ready", await F("__scene.getActiveMeshes().length"), await F("__scene.isReady()"));
for (let i = 0; i < 20; i++) { await set(first); await F(`__film.frame(${1 / FPS})`); await sleep(5); }
const t0 = Date.now(), step = PART.step ?? 1;
for (let f = from; f < to; f++) {
  const { thrust, ...o } = put(f);
  await set(o); await F(`__film.frame(${1 / FPS}, ${JSON.stringify(thrust ?? { main: 0, retro: 0 })})`); await sleep(4);
  if ((f - from) % step === 0) await shot(`${PART.name ?? S}/${String(f).padStart(4, "0")}.jpg`, 95);
  if (shotNow.station && f % 5 === 0) say(f, JSON.stringify(o.walker?.at), await F("JSON.stringify(__film.doors().map((d) => [d.wayId, d.open, d.locked]))"));
}
if (PART.signs) say("signs", await F(`JSON.stringify(__scene.meshes.filter((m) => m.isEnabled() && m.isVisible && /sign|print|neon|panel/i.test(m.name + (m.material?.name ?? ""))).map((m) => { const b = m.getBoundingInfo().boundingBox; return [m.name, m.material?.name, b.minimumWorld.asArray().map((v) => +v.toFixed(1)), b.maximumWorld.asArray().map((v) => +v.toFixed(1)), m.isWorldMatrixFrozen]; }).slice(0, 60))`));
say(S, from, to, ((Date.now() - t0) / 1000 / (to - from)).toFixed(2) + " s a frame");
if (PART.debug) { say("docks", await F("JSON.stringify(__film.docks()?.landed ?? null)"));
  say("gear", await F(`JSON.stringify(__scene.meshes.filter((m) => m.metadata?.shipLanding).map((m) => ({ n: m.name, p: m.parent?.name, on: m.isEnabled(), own: m.isEnabled(false), vis: m.isVisible, v: m.visibility, ready: m.isReady(true), mat: m.material?.isReady(m), layer: m.layerMask, act: __scene.getActiveMeshes().data.slice(0, __scene.getActiveMeshes().length).includes(m), frozen: m.isWorldMatrixFrozen, inst: m.metadata, at: m.getAbsolutePosition().asArray(), lo: m.getBoundingInfo().boundingBox.minimumWorld.asArray(), hi: m.getBoundingInfo().boundingBox.maximumWorld.asArray(), pos: [...(m.getVerticesData("position") ?? [])].slice(0, 6), n0: (m.getVerticesData("position") ?? []).filter((v) => v).length })))`));
  say("cam", await F("__scene.activeCamera.layerMask")); }
