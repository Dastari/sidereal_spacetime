const { spawn } = await import("node:child_process"), { openSync, readFileSync, writeFileSync } = await import("node:fs");
const P = process.cwd() + "/tmp-pad/play", logFile = P + "/guest.log", fd = openSync(logFile, "a");
spawn("npx", ["tsx", P + "/op.mts", "guest", P + "/guest-go"], { stdio: ["ignore", fd, fd], env: process.env, detached: true }).unref();
const told = async (what, s = 240) => { for (const end = Date.now() + s * 1000; ; await sleep(400)) { const t = readFileSync(logFile, "utf8"); if (t.includes(what)) { say("guest:", what); return true; } if (Date.now() > end) { say("NOT guest:", what, t.slice(-600)); return false; } } };
await ev(`(() => {
  window.go = async (points) => { let seq = BigInt(Date.now()) * 1000n, err = ""; const floor = meC().shipId;
    await conn.reducers.setWalkFloor({ floorId: floor }).catch((x) => (err = String(x)));
    for (const [x, y] of points) for (let i = 0; ; i++) { const m = meC(), dx = x - m.localX, dy = y - m.localY, d = Math.hypot(dx, dy); if (d < 0.4) break; if (i > 500 || m.shipId !== floor) return "stuck " + m.localX.toFixed(1) + "," + m.localY.toFixed(1) + " to " + x + "," + y + " " + err; const k = Math.min(1, d / 1.2) / d; await conn.reducers.setIntent({ sequence: seq++, throttle: 0, turn: 0, dx: dx * k, dy: dy * k, sprint: false }).catch((x) => (err = String(x))); await new Promise((r) => setTimeout(r, 50)); }
    await conn.reducers.setIntent({ sequence: seq++, throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false }).catch(() => {}); return "there " + err; };
})()`);
const G = (p) => ev(`go(${JSON.stringify(p)})`), look = async (n, ms = 7000) => { await draw3d(true); await sleep(ms); await shot(n); await draw3d(false); await sleep(400); };
const y = (await J("meC()")).localY;
say("round the ship", await G([[50, y], [50, 15], [47, 15]])); await look("d00-at-the-lock-inside");
say("out", await G([[47, 23], [45.5, 23]])); await look("d01-lock-alone"); await ids();
await told("guest at the lock"); await sleep(1500); await see(/hangar/); await look("d02-lock-guest");
const inId = (await hits()).find((h) => /^hangar-in-/.test(h.id))?.id; say("button", inId);
if (inId) await click(inId); await wait("the guest is listed", (h) => h.some((x) => /^hangar-out-/.test(x.id)), 20); await see(/hangar/); await look("d03-let-in", 3000);
await told("guest inside"); say("in again", await G([[47, 23], [47, 15], [47.5, 12]])); await look("d04-both-inside", 9000);
say("crew", JSON.stringify(await J("[...conn.db.currentInteriorCrew.iter()].map((c) => [c.name, c.deckId])")));
