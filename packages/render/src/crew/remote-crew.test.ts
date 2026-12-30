import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { createAppearFades, shareOf } from "../appear-fade";
import { createVoxelCrewVisual } from "./voxel-crew";
import {
  instantiateSharedCrewBody,
  sharedCrewContainer,
} from "./crew-asset-cache";
import { loadAllStudyAnimations } from "./crew-study-assets";
import { createRemoteCrew, type RemoteCrewState } from "./remote-crew";

const bodyUrl = crewStudyUrl(CREW_STUDY.body.file);
const asset = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        url.replace("/assets/", "../../../../assets/runtime/"),
        import.meta.url,
      ),
    ),
  );
const loadContainer = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
beforeEach(() => {
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    (root, file, ...args) =>
      loadContainer(
        root,
        typeof file === "string" ? asset(file) : file,
        ...args,
      ),
  );
  vi.stubGlobal("fetch", async (url: string) => new Response(asset(url)));
});

const scenes: { engine: NullEngine; scene: Scene }[] = [];
const scene = () => {
  const engine = new NullEngine();
  const s = new Scene(engine);
  s.useRightHandedSystem = true;
  scenes.push({ engine, scene: s });
  return s;
};
afterEach(() => {
  for (const { engine, scene } of scenes.splice(0)) {
    scene.dispose();
    engine.dispose();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const geometryOf = (meshes: readonly { name: string }[], name: string) =>
  (meshes.find((m) => m.name === name) as Mesh | undefined)?.geometry;

describe("shared crew body", () => {
  it("copies the pinned GLB's PBR state without scanning other meshes or cloning every plugin", async () => {
    const s = scene();
    createAppearFades(s);
    const source = await sharedCrewContainer(s, bodyUrl);
    const wall = CreateBox("unrelated wall", {}, s);
    const scan = vi.spyOn(wall.subMeshes, Symbol.iterator);
    const clone = vi.spyOn(PBRMaterial.prototype, "clone");
    const body = await instantiateSharedCrewBody(s, bodyUrl);
    expect(scan).not.toHaveBeenCalled();
    expect(clone).not.toHaveBeenCalled();
    expect(body.materials).toHaveLength(source.materials.length);
    // Material and texture identities differ by design.
    const state = (m: PBRMaterial) =>
      JSON.parse(
        JSON.stringify(m.serialize(), (key, value) =>
          key === "uniqueId" ? undefined : value,
        ),
      );
    for (const template of source.materials) {
      expect(s.materials).not.toContain(template);
      const copy = body.materials.find(
        (m) => m.name === template.name,
      ) as PBRMaterial;
      expect(copy).toBeInstanceOf(PBRMaterial);
      expect(copy.blockDirtyMechanism).toBe(false);
      const reference = PBRMaterial.prototype.clone.call(
        template as PBRMaterial,
        template.name,
      );
      expect(state(copy)).toEqual(state(reference));
      reference.dispose(false, true);
    }
    body.dispose();
  });

  it("keeps face transforms private, releases replaced textures and never reuses a retired tint", async () => {
    const s = scene();
    const source = await sharedCrewContainer(s, bodyUrl);
    const face = (body: { materials: readonly { name: string }[] }) =>
      body.materials.find((m) => m.name === "crew.face") as PBRMaterial;
    const original = face(source).albedoTexture as Texture;
    const first = await instantiateSharedCrewBody(s, bodyUrl);
    const second = await instantiateSharedCrewBody(s, bodyUrl);
    const own = face(first).albedoTexture as Texture;
    const other = face(second).albedoTexture as Texture;
    const released = vi.spyOn(own, "dispose");
    const retained = vi.spyOn(original, "dispose");
    own.uOffset += 0.25;
    face(first).albedoColor.set(0.1, 0.2, 0.3);
    expect(other.uOffset).toBe(original.uOffset);
    expect(own.uOffset).not.toBe(original.uOffset);
    expect(other).not.toBe(original);
    face(first).albedoTexture = null;
    first.dispose();
    expect(released).toHaveBeenCalledTimes(1);
    expect(retained).not.toHaveBeenCalled();
    expect(s.textures).toContain(other);
    const next = await instantiateSharedCrewBody(s, bodyUrl);
    expect(face(next).albedoColor).toEqual(face(source).albedoColor);
    expect((face(next).albedoTexture as Texture).uOffset).toBe(
      original.uOffset,
    );
    second.dispose();
    next.dispose();
    expect(s.textures).not.toContain(other);
    expect(retained).not.toHaveBeenCalled();
    expect(s.meshes).toHaveLength(0);
    expect(s.skeletons).toHaveLength(0);
    expect(s.materials).toHaveLength(0);
  });

  it("preserves the hull reflection when a passenger leaves the visible deck", async () => {
    const s = scene();
    const hull = new PBRMaterial("public exterior", s);
    const studio = new Texture(null, s);
    const dispose = vi.spyOn(studio, "dispose");
    hull.reflectionTexture = studio;
    const crew = await instantiateSharedCrewBody(s, bodyUrl);
    const coat = crew.materials.find((m) => m instanceof PBRMaterial)!;
    coat.reflectionTexture = studio;
    crew.dispose();
    expect(dispose).not.toHaveBeenCalled();
    expect(s.textures).toContain(hull.reflectionTexture);
  });
  it("clones every body from one parsed GLB: shared geometry, own materials and skeleton", async () => {
    const s = scene();
    const parent = new TransformNode("ship", s);
    const [a, b] = await Promise.all([
      createVoxelCrewVisual(s, parent, bodyUrl, {
        shared: true,
        faceAtlas: false,
      }),
      createVoxelCrewVisual(s, parent, bodyUrl, {
        shared: true,
        faceAtlas: false,
      }),
    ]);
    const source = await sharedCrewContainer(s, bodyUrl);
    const aMeshes = a.root.getChildMeshes(),
      bMeshes = b.root.getChildMeshes();
    const skinned = aMeshes.find(
      (m) => m.name.startsWith("GEO-crew-base") && m.getTotalVertices() > 0,
    )!;
    expect(skinned).toBeDefined();
    const shared = geometryOf(bMeshes, skinned.name);
    expect(shared).toBeDefined();
    expect(geometryOf(aMeshes, skinned.name)).toBe(shared);
    // The source itself is never drawn.
    expect(s.meshes).not.toContain(source.meshes[0]);
    // Appearance tints one body only.
    expect(skinned.material).not.toBe(
      bMeshes.find((m) => m.name === skinned.name)!.material,
    );
    a.customize({ bodyType: "female", skin: "#ff0000" } as never);
    const suitA = (skinned.material as PBRMaterial).albedoColor.clone();
    const suitB = (
      bMeshes.find((m) => m.name === skinned.name)!.material as PBRMaterial
    ).albedoColor;
    expect(suitA.equals(suitB)).toBe(false);
    expect(a.skeleton).not.toBe(b.skeleton);
    // Removing one body leaves the other and the shared source intact.
    a.dispose();
    expect(shared!.isDisposed?.() ?? false).toBe(false);
    expect(geometryOf(b.root.getChildMeshes(), skinned.name)).toBe(shared);
    expect(source.meshes.every((m) => !m.isDisposed())).toBe(true);
    b.update({ moving: true, seated: false });
    expect(b.layers).toMatchObject({ full: "walk" });
  });
});

describe("held one-shot clips", () => {
  it.each([4, 60])(
    "lies down and holds the death pose when clips run %ix faster than frames",
    async (scale) => {
      const s = scene();
      new FreeCamera("camera", new Vector3(0, 2, -5), s);
      const engine = s.getEngine() as unknown as { getDeltaTime: () => number };
      engine.getDeltaTime = () => 17;
      const crew = await createVoxelCrewVisual(
        s,
        new TransformNode("ship", s),
        bodyUrl,
        { shared: true, faceAtlas: false },
      );
      const head = () => crew.joints.get("head")!.getAbsolutePosition().y;
      const frame = async (dead: boolean) => {
        await new Promise((r) => setTimeout(r, 17));
        crew.update({ moving: false, seated: false, dead });
        s.render();
      };
      for (let i = 0; i < 3; i++) await frame(false);
      expect(head()).toBeGreaterThan(1);
      // Wall-clock clips on a slow client: at scale 60 one frame is about a second of animation and
      // the 1.7 s death clip ends within two frames; the fade-in must not lag behind it.
      s.animationTimeScale = scale;
      for (let i = 0; i < 40; i++) await frame(true);
      expect(head()).toBeLessThan(0.4);
    },
  );
});

const mate = (over: Partial<RemoteCrewState> = {}): RemoteCrewState => ({
  id: "mate",
  name: "Mate",
  localX: 2,
  localY: 0,
  elevation: 0.1875,
  connected: true,
  sprinting: false,
  seated: false,
  dead: false,
  aimActive: false,
  aimAngle: 0,
  shotSequence: 0n,
  appearance: {},
  heldItem: null,
  ...over,
});

describe("remote crew", () => {
  it("wakes neither the body nor a marker behind a shut door", async () => {
    const s = scene();
    s.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), s);
    const deck = new TransformNode("station", s);
    let now = 0;
    const remote = createRemoteCrew(s, deck, {
      fullBodies: 1,
      now: () => now,
    });
    remote.sync(
      [mate({ heldItem: "compact-carbine" }), mate({ id: "other", localX: 9 })],
      { x: 0, y: 0 },
    );
    const frame = (shown: boolean) => {
      now += 50;
      remote.frame(true, { shows: () => shown });
      s.render();
    };
    try {
      await vi.waitFor(
        () => expect(remote.diagnostics()[0].itemPhase).toBe("stowed"),
        { timeout: 10000 },
      );
      now = 4000;
      frame(true);
      const body = remote.body("mate")!.crew.root;
      const marker = s.getMeshByName("crowd-marker-other")!;
      expect(body.isEnabled() && marker.isEnabled()).toBe(true);
      frame(false);
      const wakes: boolean[] = [];
      for (const node of [body, marker])
        node.onEnabledStateChangedObservable.add((on) => wakes.push(on));
      const before = deck._childUpdateId;
      frame(false);
      frame(false);
      expect(wakes).toEqual([]);
      expect(deck._childUpdateId).toBe(before);
      frame(true);
      expect(wakes).toEqual([true, true]);
      expect(body.isEnabled() && marker.isEnabled()).toBe(true);
    } finally {
      remote.dispose();
    }
  });

  it("raises a stowed gun for a simultaneous aim and shot without replaying the counter", async () => {
    const s = scene();
    s.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), s);
    const remote = createRemoteCrew(s, new TransformNode("deck", s), {
      combatActions: true,
    });
    const start = mate({ heldItem: "compact-carbine", crouched: true });
    const aiming = { ...start, aimActive: true, aimAngle: 0.25 };
    try {
      remote.sync([start]);
      await vi.waitFor(
        () => expect(remote.diagnostics()[0].itemPhase).toBe("stowed"),
        { timeout: 10000 },
      );
      await loadAllStudyAnimations(s);
      remote.frame(true);
      s.render();
      remote.sync([{ ...aiming, shotSequence: 1n }]);
      remote.shoot(start.id);
      const { crew, held } = remote.body(start.id)!;
      expect(crew.root.rotation.y).toBe(-0.25);
      expect(held?.phase).toBe("held");
      remote.frame(true);
      s.render();
      expect(crew.activeClips).toContain("carbine.shoot:upper");
      crew.stop(crew.acting!.clip);
      remote.sync([aiming]);
      remote.frame(true);
      expect(crew.activeClips).not.toContain("carbine.shoot:upper");
    } finally {
      remote.dispose();
    }
  });

  it("changes remote attachments on the next frame without replaying a draw or put-away", async () => {
    const s = scene();
    s.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), s);
    const ship = new TransformNode("ship", s);
    const remote = createRemoteCrew(s, ship);
    const sync = (
      aimActive: boolean,
      secondaryHandOccupied = false,
      weaponDrawn = false,
    ) =>
      remote.sync(
        [
          mate({
            heldItem: "pistol",
            aimActive,
            secondaryHandOccupied,
            weaponDrawn,
          }),
        ],
        { x: 0, y: 0 },
      );
    try {
      sync(false);
      await vi.waitFor(
        () => expect(remote.diagnostics()[0].itemPhase).toBe("stowed"),
        { timeout: 5000 },
      );
      await loadAllStudyAnimations(s);
      for (const [aim, occupied, clip, drawn] of [
        [true, false, "pistol.aim"],
        [true, true, "pistol1h.aim"],
        [false, false, "pistol.idle_armed:upper", true],
        [false, false, "idle"],
        [true, false, "pistol.aim"],
      ] as const) {
        sync(aim, occupied, drawn);
        remote.frame(true);
        s.render();
        expect(remote.diagnostics()[0]).toMatchObject({
          itemPhase: aim || drawn ? "held" : "stowed",
          clips: drawn ? ["idle:lower", clip] : [clip],
        });
        // Fitting a new attachment measures it once. Posing it again must
        // leave the shared deck current.
        const before = ship._childUpdateId;
        remote.frame(true);
        s.render();
        expect(ship._childUpdateId).toBe(before);
      }
    } finally {
      remote.dispose();
    }
  });

  it("points the remote carbine along the accepted deck bearing without a cursor target", async () => {
    const s = scene();
    s.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), s);
    const remote = createRemoteCrew(s, new TransformNode("deck", s));
    try {
      const aimAngle = 1.57;
      remote.sync(
        [mate({ heldItem: "compact-carbine", aimActive: true, aimAngle })],
        { x: 0, y: 0 },
      );
      await vi.waitFor(
        () => expect(remote.diagnostics()[0].itemPhase).toBe("held"),
        { timeout: 10000 },
      );
      await loadAllStudyAnimations(s);
      for (let i = 0; i < 8; i++) {
        remote.frame(true, { reducedMotion: true });
        s.render();
      }
      const body = remote.body("mate")!;
      const barrel = body.held!.muzzle()!.direction;
      expect(Math.atan2(barrel.x, -barrel.z)).toBeCloseTo(aimAngle, 1);
      expect(body.crew.supportError).toBeLessThan(0.004);
    } finally {
      remote.dispose();
    }
  });

  it("draws nobody before their clothes and hair are there", async () => {
    // The hair stays away until the body alone has been looked at.
    let bring!: () => void;
    const hair = new Promise<void>((done) => (bring = done));
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/hair/")) await hair;
      return new Response(asset(url));
    });
    const s = scene();
    let changed!: () => void;
    const body = new Promise<void>((done) => (changed = done));
    const remote = createRemoteCrew(s, new TransformNode("ship", s), {
      assetUrl: bodyUrl,
      now: () => 0,
      onMeshesChanged: changed,
    });
    remote.sync([mate()], { x: 0, y: 0 });
    await body;
    expect(remote.diagnostics()[0].loaded).toBe(true);
    remote.frame(true);
    const bare = remote.meshes().length;
    expect(remote.diagnostics()[0].enabled).toBe(false);
    bring();
    // Turns of the event loop, no time: only the test itself has a limit.
    for (; !remote.diagnostics()[0].enabled; remote.frame(true))
      await new Promise((turn) => setTimeout(turn));
    expect(remote.meshes().length).toBeGreaterThan(bare);
    remote.dispose();
  });

  it("draws, poses, clips the beam at and removes other bodies", async () => {
    const s = scene();
    const ship = new TransformNode("ship", s);
    let t = 0;
    const shots: unknown[] = [];
    const remote = createRemoteCrew(s, ship, {
      assetUrl: bodyUrl,
      now: () => t,
      onShot: (shot) => shots.push(shot),
    });
    remote.sync([mate()], { x: 0, y: 0 });
    await vi.waitFor(() => expect(remote.diagnostics()[0].loaded).toBe(true));
    await loadAllStudyAnimations(s);
    t = 500;
    remote.frame(true);
    let [d] = remote.diagnostics();
    expect(d).toMatchObject({ name: "Mate", enabled: true, dead: false });
    expect(d.position).toEqual([2, 0, 0.1875]);
    // A beam along +X from the origin stops at the body's 0.3 m disc (world = ship frame here).
    const clip = remote.beamClip(
      new Vector3(0, 1.3, 0),
      new Vector3(1, 0, 0),
      60,
    );
    expect(clip).toBeCloseTo(1.7, 6);
    expect(
      remote.beamClip(new Vector3(0, 1.3, 0), new Vector3(-1, 0, 0), 60),
    ).toBeUndefined();
    // Crouched, a level beam passes over the body and one that points down does not.
    const beam = (down: number) =>
      remote.beamClip(
        new Vector3(0, 0.1875 + 1.3, 0),
        new Vector3(1, -down, 0),
        60,
      );
    remote.sync([mate({ crouched: true })], { x: 0, y: 0 });
    expect(beam(0)).toBeUndefined();
    expect(beam(0.3)).toBeDefined();
    remote.sync([mate({ crouched: true, aimActive: true })], { x: 0, y: 0 });
    expect(beam(0)).toBeDefined();
    remote.sync([mate()], { x: 0, y: 0 });
    // Walking: glides between accepted positions and plays the walk clip.
    for (let i = 1; i <= 4; i++) {
      t = 500 + i * 50;
      remote.sync([mate({ localX: 2 + i * 0.125 })], { x: 0, y: 0 });
    }
    t += 40;
    remote.frame(true);
    [d] = remote.diagnostics();
    expect(d.position![0]).toBeGreaterThan(2);
    expect(d.position![0]).toBeLessThan(2.5);
    expect(d.clips.join(",")).toMatch(/walk/);
    // A new accepted shot plays once (the first sequence seen is a baseline).
    remote.sync(
      [
        mate({
          localX: 2.5,
          shotSequence: 1n,
          shot: { x: 0, y: 0, struck: true },
        }),
      ],
      { x: 0, y: 0 },
    );
    remote.frame(true);
    expect(shots).toEqual([{ x: 0, y: 0, struck: true }]);
    // Dead: the death clip; the body no longer stops the beam, as on the server.
    t += 1000;
    remote.sync([mate({ localX: 2.5, dead: true, shotSequence: 1n })], {
      x: 0,
      y: 0,
    });
    remote.frame(true);
    [d] = remote.diagnostics();
    expect(d.dead).toBe(true);
    expect(d.clips).toContain("death");
    expect(
      remote.beamClip(new Vector3(0, 1.3, 0), new Vector3(1, 0, 0), 60),
    ).toBeUndefined();
    // Hidden with the cabin, removed when the view drops the row.
    remote.frame(false);
    expect(remote.diagnostics()[0].enabled).toBe(false);
    expect(remote.meshes().length).toBeGreaterThan(0);
    remote.sync([], { x: 0, y: 0 });
    expect(remote.count).toBe(0);
    expect(remote.meshes()).toEqual([]);
    expect(s.meshes.filter((m) => m.name.startsWith("remote-crew"))).toEqual(
      [],
    );
    remote.dispose();
  });

  it("draws the nearest bodies in full and every other body as a marker (no cap)", async () => {
    const s = scene();
    const remote = createRemoteCrew(s, new TransformNode("ship", s), {
      assetUrl: bodyUrl,
      fullBodies: 2,
    });
    remote.sync(
      [
        mate({ id: "far", localX: 9 }),
        mate({ id: "near", localX: 1 }),
        mate({ id: "mid", localX: 4 }),
      ],
      { x: 0, y: 0 },
    );
    const tierOf = () =>
      Object.fromEntries(remote.diagnostics().map((d) => [d.id, d.tier]));
    expect(tierOf()).toEqual({ near: "full", mid: "full", far: "marker" });
    // The marker body is drawn at its accepted position once motion is ready.
    remote.sync(
      [
        mate({ id: "far", localX: 9 }),
        mate({ id: "near", localX: 1 }),
        mate({ id: "mid", localX: 4 }),
      ],
      { x: 0, y: 0 },
    );
    remote.frame(true);
    const marker = s.meshes.find((m) => m.name === "crowd-marker-far")!;
    expect(marker.isEnabled()).toBe(true);
    marker.computeWorldMatrix(true);
    remote.frame(true);
    expect(marker.isSynchronized()).toBe(true);
    // Walking closer promotes it; the previous full body that is now furthest becomes a marker.
    remote.sync(
      [
        mate({ id: "far", localX: 0.5 }),
        mate({ id: "near", localX: 1 }),
        mate({ id: "mid", localX: 8 }),
      ],
      { x: 0, y: 0 },
    );
    expect(tierOf()).toEqual({ near: "full", mid: "marker", far: "full" });
    expect(s.meshes.some((m) => m.name === "crowd-marker-far")).toBe(false);
    remote.dispose();
    expect(remote.count).toBe(0);
  });

  it("finishes a steady crossing even when no more positions arrive", () => {
    const s = scene();
    let now = 0;
    const remote = createRemoteCrew(s, new TransformNode("ship", s), {
      assetUrl: bodyUrl,
      fullBodies: 1,
      now: () => now,
    });
    const set = (a: number, b: number) =>
      remote.sync(
        [mate({ id: "a", localX: a }), mate({ id: "b", localX: b })],
        { x: 0, y: 0 },
      );
    const full = () =>
      remote
        .diagnostics()
        .filter((x) => x.tier === "full")
        .map((x) => x.id);
    set(3, 5);
    set(5, 3);
    now = 100;
    remote.frame(true);
    expect(full()).toEqual(["a"]);
    now = 500;
    remote.frame(true);
    expect(full()).toEqual(["b"]);
    remote.dispose();
  });

  it("represents 100 bodies on one deck: every one drawn at some tier", async () => {
    const s = scene();
    const remote = createRemoteCrew(s, new TransformNode("ship", s), {
      assetUrl: bodyUrl,
    });
    const crowd = Array.from({ length: 100 }, (_, i) =>
      mate({ id: `crew-${i}`, localX: (i % 10) - 5, localY: i / 10 }),
    );
    remote.sync(crowd, { x: 0, y: 0 });
    remote.sync(crowd, { x: 0, y: 0 });
    remote.frame(true);
    expect(remote.count).toBe(100);
    expect(remote.tiers()).toEqual({ full: 12, marker: 88 });
    const markers = s.meshes.filter((m) =>
      m.name.startsWith("crowd-marker-crew-"),
    );
    expect(markers).toHaveLength(88);
    expect(markers.every((m) => m.isEnabled())).toBe(true);
    remote.dispose();
  });
});

describe("people who come into and go out of view", () => {
  const setup = async () => {
    const s = scene();
    s.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), s);
    const fades = createAppearFades(s);
    let now = 0;
    const crew = (name: string) =>
      createRemoteCrew(s, new TransformNode(name, s), {
        fullBodies: 0,
        now: () => now,
      });
    const aboard = crew("aboard"),
      outside = crew("outside");
    let shows = true;
    const pass = (ms: number) => {
      for (const end = now + ms; now < end;) {
        now = Math.min(end, now + 50);
        for (const one of [aboard, outside])
          one.frame(true, { shows: () => shows });
        fades.step(now);
      }
    };
    const drawn = () =>
      [aboard, outside].flatMap(
        ({ group }) =>
          group
            .getChildMeshes()
            .find((m) => m.name === "crowd-marker-mate" && m.isEnabled()) ?? [],
      );
    /** How much of the one person is drawn. */
    const share = () => {
      const [a = 0, b = 0] = drawn().map((node) => {
        node.computeWorldMatrix(true);
        return (
          shareOf(node) * Math.sign(node.getWorldMatrix().m[15]! - 0.9999999)
        );
      });
      // Bodies with opposite signs show opposite dots, others the same ones.
      return a * b < 0
        ? Math.min(1, Math.abs(a) + Math.abs(b))
        : Math.max(Math.abs(a), Math.abs(b));
    };
    const here = { x: 0, y: 0 };
    // The shader of a body is there before the first of them comes.
    aboard.sync([mate({ id: "warm" })], here);
    aboard.frame(true);
    await vi.waitFor(() =>
      expect(aboard.group.getChildMeshes().every((m) => m.isReady(true))).toBe(
        true,
      ),
    );
    aboard.sync([], here);
    fades.settle();
    pass(1100);
    return {
      ...{ aboard, outside, pass, share },
      in: (one: typeof aboard, ...who: RemoteCrewState[]) =>
        one.sync(who, here),
      room: (drawn: boolean) => (shows = drawn),
    };
  };
  const one = mate({ id: "mate" });

  it("fade in and out indoors, and nobody finds who has left", async () => {
    const t = await setup();
    t.in(t.aboard, one);
    t.pass(300);
    expect(t.share()).toBeGreaterThan(0.2);
    expect(t.share()).toBeLessThan(0.8);
    t.pass(400);
    expect(t.share()).toBe(1);
    t.in(t.aboard);
    t.pass(250);
    expect(t.share()).toBeGreaterThan(0.2);
    expect(t.share()).toBeLessThan(0.8);
    expect(t.aboard.standing()).toEqual([]);
    t.pass(400);
    expect(t.aboard.count).toBe(0);
  });

  it("come and go with their room, however much of them is left", async () => {
    const t = await setup();
    t.room(false);
    t.in(t.aboard, one);
    t.pass(800);
    expect(t.share()).toBe(0);
    t.room(true);
    t.pass(50);
    expect(t.share()).toBe(1);
    t.in(t.aboard);
    t.pass(100);
    expect(t.aboard.count).toBe(1);
    t.room(false);
    t.pass(50);
    expect(t.aboard.count).toBe(0);
  });

  it.each([true, false])(
    "are one whole person on the way through a lock (left first: %s)",
    async (first) => {
      const t = await setup();
      t.in(t.aboard, one);
      t.pass(800);
      if (first) t.in(t.aboard);
      t.in(t.outside, one);
      if (!first) t.in(t.aboard);
      for (let i = 0; i < 14; i++) {
        t.pass(50);
        expect(t.share()).toBeGreaterThan(0.95);
      }
      expect(t.aboard.count).toBe(0);
    },
  );
});

it("keeps the marker until dressed and reverses a body swap without reloading", async () => {
  const s = scene();
  s.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), s);
  const fades = createAppearFades(s);
  let now = 0;
  const remote = createRemoteCrew(s, new TransformNode("ship", s), {
    assetUrl: bodyUrl,
    fullBodies: 1,
    now: () => now,
  });
  const set = (x: number) =>
    remote.sync([mate({ localX: 0 }), mate({ id: "other", localX: 20 })], {
      x,
      y: 0,
    });
  const step = () => {
    now += 50;
    remote.frame(true);
    fades.step(now);
  };
  set(20);
  set(20);
  fades.settle();
  for (let i = 0; i < 24; i++) step();
  const marker = s.getMeshByName("crowd-marker-mate")!;
  set(0);
  expect(marker.isDisposed()).toBe(false);
  await vi.waitFor(() => expect(remote.body("mate")).toBeDefined());
  const body = remote.body("mate")!.crew.root;
  // The null engine may reach the shader readiness timeout.
  step();
  for (let i = 0; i < 85 && (!fades.leaving(marker) || !fades.share(body)); i++)
    step();
  expect(fades.leaving(marker)).toBe(true);
  step();
  const share = fades.share(body);
  expect(share).toBeLessThan(1);
  expect(share + fades.share(marker)).toBeCloseTo(1);
  set(20);
  step();
  expect(fades.share(body)).toBeLessThan(share);
  set(0);
  for (let i = 0; i < 15; i++) step();
  expect(remote.body("mate")?.crew.root).toBe(body);
  expect(marker.isDisposed()).toBe(true);
  remote.dispose();
});
