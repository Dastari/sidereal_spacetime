/**
 * Review page for screens in the world (#1761): the game's own renderer on
 * Keystone with made-up people in the watched rooms. No server and no sign-in.
 *   window.__screens.look({ at, deck, zoom, turn, off, look, people, cameras })
 * `turn`: the side the camera stands on, degrees clockwise from north; 180 is
 * the view a station opens with.
 */
let clock = 1000,
  wall = 1_800_000_000_000;
const waiting: FrameRequestCallback[] = [];
const realNow = () => new Event("tick").timeStamp;
performance.now = () => clock;
Date.now = () => wall;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  wall += ms;
  for (const run of waiting.splice(0)) run(clock);
}
const realWait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Look {
  at: [number, number];
  /** Where the player stands, if it is not the point looked at. */
  stand?: [number, number];
  patrol?: boolean;
  deck?: number;
  /** 1 is the view a station opens with. */
  zoom?: number;
  turn?: number;
  /** Nothing is on the glass and no camera draws: the station as it was before. */
  off?: boolean;
  /** With ?pages, preview the actual device in place using the kit samples. */
  device?: string;
  theme?: import("@sidereal/content/world-screens").ScreenTheme;
  drill?: boolean;
  look?: "colour" | "phosphor" | "dusk";
  /** Another state for some of the pictures, by slot. */
  states?: Record<number, "no-signal" | "no-access">;
  cameras?: Record<number, string>;
  /** The same on a ship: `<screen>:<slot>` to a camera. */
  picks?: Record<string, string>;
  /** Milliseconds of play, 33 to a frame. */
  play?: number;
  /** Closer than the game goes: height of the point looked at over the deck, angle
   * from straight above in degrees, distance in metres. */
  close?: [heightM: number, tilt: number, away: number];
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { CanvasUI } = await import("../../packages/canvas-ui/src/toolkit");
  const { sceneSurface } =
    await import("../../packages/canvas-ui/src/scene-surface");
  const { drawText } =
    await import("../../packages/canvas-ui/src/kit/display/text");
  const { characterEquipmentFromInventory, inventoryDefinition } =
    await import("@sidereal/content/inventory");
  const { SceneInstrumentation } =
    await import("@babylonjs/core/Instrumentation/sceneInstrumentation");
  const { KEYSTONE_PLAN } = await import("@sidereal/content/station-plan");
  const { stationScreens } = await import("@sidereal/content/station-screens");
  const { stationDeckId, stationStructure } =
    await import("@sidereal/sim/station-structure");
  const { FEED_LOOKS } =
    await import("../../packages/render/src/world-screens/glass");
  const { Vector4 } = await import("@babylonjs/core/Maths/math.vector");
  type ShaderMaterial =
    import("@babylonjs/core/Materials/shaderMaterial").ShaderMaterial;
  type State = import("@sidereal/render").SceneState;
  type Mate = NonNullable<State["screenPeople"]>[number];
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px`;
  const pump = setInterval(() => tick(16), 4);
  const id = "screens-review",
    station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  let ui: InstanceType<typeof CanvasUI> | undefined,
    counts: InstanceType<typeof SceneInstrumentation> | undefined,
    stage: import("@babylonjs/core/scene").Scene | undefined,
    zooming = false,
    turn = 180,
    zoom = 1,
    failed = "";
  const shipId = new URLSearchParams(location.search).get("ship");
  let ship: { instanceId: string; documentJson: string } | undefined;
  if (shipId) {
    const { SHIP_PLANS } = await import("@sidereal/content/prefabs"),
      { prefabConstructionDocument } =
        await import("@sidereal/sim/prefab-construction"),
      { defaultPrefabComponentCatalog } =
        await import("@sidereal/content/ship-prefab-catalog"),
      built = prefabConstructionDocument(
        SHIP_PLANS.find((plan) => plan.id === shipId)!,
        defaultPrefabComponentCatalog(),
      );
    ship = {
      instanceId: built.layout.id,
      documentJson: JSON.stringify(built),
    };
  }
  let close: { x: number; y: number; view: Look["close"] } | undefined;
  const { stationPageScreens } = await import("@sidereal/sim/page-screens");
  const { createScreenPage, createSheetView, stationSignKit } =
    await import("../../packages/canvas-ui/src/screens");
  const { sampleSource } =
    await import("../../packages/canvas-ui/src/screens/samples");
  const { STATION_AT_REST } = await import("@sidereal/content/station-panels");
  const pages = new URLSearchParams(location.search).has("pages");
  let theme: Look["theme"], device: Look["device"];
  const world = await createWorld(canvas, () => {}, {
    ...(ship
      ? { construction: { ...ship, deckId: "deck-0" } }
      : {
          station: {
            id,
            planId: KEYSTONE_PLAN.id,
            planRevision: KEYSTONE_PLAN.revision,
          },
        }),
    signKit: pages ? stationSignKit : undefined,
    pageDrawing: !pages
      ? undefined
      : (screen) => {
          const source = sampleSource(
            screen.shows.kind === "page" ? screen.shows.page : "cameras",
            () => host.ui?.invalidate(),
          );
          const host = createScreenPage({
            view: () => createSheetView(source, () => {}),
            room: () => source.room(),
            reducedMotion: () => true,
          });
          const paint = host.paint;
          host.paint = (g, size, screen, now) =>
            paint(
              g,
              size,
              theme && screen.id === device ? { ...screen, theme } : screen,
              now,
            );
          return host;
        },
    blocksCameraInput: () => !zooming,
    onLoadError: (m) => (failed = m),
    onScene: (scene) => {
      stage = scene;
      ui = new CanvasUI(canvas, sceneSurface(scene));
      counts = new SceneInstrumentation(scene);
    },
    onFrameCamera: (camera) => {
      if (device && !close) return;
      camera.alpha = ((turn - 90) * Math.PI) / 180;
      if (!close?.view) return;
      const [height, tilt, away] = close.view;
      camera.target.set(close.x, height, -close.y);
      camera.beta = (tilt * Math.PI) / 180;
      camera.radius = away;
    },
  });
  if (failed) throw Error(failed);
  ui!.draw = () =>
    drawText(ui!, "Test page", 12, ui!.height - 24, { size: 13 });
  const dressed = (parts: Record<string, string>) => ({
    bodyType: "male" as const,
    weapon: "none" as const,
    equippedComponents: characterEquipmentFromInventory(
      Object.values(parts).map((definitionId) => ({
        definitionId,
        equipmentSlot: inventoryDefinition(definitionId)?.equipSlot,
      })) as never,
    ),
  });
  const marine = Object.fromEntries(
    ["chest", "legs", "boots", "gloves", "belt"].map((p) => [
      p,
      `crew-marine-${p}`,
    ]),
  );
  /** Made-up people in the watched rooms, walking up and down. */
  const places: [x: number, y: number, deck: number, walk: number][] = [
    [122, 92, 2, 2.5],
    [126, 91, 2, 0],
    [127, 92.4, 2, 0],
    [69, 70, 2, 1.5],
    [129, 103, 2, 3],
    [190, 121, 2, 0],
    [77, 83, 2, 2],
  ];
  const people = (): Mate[] =>
    places.map(([x, y, deck, walk], i) => ({
      id: `made-up-${i}`,
      name: "",
      localX: x + Math.sin(wall / 2300 + i) * walk,
      localY: y + Math.cos(wall / 2300 + i) * walk * 0.4,
      elevation: station.decks.get(deck)!.elevationM,
      connected: true,
      sprinting: false,
      seated: false,
      dead: false,
      aimActive: false,
      aimAngle: 0,
      shotSequence: 0n,
      appearance: dressed(marine) as never,
      heldItem: null,
    }));
  function zoomTo(goal: number) {
    zooming = true;
    for (let left = Math.log(goal / zoom) * 1000; Math.abs(left) > 1;) {
      const deltaY = Math.max(-300, Math.min(300, left));
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      left -= deltaY;
    }
    zoom = goal;
    zooming = false;
  }
  const look = async (l: Look) => {
    const deck = l.deck ?? 3;
    turn = l.turn ?? 180;
    theme = l.theme;
    device = l.device;
    close = l.close && {
      ...{ x: l.at[0], y: l.at[1] },
      view: [
        l.close[0] + (ship ? 0 : station.decks.get(deck)!.elevationM),
        l.close[1],
        l.close[2],
      ],
    };
    zoomTo(l.zoom ?? 1);
    const state = () =>
      ({
        heading: 0,
        x: 0,
        y: 0,
        localX: (l.stand ?? l.at)[0],
        localY: (l.stand ?? l.at)[1],
        interior: true,
        inspect: false,
        grid: false,
        ...(ship
          ? {
              shipScreens: {
                ...{ inside: "live", outside: "live" },
                picks: new Map(Object.entries(l.picks ?? {})),
              },
            }
          : {
              constructionDeckId: stationDeckId(id, deck),
              constructionSupportElevation: station.decks.get(deck)!.elevationM,
            }),
        selfCharacterId: "me",
        crewAppearance: dressed(marine),
        screenPeople: ship ? [] : people(),
        reducedMotion: pages,
        pageScreens: l.device ? { used: l.device } : undefined,
        stationState: l.drill
          ? { ...STATION_AT_REST, level: "evacuation", drill: true }
          : undefined,
        watch: { conduct: {}, broken: [], watching: [], notices: [] },
        stationScreens: {
          feeds:
            l.off || ship
              ? []
              : stationScreens(KEYSTONE_PLAN.id)
                  .filter((s) => s.deck === deck)
                  .flatMap((s) =>
                    s.slots.map((slot, i) => ({
                      screenId: s.id,
                      slot: i,
                      cameraId: l.cameras?.[i] ?? slot.camera,
                      drones:
                        l.patrol && l.cameras?.[i] === "cam-arrivals-3"
                          ? [{ droneType: "trooper", x: 124, y: 111, yaw: 3 }]
                          : [],
                      state: l.states?.[i] ?? "live",
                    })),
                  ),
        },
      }) as unknown as State;
    const glass = () =>
      stage!.transformNodes.filter((n) => n.name.startsWith("world-screen:"));
    /** One of the looks to choose from, on every picture that is there. */
    const paint = () => {
      const { colour, lines, contrast, dark, light } =
        FEED_LOOKS[l.look ?? "colour"];
      for (const { id: screen, slots } of stationScreens(KEYSTONE_PLAN.id))
        for (const slot of slots.keys()) {
          const id = `world-screen:${screen}:${slot}`;
          const glass = stage!.getMaterialByName(id) as ShaderMaterial | null;
          glass?.setVector4("look", new Vector4(colour, lines, contrast, 0));
          glass?.setArray3("dark", [...dark]);
          glass?.setArray3("light", [...light]);
        }
    };
    const frames = Math.round((l.play ?? 5000) / 33);
    const spent: number[] = [],
      draws: number[] = [];
    for (let i = 0; i < frames; i++) {
      if (i % 6 === 0) world.update(state());
      paint();
      for (const node of glass())
        for (const mesh of node.getChildMeshes()) mesh.isVisible = !l.off;
      ui!.invalidate();
      const from = realNow();
      tick(33);
      spent.push(realNow() - from);
      draws.push(counts!.drawCallsCounter.current);
      await realWait(3);
    }
    // The second half: by then everything is built.
    const half = (all: number[]) => all.slice(all.length >> 1),
      mean = (all: number[]) =>
        half(all).reduce((sum, v) => sum + v, 0) / half(all).length,
      last = half(spent).sort((a, b) => a - b);
    return {
      frames: last.length,
      meanMs: +mean(spent).toFixed(2),
      p95Ms: +last[Math.floor(last.length * 0.95)]!.toFixed(2),
      draws: +mean(draws).toFixed(1),
    };
  };
  /** What one camera drew last, as it is. */
  const picture = async (camera: string) => {
    const texture = stage!.textures.find((t) =>
      t.name.startsWith(`camera-feed:${camera}|`),
    );
    if (!texture) return undefined;
    const { width, height } = texture.getSize(),
      data = new Uint8ClampedArray(
        (await texture.readPixels())!.buffer.slice(0) as ArrayBuffer,
      ),
      out = document.createElement("canvas"),
      g = out.getContext("2d")!,
      image = g.createImageData(width, height);
    out.width = width;
    out.height = height;
    for (let y = 0; y < height; y++)
      image.data.set(
        data.subarray((height - 1 - y) * width * 4, (height - y) * width * 4),
        y * width * 4,
      );
    g.putImageData(image, 0, 0);
    return out.toDataURL("image/png");
  };
  const save = () => {
    tick(1);
    return canvas.toDataURL("image/png");
  };
  clearInterval(pump);
  Object.assign(window, {
    __screens: {
      look,
      picture,
      save,
      scene: stage,
      realNow,
      devices: stationPageScreens(station),
      pointer(id: string, clientX: number, clientY: number) {
        const at = world.pageScreenPoint({ clientX, clientY }, id);
        if (!at) return;
        const host = world.pageScreenDrawing(id) as ReturnType<
          typeof createScreenPage
        >;
        for (const kind of ["move", "down", "up"] as const)
          host.input?.({ kind, ...at, button: 0 });
        return host.ui?.hits.map((h) => h.id);
      },
    },
    __ready: true,
  });
}
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
