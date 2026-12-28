import "@babylonjs/loaders/glTF";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { technologyPieces } from "@sidereal/content/technology-art";
import { plainPartId } from "@sidereal/content/technology";
import { expect, it, vi } from "vitest";
import {
  PLASMA_LAMP,
  PLASMA_WARM,
  gunKitPiece,
  gunMuzzles,
  turretFor,
  loadGunKitPiece,
} from "../gun-kit";
import { launcherTubes } from "../loaded-tubes";
import { playback } from "../orbital-motion";
import { articulateParts } from "../orbital-parts";
import { shipGunMuzzles } from "../orbital-sockets";
import { fleetAsset } from "./fleet-test-assets";
import kit from "./orbital-kit.json";
import { fleetUrl } from "./fleet-components";
import { shipSystems } from "./orbital-systems";
import { gunLamps, repaintPlasmaLamp } from "./gun-lamps";

const mount = "mount:gun";
const models = technologyPieces.filter((p) =>
  gunKitPiece(p.id.replace(/^(far\.)?module\./, "")),
);
it("keeps the real sockets, moving assemblies, lamps and launcher openings in every gun pack", async () => {
  expect(models.length).toBeGreaterThanOrEqual(48);
  for (const p of models) {
    const id = p.id.replace(/^(far\.)?module\./, ""),
      plain = plainPartId(id);
    expect(gunKitPiece(id)).toBe(gunKitPiece(plain));
    expect(turretFor(id)).toBe(turretFor(plain));
    expect(gunMuzzles(id)).toEqual(gunMuzzles(plain));
    const raw = Buffer.from(await fleetAsset(fleetUrl(p.sha256)).arrayBuffer());
    const doc = JSON.parse(
      raw.subarray(20, 20 + raw.readUInt32LE(12)).toString(),
    );
    // Gun GLBs have tightly packed ushort indices and float3 normals. Even
    // on elbows and sloping plates every triangle has one flat normal.
    const bin = 28 + raw.readUInt32LE(12);
    for (const primitive of doc.meshes[0].primitives) {
      const indices = doc.accessors[primitive.indices],
        normals = doc.accessors[primitive.attributes.NORMAL];
      const indexBase = bin + doc.bufferViews[indices.bufferView].byteOffset;
      const normalBase = bin + doc.bufferViews[normals.bufferView].byteOffset;
      const normalAt = (i: number) =>
        normalBase + 12 * raw.readUInt16LE(indexBase + i * 2);
      let smooth = 0;
      for (let i = 0; i < indices.count; i += 3) {
        const a = normalAt(i),
          b = normalAt(i + 1),
          c = normalAt(i + 2);
        for (let k = 0; k < 12; k += 4) {
          const n = raw.readFloatLE(a + k);
          if (n !== raw.readFloatLE(b + k) || n !== raw.readFloatLE(c + k))
            smooth++;
        }
      }
      expect(smooth, p.id).toBe(0);
    }
    const names: string[] = doc.materials.map((m: { name: string }) => m.name);
    const joints = new Set(names.map((n) => n.split("~")[1]));
    expect(
      names.some((n) => n.startsWith("metal@tip")),
      id,
    ).toBe(true);
    expect(
      names.some((n) => n.startsWith("emit_")),
      id,
    ).toBe(true);
    expect(joints.has("casing0"), id).toBe(true);
    if (id.startsWith("torpedo-launcher.")) {
      for (const tag of ["load", "slideUp", "slideDown"])
        expect(joints.has(tag), id).toBe(true);
      continue;
    }
    expect(joints.has("yaw"), id).toBe(true);
    if (id.startsWith("missile-pod.")) {
      expect(launcherTubes(id)).toBe(launcherTubes(plain));
      expect(launcherTubes(id).length).toBeGreaterThan(0);
      expect(names).toContain("gun_mark@round~yaw");
      continue;
    }
    const rotor = id.startsWith("point-defense.");
    expect(joints.has(rotor ? "rotor0" : "recoil"), id).toBe(true);
    if (rotor) expect(joints.has("slewRadar")).toBe(true);
    if (id.startsWith("autocannon.")) expect(joints.has("feed")).toBe(true);
    if (id.startsWith("plasma-turret."))
      expect(joints.has("impeller0")).toBe(true);
    if (id.startsWith("mining-laser.t5."))
      expect(joints.has("focus")).toBe(true);
    // The protected rim ends exactly on the socket plane at both distances.
    const planes = shipGunMuzzles(id).map((v) => v.z);
    const side = gunKitPiece(id)!.side;
    const end = side ? Math.max(...planes) : Math.min(...planes);
    if (
      !id.startsWith("mining-laser.") &&
      !id.startsWith("plasma-turret.") &&
      !id.startsWith("laser-cannon.")
    ) {
      const lip = doc.meshes[0].primitives.find((p: { material: number }) =>
        names[p.material].startsWith("metal@tip"),
      );
      const pos = doc.accessors[lip.attributes.POSITION];
      expect(side ? pos.max[2] : pos.min[2], id).toBeCloseTo(end, 4);
    }
  }
});

it("warms only the plasma foot and windows, keeping chamber colours and playback intensity", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    for (const pin of [...kit.pieces, ...models].filter((p) =>
      p.id.includes("module.plasma-turret."),
    )) {
      const raw = Buffer.from(
        await fleetAsset(fleetUrl(pin.sha256)).arrayBuffer(),
      );
      const doc = JSON.parse(
        raw.subarray(20, 20 + raw.readUInt32LE(12)).toString(),
      );
      const warm: string[] = [];
      for (const { name } of doc.materials) {
        const lamp = new PBRMaterial(name, scene);
        lamp.emissiveIntensity = 0.4;
        expect(repaintPlasmaLamp("module.autocannon.t5.md", lamp)).toBe(false);
        if (repaintPlasmaLamp(pin.id, lamp)) {
          warm.push(name);
          expect(lamp.emissiveColor.asArray()).toEqual(PLASMA_LAMP);
          expect(lamp.emissiveIntensity).toBe(0.4);
        }
        // Magenta does not shine beside the cyan light of a crystal ship.
        const chamber = name.startsWith("emit_c@gun");
        expect(repaintPlasmaLamp(pin.id, lamp, "federation")).toBe(
          warm.includes(name),
        );
        expect(repaintPlasmaLamp(pin.id, lamp, "crystalline")).toBe(
          warm.includes(name) || chamber,
        );
        if (chamber) expect(lamp.emissiveColor.asArray()).toEqual(PLASMA_WARM);
        lamp.dispose();
      }
      expect(warm.sort(), pin.id).toEqual(["emit_a@gun", "emit_w@gun~yaw"]);
    }
  } finally {
    engine.dispose();
  }
});

it("warms the nova missile and the tall screen on ships with cyan light only", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    lamp = new PBRMaterial("emit_c@mid", scene);
  try {
    for (const piece of [
      "munition.missile.nova.lg",
      "prop.props_lounge.wall_screen_tall",
    ]) {
      expect(repaintPlasmaLamp(piece, lamp, "aurelian")).toBe(false);
      expect(repaintPlasmaLamp(piece, lamp, "crystalline")).toBe(true);
      expect(lamp.emissiveColor.asArray()).toEqual(PLASMA_WARM);
    }
    expect(repaintPlasmaLamp("prop.bed", lamp, "crystalline")).toBe(false);
  } finally {
    engine.dispose();
  }
});

it("drives the bearing, feed, heat and breakaway plate from one mount through all eight phases", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode("ship", scene),
      controls = playback();
    const meshes = [
      "gun_plate~yaw",
      "metal~recoil",
      "metal@tip~recoil",
      "emit_a@gun~yaw",
      "gun_plate~casing0",
      "trim@feed~feed",
    ].map((name) => {
      const mesh = CreateBox(name, {}, scene);
      mesh.parent = root;
      mesh.material = new PBRMaterial(name, scene);
      mesh.metadata = {
        orbitalJoint: name.split("~")[1],
        orbitalPiece: "module.autocannon.t5.md",
        gunLamp: /^(metal@tip|emit_)/.test(name) ? mount : undefined,
        authoredStudy: { placementRanges: [{ object: mount }] },
      };
      return mesh;
    });
    const motion = articulateParts(meshes, controls)!,
      lamps = gunLamps(meshes, controls)!,
      systems = shipSystems(root, controls);
    const [bearing, barrel, heat, power, plate, feed] = meshes;
    const light = (mesh: typeof heat) =>
      (mesh.material as PBRMaterial).emissiveIntensity;
    const row = {
      mountId: "gun",

      heatJ: 0,
      heatPerShotJ: 2,
      heatCapacityJ: 10,
      ammoLeft: 2,
      unlimited: false,
    };
    const resting = new Set([mount]);
    const update = (count = 1) => {
      systems(
        { shipId: "own", revision: 1n, resting, weapons: [{ ...row }] },
        100,
        false,
      );
      for (let i = 0; i < count; i++) {
        motion(0.1);
        lamps(0.1);
      }
      return heat.metadata.gunSample.phase;
    };
    controls.mountHeadings = new Map([[mount, 0.4]]);
    expect(update(3)).toBe("off");
    expect(light(power)).toBe(0);
    resting.clear();
    expect(update()).toBe("starting");
    const starting = light(power);
    expect(update(26)).toBe("idle");
    expect(light(power)).toBeGreaterThan(starting);
    expect(bearing.rotationQuaternion!.y).not.toBe(0);
    const rest = barrel.position.clone();
    controls.mountKicks = new Map([[mount, 1]]);
    controls.activeMounts = new Set([mount]);
    expect(update()).toBe("working");
    expect(barrel.position.equals(rest)).toBe(false);
    expect(feed.position.length()).toBeGreaterThan(0);
    controls.mountKicks = undefined;
    controls.activeMounts = undefined;
    row.heatJ = 9;
    expect(update()).toBe("overloaded");
    expect(light(heat)).toBeGreaterThan(1);
    row.heatJ = 0;
    row.ammoLeft = 0;
    update();
    expect(controls.machines?.get(mount)?.empty).toBe(true);
    row.ammoLeft = 2;
    update();
    expect(controls.machines?.get(mount)?.loading).toBe(true);
    update();
    expect(controls.machines?.get(mount)?.loading).toBe(false);
    const hp = (hp: number) => {
      systems(
        {
          shipId: "own",
          revision: 1n,
          damage: [{ hp, maxHp: 10, revision: 1n, objectId: mount, id: "hp" }],
        },
        110,
        false,
      );
      motion(0.1);
      lamps(0.1);
      return heat.metadata.gunSample.phase;
    };
    expect(hp(4)).toBe("damaged");
    expect(hp(0)).toBe("broken");
    expect(plate.isEnabled()).toBe(false);
    expect(light(power)).toBe(0);
    expect(hp(10)).toBe("repaired");
    expect(plate.isEnabled()).toBe(true);
    expect(controls.machines?.get(mount)).toBeUndefined();
  } finally {
    engine.dispose();
  }
});

it("reuses the packed roof meshes on station rings at both distances", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  vi.stubGlobal("fetch", async (path: string) => fleetAsset(path));
  try {
    for (const far of [false, true]) {
      const parts = await loadGunKitPiece(scene, "autocannon.t5.lg", far);
      expect([...parts.keys()].sort()).toEqual(["barrel", "yaw"]);
      for (const mesh of parts.values()) {
        expect(mesh.getTotalVertices()).toBeGreaterThan(0);
        expect(mesh.getVerticesData("uv")).toHaveLength(
          mesh.getTotalVertices() * 2,
        );
      }
    }
  } finally {
    vi.unstubAllGlobals();
    engine.dispose();
  }
});
it("advances every shipped gun and its original through the shared state sequence", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const pieces = [...kit.pieces, ...models].filter(
      (p) => p.id.startsWith("module.") && gunKitPiece(p.id.slice(7)),
    );
    for (const pin of pieces) {
      const raw = Buffer.from(
        await fleetAsset(fleetUrl(pin.sha256)).arrayBuffer(),
      );
      const doc = JSON.parse(
        raw.subarray(20, 20 + raw.readUInt32LE(12)).toString(),
      );
      const controls = playback(),
        names: string[] = doc.materials.map((m: { name: string }) => m.name);
      const joints = new Set(names.map((n) => n.split("~")[1]).filter(Boolean));
      const meshes = [...joints].map((tag) => {
        const mesh = CreateBox(tag, {}, scene);
        mesh.metadata = {
          orbitalJoint: tag,
          orbitalPiece: pin.id,
          authoredStudy: { placementRanges: [{ object: mount }] },
        };
        return mesh;
      });
      const lamp = CreateBox("lamp", {}, scene);
      const lampName = names.find((n) => n.startsWith("emit_"));
      expect(lampName, pin.id).toBeTruthy();
      lamp.material = new PBRMaterial(lampName!, scene);
      lamp.metadata = { gunLamp: mount };
      meshes.push(lamp);
      const motion = articulateParts(meshes, controls)!,
        lights = gunLamps(meshes, controls)!;
      const step = (phase: string, count = 1) => {
        for (let i = 0; i < count; i++) {
          motion(0.1);
          lights(0.1);
        }
        expect(lamp.metadata.gunSample.phase, pin.id).toBe(phase);
      };
      controls.state = "off";
      step("off");
      controls.state = "running";
      step("starting");
      step("idle", 25);
      controls.activeMounts = new Set([mount]);
      step("working");
      controls.activeMounts = undefined;
      controls.machines = new Map([[mount, { overheated: true }]]);
      step("overloaded");
      controls.machines = undefined;
      controls.damage = new Map([[mount, 0.5]]);
      step("damaged");
      controls.damage = new Map([[mount, 1]]);
      step("broken");
      controls.damage = undefined;
      step("repaired");
      for (const mesh of meshes) mesh.dispose(false, true);
    }
  } finally {
    engine.dispose();
  }
});
