/** Private scene for crew_pair.py. A dead pass stays subscribed even after its replacement arrives. */
import assert from "node:assert/strict";
import type { DbConnection } from "../packages/net/src/generated";

export async function checkRoom(
  reader: DbConnection,
  departing: DbConnection,
  ids: string[],
  probe: (phase: string) => void,
  wait: (ok: () => boolean, what: string) => Promise<void>,
) {
  const { db } = reader,
    frames: Record<string, unknown> = {};
  const pass = () => [...db.ownCrewPass.iter()][0]?.pass;
  let listening: string | undefined;
  const listen = async () => {
    const key = pass();
    assert(key);
    if (key === listening) return;
    listening = key;
    let ready = false;
    reader
      .subscriptionBuilder()
      .onApplied(() => {
        ready = true;
      })
      .onError(() => {
        throw Error("Room subscription failed");
      })
      .subscribe(
        "SELECT * FROM room_crew('" + key.replaceAll("'", "''") + "')",
      );
    await wait(() => ready, "shared positions");
    await reader.reducers.sayCrewReady({ pass: key });
    assert(db.roomCrew.count() > 0n);
    assert.equal(db.currentInteriorCrew.count(), 0n);
  };
  // Actor and visit UUIDs differ between disposable worlds. Preserve the
  // mapping for each visit and compare every other field.
  const visits = new Map<number, string>();
  function snapshot() {
    const all = [...db.roomCrew.iter(), ...db.currentInteriorCrew.iter()];
    const rows = all
      .map(({ characterId, visitId, ...row }) => {
        const i = ids.indexOf(characterId);
        assert(i >= 0);
        if (!visits.has(i)) visits.set(i, visitId);
        assert.equal(visits.get(i), visitId);
        return { ...row, i };
      })
      .sort((a, b) => a.i - b.i);
    assert.equal(new Set(rows.map((r) => r.i)).size, rows.length);
    return rows;
  }
  await listen();
  let phase = "start";
  const capture = () => {
    const rows = snapshot();
    frames[phase] = rows;
    console.log(
      phase,
      rows.map((r) => r.i).join(","),
      Number(db.roomCrew.count()),
      "shared",
    );
    if (phase === "open") assert(rows.some((r) => r.i === 13));
    else assert(!rows.some((r) => r.i === 13));
    // Number 13 used to have a separate pass. Even if we lose our pass
    // with them, the personal list must take over in this very commit.
    if (phase === "edge") {
      assert(!rows.some((r) => r.i === 12));
      assert.equal(rows.length, 12);
      if (pass() !== listening) assert.equal(db.roomCrew.count(), 0n);
    }
    if (phase === "death") assert(rows.find((r) => r.i === 2)?.dead);
    if (phase === "leave") assert(!rows.some((r) => r.i === 1));
    if (["leave", "respawn", "revoke", "logout"].includes(phase))
      assert.equal(db.roomCrew.count(), 0n, phase);
    if (phase === "start") assert.equal(rows.length, 13);
    assert(rows.some((r) => r.i === 0));
  };
  capture();
  db.ownCharacterWallet.onUpdate(capture);
  for (phase of [
    "open",
    "shut",
    "edge",
    "leave",
    "death",
    "respawn",
    "revoke",
    "restore",
  ]) {
    probe(phase);
    await wait(() => !!frames[phase], phase);
    if (["edge", "leave", "respawn", "restore"].includes(phase)) await listen();
  }
  db.ownCharacterWallet.removeOnUpdate(capture);
  phase = "logout";
  db.ownCrewPass.onDelete(capture);
  departing.disconnect();
  await wait(() => !!frames[phase], phase);
  db.ownCrewPass.removeOnDelete(capture);
  return frames;
}
