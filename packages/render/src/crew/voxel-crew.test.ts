import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { inflateSync } from "node:zlib";
import {
  VOXEL_CREW_ACTIONS,
  VOXEL_CREW_EXPRESSION_TRACKS,
  VOXEL_CREW_EXTRA_ACTIONS,
  VOXEL_CREW_LOOPING,
  VOXEL_CREW_NOMINAL_SPEED,
  VOXEL_CREW_REVISION,
  VOXEL_CREW_SOCKETS,
  type VoxelCrewAction,
} from "@sidereal/content/crew-voxel-bundle";
import { composeFace, type FaceAtlas } from "@sidereal/content/crew-voxel-face";
import { createVoxelCrewVisual } from "./voxel-crew";
import {
  selectVoxelCrewLayers,
  voxelCrewSpeedRatio,
  voxelCrewWeapon,
} from "./voxel-crew-clips";

const asset = () =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/voxel/r005/crew-body.glb",
        import.meta.url,
      ),
    ),
  );

const load = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship-frame", scene),
    asset(),
    { faceAtlas: false },
  );
  return { engine, scene, crew };
};

describe("voxel crew clip mapping", () => {
  it("maps gameplay states onto full-body or layered clips", () => {
    expect(
      selectVoxelCrewLayers({ moving: false, seated: false }, "none"),
    ).toMatchObject({ full: "idle" });
    expect(
      selectVoxelCrewLayers({ moving: true, seated: false }, "none"),
    ).toMatchObject({ full: "walk" });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, sprinting: true },
        "none",
      ),
    ).toMatchObject({ full: "run" });
    expect(
      selectVoxelCrewLayers({ moving: false, seated: true }, "rifle"),
    ).toMatchObject({ full: "sit_idle" });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, combat: true },
        "rifle",
      ),
    ).toMatchObject({ full: "aim_rifle" });
    expect(
      selectVoxelCrewLayers({ moving: false, seated: false }, "rifle"),
    ).toMatchObject({ full: "idle_armed" });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, combat: true },
        "pistol",
      ),
    ).toMatchObject({ full: "aim_pistol" });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, combat: true },
        "rifle",
      ),
    ).toMatchObject({
      lower: "walk",
      upper: "aim_rifle",
    });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, sprinting: true, combat: true },
        "rifle",
      ),
    ).toMatchObject({
      lower: "run",
      upper: "idle_armed",
    });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, dead: true },
        "rifle",
      ),
    ).toMatchObject({ full: "death" });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, carrying: true },
        "rifle",
      ),
    ).toMatchObject({ full: "carry_walk" });
  });

  it("scales in-place locomotion toward gameplay speed within readable bounds", () => {
    const walk = voxelCrewSpeedRatio("walk", { moving: true, seated: false });
    const run = voxelCrewSpeedRatio("run", { moving: true, seated: false });
    expect(walk).toBeCloseTo(4.8 / 1.791);
    expect(run).toBeCloseTo(6.72 / 6.124);
    expect(voxelCrewSpeedRatio("idle", { moving: false, seated: false })).toBe(
      1,
    );
  });
});

describe("voxel crew runtime", () => {
  it("EVA loops close, transitions meet the resting poses, and exhaust follows the chest", async () => {
    const { engine, scene, crew } = await load();
    const group = (name: string) =>
      scene.animationGroups.find((g) => g.name === name)!;
    const values = (name: string, end = false) => {
      const g = group(name);
      return new Map(
        g.targetedAnimations.map((t) => [
          `${t.target.name}/${t.animation.targetProperty}`,
          (
            t.animation.evaluate(end ? g.to : g.from) as Quaternion | Vector3
          ).asArray(),
        ]),
      );
    };
    const close = (a: Map<string, number[]>, b: Map<string, number[]>) => {
      for (const key of new Set([...a.keys(), ...b.keys()])) {
        const fallback = key.endsWith("rotationQuaternion")
          ? [0, 0, 0, 1]
          : [0, 0, 0];
        const av = a.get(key) ?? fallback,
          bv = b.get(key) ?? fallback;
        // Quaternions q and -q describe the same pose.
        const sign =
          av.length === 4 && av.reduce((n, x, i) => n + x * bv[i], 0) < 0
            ? -1
            : 1;
        av.forEach((x, i) =>
          expect(Math.abs(x - sign * bv[i]), key).toBeLessThan(0.001),
        );
      }
    };
    for (const name of VOXEL_CREW_EXTRA_ACTIONS.filter((n) =>
      /^(ZeroG_|Maglock_)/.test(n),
    )) {
      if (VOXEL_CREW_LOOPING.has(name)) close(values(name), values(name, true));
      else expect((group(name).to - group(name).from) / 60).toBeCloseTo(0.75);
    }
    close(values("ZeroG_Enter"), values("Maglock_Idle"));
    close(values("ZeroG_Enter", true), values("ZeroG_Prone"));
    close(values("ZeroG_Exit"), values("ZeroG_Prone"));
    close(values("ZeroG_Exit", true), values("Maglock_Idle"));
    for (const side of ["L", "R"] as const) {
      const socket = crew.socketNodes[`socket.jetpack.exhaust.${side}`];
      expect(socket.parent?.name).toBe("chest");
      socket.computeWorldMatrix(true);
      const exhaust = Vector3.TransformNormal(
        new Vector3(0, -1, 0),
        socket.getWorldMatrix(),
      ).normalize();
      expect(exhaust.y).toBeLessThan(-0.999);
      expect(socket.getAbsolutePosition().y).toBeCloseTo(28 / 32);
    }
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("loads one rig with every authored action, sockets and three body variants", async () => {
    const { engine, scene, crew } = await load();
    expect(scene.skeletons).toHaveLength(1);
    expect(scene.skeletons[0].bones.map((b) => b.name).sort()).toEqual(
      [
        "root",
        "pelvis",
        "spine",
        "chest",
        "neck",
        "head",
        ...[
          "shoulder",
          "upper_arm",
          "forearm",
          "hand",
          "thigh",
          "shin",
          "foot",
          "toe",
        ].flatMap((b) => [`${b}.L`, `${b}.R`]),
      ].sort(),
    );
    const names = new Set(scene.animationGroups.map((g) => g.name));
    for (const action of [...VOXEL_CREW_ACTIONS, ...VOXEL_CREW_EXTRA_ACTIONS])
      expect(names.has(action)).toBe(true);
    for (const socket of VOXEL_CREW_SOCKETS)
      expect(crew.socketNodes[socket]).toBeDefined();
    const enabled = (prefix: string) =>
      scene.meshes.some(
        (m) =>
          m.name.startsWith(prefix) &&
          !m.name.endsWith("-pressure-neck") &&
          !m.name.endsWith("-regional-union") &&
          m.isEnabled(),
      );
    // Nothing equipped: the base body (privacy shorts; sports bra on the feminine
    // body) with bare hands. No jumpsuit and never the built-in crew gear layer.
    expect(enabled("GEO-crew-base-male")).toBe(true);
    expect(enabled("GEO-crew-hands-male")).toBe(true);
    expect(enabled("GEO-crew-suit-")).toBe(false);
    expect(enabled("GEO-crew-gear-")).toBe(false);
    crew.customize({ bodyType: "female" });
    expect(enabled("GEO-crew-base-female")).toBe(true);
    expect(enabled("GEO-crew-base-male")).toBe(false);
    // An equipped uniform draws the (tinted) suit layer over the base body.
    crew.customize({
      equippedComponents: { uniform: "wardrobe-uniform-medical" },
    });
    expect(enabled("GEO-crew-suit-female")).toBe(true);
    expect(enabled("GEO-crew-base-female")).toBe(false);
    expect(enabled("GEO-crew-gear-")).toBe(false);
    crew.customize({ equippedComponents: {} });
    expect(enabled("GEO-crew-suit-")).toBe(false);
    expect(enabled("GEO-crew-base-female")).toBe(true);
    // Review harnesses can still force a layer.
    crew.setOutfit({ suit: false, gear: false });
    expect(enabled("GEO-crew-base-female")).toBe(true);
    expect(enabled("GEO-crew-hands-female")).toBe(true);
    expect(enabled("GEO-crew-suit-female")).toBe(false);
    expect(enabled("GEO-crew-gear-female")).toBe(false);
    crew.setHiddenRegions(["hands", "head"]);
    expect(enabled("GEO-crew-hands-female")).toBe(false);
    expect(enabled("GEO-crew-head-female")).toBe(false);
    expect(enabled("GEO-crew-hair-default-female")).toBe(false);
    expect(enabled("GEO-crew-base-female")).toBe(true);
    crew.setHiddenRegions([]);
    expect(enabled("GEO-crew-hands-female")).toBe(true);
    crew.dispose();
    expect(scene.animationGroups).toHaveLength(0);
    scene.dispose();
    engine.dispose();
  });

  it("nothing equipped draws only the base body (skin + underwear), hands, head and hair", async () => {
    const { engine, scene, crew } = await load();
    for (const bodyType of ["male", "female"] as const) {
      crew.customize({ bodyType, equippedComponents: {} });
      const drawn = scene.meshes
        .filter(
          (m) =>
            m.isEnabled() &&
            m.isVisible &&
            m.layerMask !== 0 &&
            m.getTotalVertices() > 0,
        )
        .map((m) => m.name.replace(/_primitive\d+$/, ""));
      expect([...new Set(drawn)].sort()).toEqual(
        [
          `GEO-crew-base-${bodyType}`,
          `GEO-crew-hair-default-${bodyType}`,
          `GEO-crew-hands-${bodyType}`,
          `GEO-crew-head-${bodyType}`,
        ].sort(),
      );
      // The base body is skin and navy underwear (its flush waistband is a darker vertex tone of
      // the same slot): no pale metal waistband ledge (owner 2026-09-29).
      const slots = scene.meshes
        .filter((m) => m.name.startsWith(`GEO-crew-base-${bodyType}`))
        .map((m) => m.material?.name.replace(/\.\d+$/, ""));
      expect([...new Set(slots)].sort()).toEqual(["crew.dark", "crew.skin"]);
    }
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("stands 1.8 m tall to the hair, faces gameplay forward (-Z) and keeps the grip socket in the right hand", async () => {
    const { engine, scene, crew } = await load();
    scene.useRightHandedSystem = false;
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    const face = crew.socketNodes["socket.face"].getAbsolutePosition();
    const back = crew.socketNodes["socket.back"].getAbsolutePosition();
    const head = crew.socketNodes["socket.head"].getAbsolutePosition();
    // skull top at 55 vox (1.72 m); default hair reaches 1.80-1.84 m
    expect(head.y).toBeCloseTo(55 / 32, 2);
    const hair = scene.meshes.find((m) =>
      m.name.startsWith("GEO-crew-hair-default-male"),
    )!;
    hair.refreshBoundingInfo({ applySkeleton: true });
    const top = hair.getBoundingInfo().boundingBox.maximumWorld.y;
    expect(top).toBeGreaterThan(1.78);
    expect(top).toBeLessThan(1.86);
    expect(face.z).toBeLessThan(back.z); // face is toward -Z
    const grip = crew.socketNodes["socket.hand.R"].getAbsolutePosition();
    const hand = scene.transformNodes
      .find((n) => n.name === "hand.R")!
      .getAbsolutePosition();
    expect(Vector3.Distance(grip, hand)).toBeLessThan(0.12); // wrist joint -> fist centre
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("item sockets hold a -Z-forward item (glTF, CHAR-WEAPONS frame) pointing where the character faces", async () => {
    const { engine, scene, crew } = await load();
    const item = await SceneLoader.LoadAssetContainerAsync(
      "",
      new Uint8Array(
        readFileSync(
          new URL(
            "../../../../assets/runtime/crew/study-v2-r003/items/compact_carbine.glb",
            import.meta.url,
          ),
        ),
      ),
      scene,
      undefined,
      ".glb",
    );
    item.addAllToScene();
    for (const root of item.rootNodes) root.parent = crew.itemSockets.R;
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    const gltfRoot = item.rootNodes[0].getChildren()[0] as TransformNode;
    const forward = Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      gltfRoot.getWorldMatrix(),
    ).normalize();
    const up = Vector3.TransformNormal(
      new Vector3(0, 1, 0),
      gltfRoot.getWorldMatrix(),
    ).normalize();
    const face = crew.socketNodes["socket.face"].getAbsolutePosition();
    const back = crew.socketNodes["socket.back"].getAbsolutePosition();
    const bodyForward = face.subtract(back);
    bodyForward.y = 0;
    bodyForward.normalize();
    expect(Vector3.Dot(forward, bodyForward)).toBeGreaterThan(0.99);
    expect(up.y).toBeGreaterThan(0.99);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("armed classes retain real crouched legs and preserve carry/hover states", async () => {
    const { engine, scene, crew } = await load();
    const armed = await SceneLoader.LoadAssetContainerAsync(
      "",
      new Uint8Array(
        readFileSync(
          new URL(
            "../../../../assets/runtime/crew/items/r001/armed-actions.glb",
            import.meta.url,
          ),
        ),
      ),
      scene,
      undefined,
      ".glb",
    );
    crew.addClips(armed);
    crew.setArmedClass("rifle");
    new FreeCamera("review", new Vector3(0, 1, -4), scene);
    engine.getDeltaTime = () => 16;
    scene.useConstantAnimationDeltaTime = true;
    for (let i = 0; i < 30; i++) scene.render();
    const standing = crew.joints.get("pelvis")!.getAbsolutePosition().y;
    crew.update({ moving: false, seated: false, crouching: true });
    expect(crew.layers).toMatchObject({
      lower: "crouch_idle",
      upper: "rifle.idle_armed",
    });
    for (let i = 0; i < 30; i++) scene.render();
    expect(crew.joints.get("pelvis")!.getAbsolutePosition().y).toBeLessThan(
      standing - 0.1,
    );
    crew.update({
      moving: false,
      seated: false,
      crouching: true,
      combat: true,
    });
    expect(crew.layers).toMatchObject({
      lower: "crouch_idle",
      upper: "rifle.aim",
    });
    crew.update({ moving: true, seated: false, crouching: true });
    expect(crew.layers).toMatchObject({
      lower: "crouch_walk",
      upper: "rifle.walk_armed",
    });
    crew.update({ moving: true, seated: false, carrying: true });
    expect(crew.layers).toMatchObject({ full: "carry_walk" });
    crew.update({ moving: false, seated: false, hovering: true });
    expect(crew.layers).toMatchObject({ full: "jetpack_hover" });
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("plays stationary full-body reload over layered armed idle", async () => {
    const { engine, scene, crew } = await load();
    const armed = await SceneLoader.LoadAssetContainerAsync(
      "",
      new Uint8Array(
        readFileSync(
          new URL(
            "../../../../assets/runtime/crew/items/r001/armed-actions.glb",
            import.meta.url,
          ),
        ),
      ),
      scene,
      undefined,
      ".glb",
    );
    crew.addClips(armed);
    crew.setArmedClass("rifle");
    expect(crew.layers).toMatchObject({
      lower: "idle",
      upper: "rifle.idle_armed",
    });
    crew.play("rifle.reload" as VoxelCrewAction);
    expect(crew.activeClips).toEqual(["rifle.reload"]);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("support-hand IK pins socket.hand.L onto a held item's support socket after animations", async () => {
    const { engine, scene, crew } = await load();
    crew.customize({ weapon: "rifle" });
    crew.update({ moving: false, seated: false, combat: true });
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    // a rifle foregrip: child of the primary grip socket (same axes as socket.hand.L), 5 vox along
    // the barrel and 1 vox to the left (inside the chibi reach at the aim_rifle pose)
    const target = new TransformNode("support-grip", scene);
    target.parent = crew.socketNodes["socket.hand.R"];
    target.position.set(5 / 32, 1 / 32, 0.5 / 32);
    target.rotationQuaternion = Quaternion.Identity();
    crew.setSupportTarget(target);
    new FreeCamera("review", new Vector3(0, 1, -4), scene);
    engine.getDeltaTime = () => 50; // let the idle_armed -> aim_rifle blend complete
    for (let i = 0; i < 8; i++) scene.render(); // animations (aim_rifle) then the support-hand solve
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    const left = crew.socketNodes["socket.hand.L"].getAbsolutePosition();
    expect(crew.supportError).toBeLessThan(0.002);
    expect(Vector3.Distance(left, target.getAbsolutePosition())).toBeLessThan(
      0.005,
    );
    // an out-of-reach foregrip reports the residual instead of stretching the arm
    target.position.set(16 / 32, 1 / 32, 5 / 32);
    scene.render();
    expect(crew.supportError).toBeGreaterThan(0.05);
    crew.setSupportTarget(null);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("layers a rifle aim over walking and plays one shoot action per accepted shot", async () => {
    const { engine, scene, crew } = await load();
    crew.customize({ weapon: "rifle" });
    crew.update({
      moving: true,
      seated: false,
      combat: true,
      shotSequence: 0n,
    });
    expect(crew.layers).toMatchObject({ lower: "walk", upper: "aim_rifle" });
    const playing = () => crew.activeClips;
    expect(playing()).toEqual(["aim_rifle:upper", "walk:lower"]);
    crew.update({
      moving: true,
      seated: false,
      combat: true,
      shotSequence: 1n,
    });
    expect(playing()).toContain("shoot_rifle:upper");
    crew.update({ moving: false, seated: true });
    expect(playing()).toContain("sit_idle");
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("walk swings the legs while the placement root stays put", async () => {
    const { engine, scene, crew } = await load();
    crew.root.position.set(3, 0, -2);
    crew.update({ moving: true, seated: false });
    expect(crew.activeClips).toEqual(["walk"]);
    const walk = scene.animationGroups.find((g) => g.name === "walk")!;
    const thigh = walk.targetedAnimations.find(
      (ta) =>
        (ta.target as { name?: string }).name === "thigh.R" &&
        ta.animation.targetProperty === "rotationQuaternion",
    )!;
    const a = thigh.animation.evaluate(walk.from) as Quaternion;
    const b = thigh.animation.evaluate((walk.from + walk.to) / 2) as Quaternion;
    const angle = 2 * Math.acos(Math.min(1, Math.abs(Quaternion.Dot(a, b))));
    expect(angle).toBeGreaterThan((20 * Math.PI) / 180);
    expect(crew.root.position.asArray()).toEqual([3, 0, -2]);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });
});

describe("voxel crew assets agree with the content contract", () => {
  const manifest = JSON.parse(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/voxel/r005/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as {
    revision: string;
    actions: {
      name: string;
      nominalSpeed?: number;
      expressionTrack?: [number, string][];
    }[];
  };
  it("pins revision, nominal stride speeds and expression tracks to the exported actions", () => {
    expect(manifest.revision).toBe(VOXEL_CREW_REVISION);
    for (const a of manifest.actions) {
      if (a.nominalSpeed)
        expect(VOXEL_CREW_NOMINAL_SPEED[a.name as VoxelCrewAction]).toBeCloseTo(
          a.nominalSpeed,
          2,
        );
      const track = VOXEL_CREW_EXPRESSION_TRACKS[a.name as VoxelCrewAction];
      if (track)
        expect(a.expressionTrack).toEqual(track.map(([f, e]) => [f, e]));
    }
  });
});

describe("voxel crew pixel face", () => {
  const atlas = JSON.parse(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/voxel/r005/face/face-atlas.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as FaceAtlas;
  const image = decodePng(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/voxel/r005/face/face-default.png",
        import.meta.url,
      ),
    ),
  );

  it("composes the same neutral face as the Blender pipeline", () => {
    const reference = decodePng(
      readFileSync(
        new URL(
          "../../../../assets/runtime/crew/voxel/r005/face/face-neutral.png",
          import.meta.url,
        ),
      ),
    );
    const ours = composeFace(atlas, image, { expression: "neutral" });
    let worst = 0;
    for (let i = 0; i < ours.length; i++)
      worst = Math.max(worst, Math.abs(ours[i] - reference.data[i]));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it("covers every required expression and viseme, and blink closes the eyes", () => {
    for (const e of [
      "neutral",
      "happy",
      "sad",
      "angry",
      "surprised",
      "confused",
      "hurt",
      "determined",
      "scared",
      "smug",
      "sleepy",
      "knocked_out",
    ])
      expect(atlas.expressions[e]).toBeDefined();
    for (const v of ["closed", "A", "E", "O", "MB"])
      expect(atlas.visemes[v]).toBeDefined();
    const open = composeFace(atlas, image, { expression: "neutral" });
    const shut = composeFace(atlas, image, {
      expression: "neutral",
      blinkEyes: "closed",
    });
    expect(Buffer.from(open).equals(Buffer.from(shut))).toBe(false);
    const talking = composeFace(atlas, image, {
      expression: "neutral",
      viseme: "A",
    });
    expect(Buffer.from(open).equals(Buffer.from(talking))).toBe(false);
  });

  it("drives the face from action expression tracks, explicit expressions and auto-blink", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    let r = 0;
    const crew = await createVoxelCrewVisual(
      scene,
      new TransformNode("ship", scene),
      asset(),
      {
        faceAtlas: { atlas, image },
        random: () => (r = (r + 0.37) % 1),
      },
    );
    expect(crew.face.ready).toBe(true);
    crew.play("emote_happy");
    const happy = scene.animationGroups.find((g) => g.name === "emote_happy")!;
    happy.goToFrame(happy.from + 10);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(crew.face.state.expression).toBe("happy");
    crew.face.setExpression("surprised");
    expect(crew.face.state.expression).toBe("surprised");
    crew.face.setExpression(null);
    crew.face.setViseme("O");
    expect(crew.face.state.viseme).toBe("O");
    crew.face.blink();
    expect(crew.face.state.blinkEyes).toBe("half");
    crew.face.tick(1 / 24);
    expect(crew.face.state.blinkEyes).toBe("closed");
    crew.face.tick(2 / 24);
    expect(crew.face.state.blinkEyes).toBe(null);
    const before = crew.face.uploads;
    crew.face.tick(7); // auto-blink fires within 2..6 s
    expect(crew.face.uploads).toBeGreaterThan(before);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });
});

function decodePng(buf: Buffer) {
  // Minimal RGBA8 / RGB8 non-interlaced PNG decoder for test fixtures.
  let o = 8;
  let width = 0,
    height = 0,
    channels = 4;
  const idat: Buffer[] = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString("ascii", o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(data);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? px[y * stride + x - channels] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c =
        x >= channels && y > 0 ? px[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const pr =
        Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
          ? a
          : Math.abs(p - b) <= Math.abs(p - c)
            ? b
            : c;
      px[y * stride + x] = (v + [0, a, b, (a + b) >> 1, pr][f]) & 255;
    }
  }
  if (channels === 4) return { width, height, data: px };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++)
    rgba.set([px[i * 3], px[i * 3 + 1], px[i * 3 + 2], 255], i * 4);
  return { width, height, data: rgba };
}

it("uses relaxed idle and walk clips when a rifle rides the backpack", () => {
  for (const moving of [false, true]) {
    const m = { moving, seated: false, weaponPose: "none" as const };
    expect(selectVoxelCrewLayers(m, voxelCrewWeapon(m, "rifle"))).toMatchObject(
      { full: moving ? "walk" : "idle" },
    );
  }
});
