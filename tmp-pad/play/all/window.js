const OWN = "fed.s.wren-plan";
const { spawn } = await import("node:child_process"), { writeFileSync: wf } = await import("node:fs");
await ev(`(() => { window.meC = () => [...conn.db.ownCharacters.iter()][0]; window.shipNow = () => conn.db.visibleShipMotion.shipId.find(meC().shipId); })()`);
await size(1120, 560);
const ship = (await J("meC()")).shipId; op("move", ship, 0, -3000, 0); op("to-helm", me, OWN); await sleep(2500);
const foes = {}, start = async (name, prefab, x, y, h) => { const f = "/tmp/foe-" + name; wf(f, "{}");
  const p = spawn("npx", ["tsx", "__REPO__/tmp-pad/play/op.mts", "foe2", f, x, y, h, prefab, name].map(String), { stdio: ["ignore", "pipe", "pipe"] }), one = foes[name] = { p, x, y, h, prefab, ship: "", order: (o) => wf(f, JSON.stringify(o)) };
  const told = (d) => { const t = String(d).trim(); say(name, t.slice(0, 300)); const k = /FOE READY \S+ (\S+)/.exec(t); if (k) one.ship = k[1]; }; p.stdout.on("data", told); p.stderr.on("data", told);
  for (let i = 0; i < 260 && !one.ship; i++) await sleep(1000); return one; };
const sit = async () => { for (let i = 0; i < 6; i++) { if ((await J("[...conn.db.ownAuthoredFlights.iter()].map(f=>f.seatState)")).includes("seated")) break; op("to-helm", me, OWN); await sleep(900); await key("KeyE", 80); await sleep(3000); } say("seat", JSON.stringify(await J("[...conn.db.ownAuthoredFlights.iter()].map(f=>f.seatState)"))); };
await ev(`(() => { let seq = 10n ** 12n; const said = new Set(), no = (e) => { const w = String(e).slice(0, 90); if (!said.has(w)) { said.add(w); console.error("fly " + w); } }; window.fly = null;
  setInterval(() => { const f = window.fly; if (f) conn.reducers.setIntent({ throttle: f[0], turn: f[1], dx: 0, dy: 0, sprint: false, sequence: ++seq }).catch(no); }, 50);
  // What burns in each picture: every mesh of flames, how many, whether it is really drawn, and whether its box holds the nozzles.
  window.flameLog = []; window.__flames = () => { const s = window.__scene; if (!s) return []; const act = s.getActiveMeshes(), drawn = new Set(act.data.slice(0, act.length));
    return s.meshes.filter((m) => /^(ship-exhaust|fleet-flames)/.test(m.name) && m.isEnabled()).map((m) => { let top = m, id = ""; while (top) { if (/remote-ship/.test(top.name) && !id) id = top.name.slice(12, 16); top = top.parent; }
      const b = m.getBoundingInfo().boundingBox, w = m.getWorldMatrix(), t = w.getTranslation(), V = t.constructor, d = m._thinInstanceDataStorage.matrixData; let out = 0;
      for (let i = 0; i < m.thinInstanceCount; i++) { const q = V.TransformCoordinates(new V(d[i * 16 + 12], d[i * 16 + 13], d[i * 16 + 14]), w); if (!b.intersectsPoint(q)) out++; }
      return [id || "", m.name, m.thinInstanceCount, drawn.has(m) ? "DRAWN" : m.isInFrustum(s.frustumPlanes) ? "MISSING" : "off-picture", out ? "OUT" + out : "in", Math.round(t.x), Math.round(t.z)]; }); };
  const shot = window.__shot; window.__shot = (c) => { shot(c); if (__slow.on) { const v = Math.round(__slow.v); if (!window.lastFl || v - window.lastFl >= 480) { window.lastFl = v; const o = shipNow(); flameLog.push([v, [o.x, o.y, o.heading].map((n) => +n.toFixed(1)), ...[...conn.db.visibleShipMotion.iter()].filter((m) => m.shipId !== o.shipId).map((m) => [m.shipId.slice(0, 4), +(m.x - o.x).toFixed(0), +(m.y - o.y).toFixed(0), +m.heading.toFixed(2)]), "|", ...__flames()]); } } }; })()`);
const fly = (t, r = 0) => ev(`window.fly = [${t}, ${r}]`);
const told = async (name) => { for (const l of await J("window.flameLog.splice(0)")) say("FL", name, JSON.stringify(l)); };
const B = await start("Second", "fed.m.wayfarer-plan", 30, -3012, 0);
const dist = () => J(`(() => { const m = conn.db.visibleShipMotion.shipId.find("${B.ship}"), o = shipNow(); return m ? Math.hypot(m.x - o.x, m.y - o.y) : 1e9; })()`);
await sit(); await draw3d(true); await sleep(1500); await key("Tab", 80); await sleep(8000);
// Where the second ship is on the screen: middle of all that is drawn of it.
const spot = () => J(`(() => { const s = __scene, r = s.getEngine().getRenderingCanvas().getBoundingClientRect(), n = s.transformNodes.concat(s.meshes).find((t) => t.name.includes("${B.ship}") && t.isEnabled());
  if (!n) return null; let m = n; const own = s.meshes.filter((x) => x.isEnabled() && x.isVisible && x.getTotalVertices() > 500 && (() => { for (let t = x; t; t = t.parent) if (t === n) return true; return false; })());
  const big = own.sort((a, b) => b.getTotalVertices() - a.getTotalVertices())[0]; const c = (big || n).getAbsolutePosition(), V = c.constructor, p = V.TransformCoordinates(c, s.getTransformMatrix());
  return [r.left + (p.x / 2 + .5) * r.width, r.top + (.5 - p.y / 2) * r.height, n.name, big && big.name]; })()`);
let open = false;
for (const [dx, dy] of [[0, 0], [0, 25], [0, -30], [15, 0], [-15, 40]]) { const p = await spot(); say("ship on screen", JSON.stringify(p)); const x = (p ? p[0] : 715) + dx, y = (p ? p[1] : 345) + dy; await mouse(x, y); await sleep(2500);
  if ((await hits()).some((h) => h.id === "target-more")) { open = true; break; } }
if (!open) { await mouse(715, 345); await sleep(3000); }
await click("target-more"); await sleep(6000); await ids();
await shot("chosen");
// Whose parts the window of the target draws.
const whose = async (n) => say("WHOSE", n, JSON.stringify(await J(`(() => { const t = __scene.customRenderTargets.find((t) => t.name === "target-view"); if (!t) return "no window"; const c = {}; for (const m of t.renderList || []) { let id = "none"; for (let p = m; p; p = p.parent) if (p.metadata?.remoteShipId) { id = p.metadata.remoteShipId.slice(0, 4); break; } else if (/^(prefab-ship|own-ship|ship-root)/.test(p.name)) { id = "own:" + p.name.slice(0, 20); break; } const k = id + (id === "none" ? ":" + m.name.replace(/[0-9a-f-]{8,}/g, "#").slice(0, 24) : ""); c[k] = (c[k] || 0) + 1; } return c; })()`)), "target", B.ship.slice(0, 4));
const wreck = async (n) => say("WRECK", n, JSON.stringify(await J(`(() => { const s = __scene, a = s.getActiveMeshes(), d = new Set(a.data.slice(0, a.length)); const c = {}; for (const m of s.meshes) { let on = false; for (let p = m; p; p = p.parent) if (p.name.includes("${B.ship}")) { on = true; break; } if (!on) continue; const k = (m.name.startsWith("wreck-parts") ? m.name : m.name.includes("torn") ? "torn (single)" : "rest"); const e = (c[k] ??= [0, 0, 0]); e[0]++; if (m.isEnabled() && m.isVisible) e[1]++; if (d.has(m)) e[2]++; } return c; })()`)));
const list = async (n) => say("LIST", n, JSON.stringify(await J(`(() => { const t = __scene.customRenderTargets.find((t) => t.name === "target-view"); const on = (m) => [m.name.replace(/[0-9a-f-]{8,}/g, "#").slice(0, 40), m.isEnabled() ? 1 : 0, m.isVisible ? 1 : 0, +m.visibility.toFixed(2), m.getTotalIndices() / 3, m.subMeshes?.length, m.material?.isReady?.(m) ? 1 : 0, m.isReady(true) ? 1 : 0]; const all = __scene.meshes.filter((m) => { for (let p = m; p; p = p.parent) if (p.name.includes("${B.ship}")) return true; return false; }).filter((m) => m.isEnabled()); const inList = new Set(t ? t.renderList : []); return { window: (t ? t.renderList : []).map(on).sort((a, b) => b[4] - a[4]).slice(0, 14), left: all.filter((m) => !inList.has(m)).map(on).sort((a, b) => b[4] - a[4]).slice(0, 14), n: [inList.size, all.length] }; })()`)));
const o = await J("shipNow()"); op("move", B.ship, o.x + 26, o.y - 8, 0.5); await sleep(3000);
const wheel = async (n, d) => { for (let i = 0; i < n; i++) { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 480, y: 300, deltaX: 0, deltaY: d }); await sleep(250); } };
await wheel(4, -240); await sleep(6000); await list("whole-close"); await shot("whole-close"); await wheel(4, 240); await sleep(8000);
op("hurt", B.ship, B.prefab, "reactor", 0); op("lose", B.ship, "gun"); say("LOST"); await sleep(25000); await shot("lost-usual"); await list("lost-usual");
await wheel(4, -240); for (const [n, s] of [["close-05", 5], ["close-15", 10], ["close-40", 25]]) { await sleep(s * 1000); await shot(n); await wreck(n); await list(n); }
await wheel(4, 240); await sleep(8000); await shot("usual-again");
B.order({ end: true }); await sleep(500); B.p.kill(); wf("__REPO__/tmp-pad/play/cmd/stop", "");
