import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 as V } from "@babylonjs/core/Maths/math.vector";
import { createVoxelItemVisual } from "../../packages/render/src/equipment/voxel-items";
import { studyItemPalette } from "../../packages/render/src/crew/voxel-held-item";
import { crewStudyItem } from "@sidereal/content/crew-study";
const make = (w, h) => {
  let e = document.createElement("canvas");
  e.width = w;
  e.height = h;
  return e;
};
import { createLampLight } from "../../packages/render/src/weapon-feel/lamp-light";
import { gunLookKey, withLook } from "@sidereal/content/gun-looks";
const label = (id, k) =>
  withLook(id, gunLookKey({ skin: "", mark: 0, technology: k }));
function studio(w = 768, h = 434) {
  const tile = make(w, h),
    engine = new Engine(tile, true, {
      preserveDrawingBuffer: true,
      alpha: true,
      stencil: true,
    });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  engine.getDeltaTime = () => 1000 / 60;
  scene.clearColor = new Color4(0, 0, 0, 0);
  const camera = new FreeCamera("cam", new V(3, 0, 0), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.01;
  scene.activeCamera = camera;
  const key = new DirectionalLight("key", new V(-0.72, -1, 0.51), scene);
  key.diffuse = new Color3(1, 0.98, 0.95);
  key.intensity = 2.26;
  const fill = new HemisphericLight("fill", V.Up(), scene);
  fill.diffuse = new Color3(0.82, 0.89, 1);
  fill.groundColor = new Color3(0.33, 0.41, 0.58);
  fill.intensity = 0.87;
  const rim = new DirectionalLight("rim", new V(0.74, -0.63, -0.58), scene);
  rim.diffuse = new Color3(0.7, 0.84, 1);
  rim.intensity = 1.88;
  const edge = new DirectionalLight("edge", new V(0.27, 0.5, 0.8), scene);
  edge.intensity = 0.62;
  const pose = (dir, point, span) => {
    camera.position.copyFrom(point.add(new V(...dir).normalize().scale(4)));
    camera.setTarget(point);
    camera.orthoLeft = -span / 2;
    camera.orthoRight = span / 2;
    camera.orthoTop = (span * h) / w / 2;
    camera.orthoBottom = -camera.orthoTop;
  };
  const parent = new TransformNode("turntable", scene);
  return { tile, engine, scene, pose, parent };
}
const field = (id) =>
  [
    "baton",
    "mining-drill",
    "utility-cutter",
    "repair-tool",
    "medgun",
    "stun-gun",
    "grapple",
    "multi-tool",
    "welder",
    "scanner",
    "sample-scanner",
  ].includes(id);
const gun = async (s, id, t, lod = "lod0") => {
  const a = await createVoxelItemVisual(s.scene, s.parent, label(id, t), {
    lod,
  });
  a.setPalette(studyItemPalette({}, a.item));
  s.parent.rotation.x =
    id === "baton" || id === "utility-cutter" ? -Math.PI / 2 : 0;
  if (
    !field(id) &&
    t > 1 &&
    !a.root.getDescendants().find((n) => n.name === "vent")
  )
    throw Error("no vent " + id + " " + t);
  return a;
};
// Model centre, width and working ends in the Blender authoring grid.
const views = {
  "stockade-ballistic": [
    "Stockade",
    8.82,
    4.92,
    37.02,
    15.94,
    8.82,
    4.92,
    8.19,
    1.76,
  ],
  "escarp-ballistic": [
    "Escarp",
    8.95,
    4.93,
    37.57,
    16.2,
    8.95,
    4.93,
    8.19,
    1.81,
  ],
  "abutment-ballistic": [
    "Abutment",
    9.07,
    4.92,
    37.72,
    16.36,
    9.07,
    4.92,
    8.19,
    2.9,
  ],
  "cairn-ballistic": [
    "Cairn",
    8.55,
    4.92,
    36.56,
    15.42,
    8.55,
    4.92,
    8.19,
    1.79,
  ],
  "palisade-ballistic": [
    "Palisade",
    11.02,
    4.94,
    41.42,
    19.16,
    11.02,
    4.94,
    8.19,
    1.91,
  ],
  "parapet-ballistic": [
    "Parapet",
    11.62,
    4.93,
    42.82,
    20.08,
    11.62,
    4.93,
    8.19,
    1.81,
  ],
  "merlon-ballistic": [
    "Merlon",
    13.08,
    4.95,
    45.83,
    22.23,
    13.08,
    4.95,
    8.19,
    1.88,
  ],
  "embrasure-ballistic": [
    "Embrasure",
    11.57,
    4.92,
    43.12,
    20.1,
    11.57,
    4.92,
    8.19,
    1.77,
  ],

  "bulkhead-ballistic": [
    "Bulkhead",
    7.2,
    4.47,
    34.95,
    13.36,
    7.2,
    4.47,
    8.19,
    1.77,
  ],
  "sluice-ballistic": ["Sluice", 3.38, 4.46, 35.0, 5.6, 3.38, 4.46, 8.19, 1.91],
  "portcullis-ballistic": [
    "Portcullis",
    6.77,
    4.48,
    34.92,
    12.51,
    6.77,
    4.48,
    8.19,
    1.94,
  ],
  "buttress-ballistic": [
    "Buttress",
    6.87,
    3.89,
    32.75,
    13.01,
    6.87,
    3.89,
    8.19,
    1.86,
  ],
  "barbican-ballistic": [
    "Barbican",
    6.37,
    4.47,
    34.96,
    11.6,
    6.37,
    4.47,
    8.19,
    2.47,
  ],

  "bastion-ballistic": [
    "Bastion",
    8.92,
    4.65,
    37.22,
    16.09,
    8.92,
    4.65,
    8.19,
    2.9,
  ],
  "redoubt-ballistic": [
    "Redoubt",
    9.02,
    4.63,
    39.02,
    16.6,
    9.02,
    4.63,
    8.19,
    1.94,
  ],
  "glacis-ballistic": [
    "Glacis",
    8.87,
    4.51,
    36.92,
    15.97,
    8.87,
    4.51,
    8.19,
    2.9,
  ],
  "casemate-ballistic": [
    "Casemate",
    5.87,
    4.66,
    35.42,
    10.78,
    5.87,
    4.66,
    8.19,
    2.9,
  ],

  medgun: ["Medgun", 3.89, 3.25, 34.44, 3.89, 3.89, 3.25, 8.19, 2.12],
  "stun-gun": ["Stun Gun", 3.9, 2.8, 32.79, 3.9, 3.9, 2.8, 8.19, 2.33],
  grapple: ["Grapple", 10.55, 3.34, 34.78, 16.51, 10.55, 3.34, 8.19, 2.6],
  "multi-tool": ["Multi Tool", 4.7, 2.58, 31.96, 4.97, 4.7, 2.58, 8.19, 2.9],
  welder: ["Welder", 8.25, 2.75, 32.62, 11.99, 8.25, 2.75, 8.19, 2.88],
  scanner: ["Scanner", 1.01, 4.65, 39.6, 1.01, 1.01, 4.65, 8.19, 2.9],
  "sample-scanner": [
    "Sample Scanner",
    3.92,
    3.4,
    35.0,
    3.92,
    3.92,
    3.4,
    8.19,
    2.51,
  ],

  "drover-ballistic": [
    "Drover",
    4.22,
    3.83,
    32.45,
    7.78,
    4.22,
    3.83,
    8.19,
    1.62,
  ],
  "turnstile-ballistic": [
    "Turnstile",
    3.29,
    3.85,
    32.39,
    6.65,
    3.29,
    3.85,
    8.19,
    1.88,
  ],
  "outrider-ballistic": [
    "Outrider",
    6.32,
    3.93,
    33.05,
    12.02,
    6.32,
    3.93,
    8.19,
    1.76,
  ],
  "sally-ballistic": ["Sally", 4.37, 3.71, 33.84, 8.2, 4.37, 3.71, 8.19, 1.85],
  "culvert-ballistic": [
    "Culvert",
    5.7,
    4.07,
    33.51,
    10.64,
    5.7,
    4.07,
    8.19,
    2.06,
  ],
  "traverse-ballistic": [
    "Traverse",
    6.37,
    4.96,
    36.49,
    11.49,
    6.37,
    4.96,
    8.19,
    1.79,
  ],

  "postern-ballistic": [
    "Postern",
    3.74,
    2.42,
    29.21,
    4.4,
    3.74,
    2.42,
    7.34,
    1.32,
  ],
  "hasp-ballistic": ["Hasp", 3.72, 3.36, 32.61, 3.72, 3.72, 3.36, 8.19, 1.4],
  "mandrel-ballistic": [
    "Mandrel",
    4.6,
    4.25,
    33.4,
    5.33,
    4.6,
    3.44,
    8.19,
    1.63,
  ],
  "wicket-ballistic": ["Wicket", 3.5, 2.24, 28.58, 4.37, 3.5, 2.24, 6.99, 1.91],
  "tenon-ballistic": ["Tenon", 5.37, 2.76, 28.72, 8.49, 5.37, 2.76, 7.54, 1.83],
  "gantry-ballistic": ["Gantry", 6.92, 3.2, 31.62, 10.6, 6.92, 3.2, 8.19, 1.44],

  smg: ["Submachine gun", 4.6, 2.5, 32.8, 10.85, 4.6, 2.37],
  "compact-carbine": ["Compact carbine", 5.66, 2.26, 39.75, 11.55, 5.66, 2.26],
  "utility-cutter": ["Utility cutter", 6.8, 0.3, 29.66, 10, 6.8, 0.3],
  "repair-tool": ["Repair tool", 4.15, 2.25, 29.67, 6, 4.15, 2.25],
  baton: ["Shock baton", 5.3, 0, 28.4, 11, 5.3, 0],
  "mining-drill": ["Mining drill", 8.8, 4.1, 32.4, 8, 8.8, 4.1],
  "rail-rifle": ["Plasma rifle", 9.1, 4.11, 37.85, 16.76, 9.1, 4.11],
  "revet-ballistic": ["Revet rifle", 7.41, 4.3, 34, 14.65, 7.41, 3.7],
  "heavy-gun": ["Heavy gun", 7.7, 3.54, 34.8, 14.2, 11, 1.74],
  "vantage-ballistic": ["Marksman rifle", 12.1, 4.8, 44.5, 19, 5, 3.1],
  rifle: ["Ballistic rifle", 9, 4.38, 37.76, 15, 5, 1.76],
  "beam-rifle": ["Laser rifle", 9, 4.38, 37.76, 15, 5, 8.9],
  shotgun: ["Shotgun", 7.7, 3.7, 36, 15.8, 4, 7.2],
  pistol: ["Pistol", 3.9, 2.4, 31, 6.5, 0.6, 1.6],
};
export async function icons(pair) {
  const s = studio(780, 440),
    out = {};
  const board = make(2400, 580 * pair.length),
    c = board.getContext("2d");
  c.fillStyle = "#131e2d";
  c.fillRect(0, 0, board.width, board.height);
  for (const [row, id] of pair.entries()) {
    const y = row * 580;
    c.fillStyle = row ? "#58deee" : "#ff9b4e";
    c.font = "bold 28px DejaVu Sans";
    c.fillText(
      views[id][0] + "     /     Game models     •     Near and far",
      28,
      y + 47,
    );
    for (const t of [1, 2, 3, 4, 5]) {
      const x = (t - 1) * 480;
      c.fillStyle = "#c9d7e3";
      c.font = "bold 21px DejaVu Sans Mono";
      c.fillText("T" + t, x + 26, y + 90);
      for (const lod of ["lod0", "lod1"]) {
        const a = await gun(s, id, t, lod);
        const [, centre, height, span] = views[id];
        s.pose([1, 0.16, -0.1], new V(0, height / 32, -centre / 32), span / 32);
        await s.scene.whenReadyAsync();
        s.scene.render();
        s.scene.render();
        if (lod === "lod0") {
          c.drawImage(s.tile, x + 5, y + 103, 468, 264);
          if (t > 1) {
            let icon = make(256, 160),
              q = icon.getContext("2d");
            q.imageSmoothingQuality = "high";
            q.drawImage(s.tile, 0, 8, 256, 144);
            out[id + ".t" + t + ".webp"] = icon.toDataURL("image/webp", 0.93);
          }
        } else c.drawImage(s.tile, x + 79, y + 377, 324, 183);
        a.dispose();
      }
    }
  }
  out["models.png"] = board.toDataURL();
  s.scene.dispose();
  s.engine.dispose();
  return out;
}
// An inspection pose only. Nothing in the client currently signals weapon wear.
function damaged(s, a, t, laser) {
  const cover = a.root.getDescendants().find((n) => n.name === "vent");
  if (cover) {
    cover.rotationQuaternion = null;
    cover.rotation.x = 0.39 + t * 0.013;
    cover.rotation.z = laser ? -0.23 : 0.18;
  }
  const jacket = cover?.parent;
  if (!jacket) return;
  const y = -32 * cover.position.z + 0.35;
  const wire = (x, u, z, w, l, h, theta, c) => {
    const m = CreateBox(
      "torn cable",
      { width: w / 32, depth: l / 32, height: h / 32 },
      s.scene,
    );
    m.parent = jacket;
    m.position.set(x / 32, (z - 8.22 + baseHeight) / 32, -u / 32);
    m.rotation.x = theta;
    const mat = new StandardMaterial("cable sheath", s.scene);
    mat.diffuseColor = Color3.FromHexString(c).toLinearSpace();
    mat.specularColor = Color3.Black();
    m.material = mat;
  };
  const side =
    views[a.item.id]?.[8] ?? (a.item.id === "heavy-gun" ? 2.83 : 2.09);
  const baseHeight = 32 * cover.position.y;
  wire(side, y, 8.22, 0.3, 0.31, 3.1, 0.18, "#312127");
  wire(side, y + 0.93, 6.1, 0.29, 0.31, 1.94, 0.84, "#382421");
  wire(side, y + 1.86, 5.24, 0.19, 0.22, 0.82, 0.56, "#d57832");
  for (const m of a.root.getChildMeshes()) {
    if (!m.material?.name.endsWith("@core")) continue;
    const pos = m.getVerticesData("position"),
      col = m.getVerticesData("color");
    if (!pos || !col) continue;
    const out = new Float32Array(col),
      stride = out.length / (pos.length / 3);
    for (let i = 0; i < pos.length / 3; i++) {
      const soot = Math.min(
        1,
        0.04 + 0.093 * Math.abs(-32 * pos[3 * i + 2] - y),
      );
      for (let j = 0; j < 3; j++) out[stride * i + j] *= soot;
    }
    m.setVerticesData("color", out, false, stride);
  }
}
// These tools have fixed lights. Review only, never synthesize gameplay readings.
function fieldPose(a, id, pose) {
  const baton = id === "baton",
    cutter = id === "utility-cutter";
  if (pose === 1 && id === "repair-tool") {
    const cartridge = a.root
      .getDescendants()
      .find((n) => n.name === "part.cartridge");
    cartridge?.setEnabled(false);
  }
  for (const mesh of a.root.getChildMeshes()) {
    const mat = mesh.material,
      name = mat?.name ?? "";
    if (!mat) continue;
    const cell = name.startsWith("slot:emit_");
    if (pose === 1 && cell) {
      mat.emissiveColor.set(0, 0, 0);
      mat.albedoColor.set(0.01, 0.01, 0.01);
    }
    if (
      pose === 0 &&
      ((cell && (baton || cutter || !name.includes("emit_a"))) ||
        name.endsWith("@chuck") ||
        (baton &&
          name.startsWith("slot:metal") &&
          (mesh.name + mesh.parent?.name).includes("part.blade")))
    ) {
      const hot = mat.clone("hot");
      mesh.material = hot;
      hot.emissiveColor.set(1, 0.13, 0.008);
      hot.albedoColor.set(0.8, 0.15, 0.008);
      hot.emissiveIntensity = 1;
    }
    if (pose !== 2 || !/@(cover|tie)$/.test(name)) continue;
    const tie = name.endsWith("@tie");
    const pos = mesh.getVerticesData("position").slice();
    const angle = tie ? -0.85 : baton ? 0.42 : cutter ? -0.54 : -0.39;
    for (let k = 0; k < pos.length; k += 3) {
      const y =
          pos[k + 1] -
          (baton ? (tie ? 2.33 : 0.22) : cutter ? 4.78 : 5.04) / 32,
        z =
          pos[k + 2] -
          (baton
            ? 1.11
            : cutter
              ? -2.93
              : id === "repair-tool"
                ? -5.82
                : -2.38) /
            32;
      pos[k + 1] += y * (Math.cos(angle) - 1) - z * Math.sin(angle);
      pos[k + 2] += z * (Math.cos(angle) - 1) + y * Math.sin(angle);
    }
    mesh.setVerticesData("position", pos);
    mat.albedoColor.scaleInPlace(0.52);
  }
}

export async function inspection(pair) {
  const s = studio(780, 440),
    // Vertical field items need the full image from the canister to the grip.
    full = pair.some(field),
    row = full ? 258 : 143,
    section = 64 + 3 * row,
    board = make(2240, 74 + section * pair.length),
    c = board.getContext("2d");
  c.fillStyle = "#131e2d";
  c.fillRect(0, 0, board.width, board.height);
  c.fillStyle = "#fff";
  c.font = "bold 28px DejaVu Sans";
  c.fillText(
    field(pair[0])
      ? "Field equipment     /     Inspection poses only     •     Heat, depletion and damage have no live signal"
      : "Handheld equipment     /     Heat and ammunition cues     •     Damage is an unused study pose",
    26,
    47,
  );
  for (const [i, id] of pair.entries()) {
    for (let t = 2; t <= 5; t++) {
      const x = (t - 2) * 560,
        y = 69 + i * section;
      c.fillStyle = i ? "#58deee" : "#ff9b4e";
      c.fillText(views[id][0] + "   T" + t, x + 24, y + 23);
      for (const [j, title] of ["Hot", "Spent", "Damaged"].entries()) {
        const a = await gun(s, id, t);
        const lamp = field(id)
          ? null
          : createLampLight(s.scene, crewStudyItem({ id }).lights);
        if (!lamp) fieldPose(a, id, j);
        else {
          lamp.bind(a.root);
          if (j === 0) for (let n = 0; n < 22; n++) lamp.play("fire");
          if (j === 1) {
            lamp.setEmpty(true);
            // Show the existing reload opening for feeds concealed in the grip or pump.
            if (!id.includes("rifle") || id === "rail-rifle") {
              const clip = a.partClip("reload");
              if (clip) {
                clip.start(false, 0);
                clip.pause();
                clip.goToFrame(clip.from + (clip.to - clip.from) * 0.37);
              }
            }
          }
          if (j === 2) {
            lamp.dispose();
            damaged(s, a, t, id === "beam-rifle");
          }
        }
        if (field(id))
          s.pose(
            [1, 0.09, -0.055],
            new V(0, views[id][2] / 32, -views[id][1] / 32),
            id === "utility-cutter"
              ? 1.04
              : id === "repair-tool"
                ? 1.77
                : id === "baton"
                  ? 0.94
                  : views[id][7]
                    ? views[id][3] / 27
                    : 1.99,
          );
        else
          s.pose(
            [1, 0.08, -0.09],
            new V(
              0,
              j === 1 ? views[id][6] / 32 : (views[id][7] ?? 8.32) / 32,
              -(j === 1 ? views[id][5] : views[id][4]) / 32,
            ),
            j === 1
              ? views[id][7]
                ? views[id][3] / 15
                : [
                      "rail-rifle",
                      "revet-ballistic",
                      "smg",
                      "compact-carbine",
                    ].includes(id)
                  ? 2.31
                  : id === "pistol"
                    ? 1.55
                    : id === "heavy-gun"
                      ? 1.34
                      : 0.96
              : views[id][7]
                ? Math.min(1.09, views[id][3] / 32)
                : 0.86,
          );
        await s.scene.whenReadyAsync();
        s.scene.render();
        s.scene.render();
        c.drawImage(
          s.tile,
          0,
          full ? 0 : 104,
          780,
          full ? 440 : 230,
          x + 115,
          y + 44 + j * row,
          432,
          full ? 244 : 127,
        );
        c.fillStyle = "#ccd6e4";
        c.font = "bold 17px DejaVu Sans";
        c.fillText(title, x + 21, y + 44 + (full ? 122 : 62) + j * row);
        c.font = "bold 28px DejaVu Sans";
        if (j !== 2) lamp?.dispose();
        a.dispose();
      }
    }
  }
  s.scene.dispose();
  s.engine.dispose();
  return board.toDataURL();
}
