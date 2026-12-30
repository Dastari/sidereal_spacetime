/**
 * (#2969) One material for every solid surface: each corner of a mesh says what it
 * is made of, which colours of the palette it takes and which part of the ship it belongs to. How that part
 * is doing (worn, rusty, wet, hit, burnt, frozen) is one point in a small picture, so a change never
 * touches a mesh or a material.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RawTexture2DArray } from "@babylonjs/core/Materials/Textures/rawTexture2DArray";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ToHalfFloat } from "@babylonjs/core/Misc/textureTools";
import type { Scene } from "@babylonjs/core/scene";
import { WEAR_SIZE, type WearMap } from "@sidereal/content/surface-wear";
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import { applySurfaceFinish, SURFACE_FINISHES } from "../molded-plastic";
import { REFLECTANCE } from "../prefab-ship/ship-finishes";
import { shaderBudget } from "../shader-budget";
import {
  layersIn,
  RELIEF_FILES,
  type Relief,
  type ReliefFile,
} from "./relief-file";
import { LAYERS, layerOf, RELIEF_MEANS } from "./relief-layers";
import {
  BEFORE_LIGHTS,
  FUNCTIONS,
  readers,
  STATE_ROW,
  surfaceCode,
  FIRE_COLUMN,
  SURFACE_COLOURS,
  SURFACE_FIRES,
  SURFACE_GLOBALS,
  SURFACE_LAMPS,
  SURFACE_VARYINGS,
} from "./surface-code";

/** What the graphics steps of the game switch on. The same for every material of a scene. */
export const SURFACE_TIERS = {
  // From, to: metres from the eye where depth goes over into the flat picture.
  high: { relief: 512, fine: true, round: true, parallax: [6, 12] },
  medium: { relief: 256, fine: true, round: false, parallax: undefined },
  low: { relief: "marks", fine: false, round: false, parallax: undefined },
} as const satisfies Record<
  string,
  {
    relief: ReliefFile;
    fine: boolean;
    round: boolean;
    parallax: readonly number[] | undefined;
  }
>;
export type SurfaceTier = keyof typeof SURFACE_TIERS;

/** How a part looks, 0 to 1 each. On a ship it follows from the health the server already sends; on a station
 * whoever lays it out draws it (see `surfaceWear` for places with soft borders). Nothing gets old by itself. */
export interface SurfaceState {
  worn: number;
  rust: number;
  wet: number;
  dirt: number;
  hit: number;
  burnt: number;
  frost: number;
}
/** How many parts and colours all ships and stations of a scene can have together. Whoever gets none keeps the
 * materials of today. */
export const SURFACE_PARTS = 4 * STATE_ROW,
  SURFACE_COLOUR_PLACES = 254;
/** Where fire was, in the metres of the ship's meshes. */
export interface BurntPlace {
  x: number;
  z: number;
  /** 0 to 1: how far it reaches and how deep it went. */
  strength: number;
  /** 0 to 1, for an outline of its own. */
  seed: number;
  /** The walls round it: soot does not get into the next room. */
  room: readonly [x0: number, x1: number, z0: number, z1: number];
}
const PARTS = SURFACE_PARTS,
  COLOURS = 256,
  WIDTH = FIRE_COLUMN + 2 * SURFACE_FIRES,
  /** The last two places of a palette row say where the ship or station lies. */
  FREE = SURFACE_COLOUR_PLACES,
  /** Ships and stations at the same time: each has a row of the palette and a layer of drawn wear. */
  PAINTS = 8,
  half = (values: number[]) => Uint16Array.from(values, ToHalfFloat);

const within = (i: number, end: number) =>
  Number.isInteger(i) && i >= 0 && i < end;

/** The rows of the list as numbers for the shader. */
export function surfaceTable() {
  const out: number[] = [];
  for (const m of SURFACE_MATERIALS) {
    const f0 = ((m.ior - 1) / (m.ior + 1)) ** 2,
      own = SURFACE_FINISHES["plastic-light"];
    out.push(
      ...[m.metal, m.rough, f0, m.ior],
      ...[
        m.studio / own.environment,
        m.glint / own.specular,
        1 / m.tileM,
        m.slope,
      ],
      ...[
        m.depthM,
        m.flat ? 1 : 0,
        m.second === "raised" ? 1 : m.second === "sunk" ? 2 : 0,
        layerOf(m.relief),
      ],
      ...[m.wear, m.rust, m.dent, m.crack],
      ...[m.porous, m.burn, m.frost, 0],
      ...[...m.under.colour, m.under.metal],
      ...[m.under.rough, m.sheen ?? (m.under.metal ? 0.7 : 0), 0, 0],
      ...[0, 0, 0, 0],
    );
  }
  return out;
}

/** Brings one layer to the graphics card, with its smaller pictures. Babylon can only send all layers at once. */
export function putLayer(
  picture: RawTexture2DArray,
  at: number,
  size: number,
  layer: Uint8Array<ArrayBuffer>,
) {
  const texture = picture.getInternalTexture(),
    engine = picture.getScene()!.getEngine() as unknown as {
      isWebGPU?: boolean;
      _device?: GPUDevice;
      _gl?: WebGL2RenderingContext;
      _bindTextureDirectly?(
        target: number,
        texture: unknown,
        upload?: boolean,
      ): boolean;
      _unpackFlipY?(flip: boolean): void;
    },
    target = (
      texture as unknown as {
        _hardwareTexture?: { underlyingResource?: GPUTexture };
      } | null
    )?._hardwareTexture?.underlyingResource,
    gl = engine._gl;
  if (!texture || (engine.isWebGPU ? !target : !gl?.texSubImage3D)) return;
  if (gl) {
    // As an upload: bound for drawing it would set the sampler of whatever is drawn at the moment.
    engine._bindTextureDirectly!(gl.TEXTURE_2D_ARRAY, texture, true);
    engine._unpackFlipY!(false);
  }
  for (let from = 0, level = 0; size >= 1; size /= 2, level++) {
    const bytes = layer.subarray(from, (from += size * size * 4));
    if (gl)
      gl.texSubImage3D(
        ...([gl.TEXTURE_2D_ARRAY, level, 0, 0, at, size, size, 1] as const),
        ...([gl.RGBA, gl.UNSIGNED_BYTE, bytes] as const),
      );
    else
      engine._device!.queue.writeTexture(
        { texture: target!, mipLevel: level, origin: { x: 0, y: 0, z: at } },
        bytes,
        { bytesPerRow: size * 4 },
        { width: size, height: size },
      );
  }
  if (gl) engine._bindTextureDirectly!(gl.TEXTURE_2D_ARRAY, null);
}

/** The small pictures that all materials of a scene share. */
export class SurfaceStore {
  readonly table: RawTexture;
  /** Until its file is there every place has the mean of its material, as from far away. */
  readonly relief: RawTexture2DArray;
  /** Told once when something is worn, wet or hurt for the first time. */
  onUsed?: () => void;
  readonly palette: RawTexture;
  readonly state: RawTexture;
  readonly wear: RawTexture2DArray;
  private readonly colours = new Float32Array(COLOURS * PAINTS * 4).fill(1);
  /** What the graphics card has: the colours, and behind them the lamps. */
  private readonly halves = new Uint16Array(WIDTH * PAINTS * 4);
  /** From, to: the columns of each row that changed. */
  private readonly changed = Array.from({ length: PAINTS }, () => [WIDTH, 0]);
  private readonly lamps = Array.from(
    { length: PAINTS },
    () => new Uint8Array(SURFACE_LAMPS),
  );
  private readonly marks = new Uint8Array(PARTS * 2 * 4);
  private readonly drawn = new Uint8Array(WEAR_SIZE ** 2 * 4 * PAINTS);
  /** The relief as it is on the graphics card. Babylon brings it back from here when the card was lost. */
  private readonly held: Uint8Array<ArrayBuffer>;
  private arriving: { at: number; layer: Uint8Array<ArrayBuffer> }[] = [];
  private readonly observer: ReturnType<
    Scene["onBeforeRenderObservable"]["add"]
  >;
  /** The colours of each row of the palette. */
  private readonly known = Array.from(
    { length: PAINTS },
    () => new Map<string, number>(),
  );
  private readonly painted = new Uint8Array(PAINTS);
  private readonly taken = new Uint8Array(PARTS);
  /** Throws when this machine cannot hold the pictures, and leaves nothing behind then. */
  constructor(
    readonly scene: Scene,
    private readonly file: ReliefFile = 512,
  ) {
    const caps = scene.getEngine().getCaps(),
      before = scene.textures.length,
      keep = <T extends BaseTexture>(t: T) => {
        if (!t.getInternalTexture()) throw Error("A picture was not made");
        return t;
      };
    if (
      !caps.textureHalfFloat ||
      caps.texture2DArrayMaxLayerCount < LAYERS.length
    )
      throw Error("This graphics card has no half floats or too few layers");
    try {
      const list = (
        data: Uint8Array | Uint16Array,
        w: number,
        h: number,
        type: number,
      ) =>
        keep(
          new RawTexture(
            ...([
              data,
              w,
              h,
              Constants.TEXTUREFORMAT_RGBA,
              scene,
              false,
              false,
            ] as const),
            ...([Texture.NEAREST_SAMPLINGMODE, type] as const),
          ),
        );
      this.table = list(
        half(surfaceTable()),
        8,
        SURFACE_MATERIALS.length,
        Constants.TEXTURETYPE_HALF_FLOAT,
      );
      this.palette = list(
        this.halves,
        WIDTH,
        PAINTS,
        Constants.TEXTURETYPE_HALF_FLOAT,
      );
      this.state = list(
        this.marks,
        STATE_ROW * 2,
        PARTS / STATE_ROW,
        Constants.TEXTURETYPE_UNSIGNED_BYTE,
      );
      const { size } = RELIEF_FILES[file],
        means = RELIEF_MEANS.slice(-layersIn(file)),
        points = new Uint32Array(size * size * means.length);
      means.forEach((mean, i) => {
        const [point] = new Uint32Array(Uint8Array.from(mean).buffer);
        points.fill(point!, i * size * size, (i + 1) * size * size);
      });
      this.held = new Uint8Array(points.buffer);
      this.relief = keep(
        new RawTexture2DArray(
          ...([this.held, size, size, means.length] as const),
          ...([Constants.TEXTUREFORMAT_RGBA, scene, true, false] as const),
          Texture.TRILINEAR_SAMPLINGMODE,
        ),
      );
      this.relief.anisotropicFilteringLevel = file === "marks" ? 1 : 8;
      this.relief.wrapU = this.relief.wrapV = Texture.WRAP_ADDRESSMODE;
      this.wear = keep(
        new RawTexture2DArray(
          ...([
            this.drawn,
            WEAR_SIZE,
            WEAR_SIZE,
            PAINTS,
            Constants.TEXTUREFORMAT_RGBA,
          ] as const),
          ...([scene, false, false, Texture.BILINEAR_SAMPLINGMODE] as const),
        ),
      );
      this.wear.wrapU = this.wear.wrapV = Texture.CLAMP_ADDRESSMODE;
      for (let paint = 0; paint < PAINTS; paint++) this.place(paint, 0);
    } catch (error) {
      // The one that failed is in this list too.
      for (const t of scene.textures.slice(before)) t.dispose();
      throw error;
    }
    this.observer = scene.onBeforeRenderObservable.add(() => {
      this.send();
      this.sharpen();
    });
  }
  /** The file has arrived. Its layers go to the graphics card one by one, one a picture, into the texture that is there
   * already: no shader, no material and no recorded picture changes, and nothing stands still for it. */
  fill({ layers }: Relief) {
    this.arriving = layers.map((layer, at) => ({ at, layer }));
  }
  private sharpen() {
    const next = this.arriving.shift();
    if (!next) return;
    const { size } = RELIEF_FILES[this.file],
      bytes = size * size * 4;
    this.held.set(next.layer.subarray(0, bytes), next.at * bytes);
    putLayer(this.relief, next.at, size, next.layer);
  }
  /** A row of the palette for a ship or station: its colours, and where it lies. Nothing when all are taken. */
  takePaint() {
    const paint = this.painted.indexOf(0);
    if (paint < 0) return undefined;
    this.painted[paint] = 1;
    return paint;
  }
  freePaint(paint: number) {
    if (!within(paint, PAINTS) || !this.painted[paint]) return;
    this.painted[paint] = 0;
    this.known[paint]!.clear();
    this.lamps[paint]!.fill(0);
    this.place(paint, 0);
  }
  /** The place of a linear colour in a row; new ones are added. Nothing when all places are taken. */
  colour(paint: number, rgb: readonly number[]) {
    const known = this.known[paint]!,
      // Steps that the eye cannot tell apart, near black too, where the dark blues of the ships lie close together.
      key = rgb
        .slice(0, 3)
        .map((x) => Math.round(Math.sqrt(Math.max(0, x)) * 2000))
        .join();
    let at = known.get(key);
    if (at === undefined) {
      if (known.size >= FREE) return undefined;
      at = known.size;
      known.set(key, at);
      this.repaint(paint, at, rgb);
    }
    return at;
  }
  /** Like `colour`; with a full row the most similar one that is there. */
  nearest(paint: number, rgb: readonly number[]) {
    const at = this.colour(paint, rgb);
    if (at !== undefined) return at;
    let best = 0,
      least = Infinity;
    for (let i = 0; i < FREE; i++) {
      let far = 0;
      for (let k = 0; k < 3; k++)
        far +=
          (Math.sqrt(this.colours[(paint * COLOURS + i) * 4 + k]!) -
            Math.sqrt(rgb[k]!)) **
          2;
      if (far < least) [best, least] = [i, far];
    }
    return best;
  }
  /** Another colour for everything that uses this place of the palette: a few bytes, no mesh. */
  repaint(paint: number, at: number, rgb: readonly number[]) {
    if (!within(paint, PAINTS) || !within(at, FREE)) return;
    const colour = [rgb[0]!, rgb[1]!, rgb[2]!, 1];
    this.colours.set(colour, (paint * COLOURS + at) * 4);
    this.write(paint, at, colour);
  }
  /** The linear colour at a place of the palette. */
  colourAt(paint: number, at: number) {
    const from = (paint * COLOURS + at) * 4;
    return this.colours.subarray(from, from + 4);
  }
  private write(paint: number, column: number, values: ArrayLike<number>) {
    const at = (paint * WIDTH + column) * 4,
      span = this.changed[paint]!;
    for (let i = 0; i < values.length; i++)
      this.halves[at + i] = ToHalfFloat(values[i]!);
    span[0] = Math.min(span[0]!, column);
    span[1] = Math.max(span[1]!, column + values.length / 4);
  }
  /** A place for a lamp in the row of a ship. Nothing when all are taken. */
  takeLamp(paint: number) {
    const at = this.lamps[paint]?.indexOf(0) ?? -1;
    if (at < 0) return undefined;
    this.lamps[paint]![at] = 1;
    return at;
  }
  freeLamp(paint: number, at: number) {
    if (within(paint, PAINTS) && within(at, SURFACE_LAMPS))
      this.lamps[paint]![at] = 0;
  }
  /** Eight numbers: the linear colour of its lens and how rough it is, its light, and how high its bar stands. */
  shine(paint: number, at: number, look: ArrayLike<number>) {
    if (within(paint, PAINTS) && this.lamps[paint]![at])
      this.write(paint, COLOURS + 2 * at, look);
  }
  /** Where fire was on this ship. None: it is clean again. */
  burn(paint: number, places: readonly BurntPlace[]) {
    if (!within(paint, PAINTS)) return;
    if (places.length) this.used();
    const most = [...places]
      .sort((a, b) => b.strength - a.strength)
      .slice(0, SURFACE_FIRES);
    most.forEach(({ x, z, strength, seed, room }, i) =>
      this.write(paint, FIRE_COLUMN + 2 * i, [x, z, strength, seed, ...room]),
    );
    this.write(paint, FREE + 1, [this.floors[paint]!, most.length, 0, 0]);
  }
  /** A place for the state of one part, which looks new until `set` says otherwise. When all are taken it is 0, the
   * place of everything that never gets a state: no part ever shows what happened to another. */
  takePart() {
    const part = this.taken.indexOf(0, 1);
    if (part < 0) return 0;
    this.taken[part] = 1;
    return part;
  }
  freePart(part: number) {
    if (!within(part, PARTS) || !part) return;
    this.taken[part] = 0;
    this.marks.fill(0, part * 8, (part + 1) * 8);
    this.marked = true;
  }
  /** A ship or station: the height of its deck in its own metres, and the wear drawn for it, if any. */
  place(paint: number, floor: number, wear?: WearMap) {
    if (!within(paint, PAINTS)) return;
    this.floors[paint] = floor;
    this.write(
      paint,
      FREE,
      wear
        ? [wear.x, wear.z, 1 / (WEAR_SIZE * wear.stepM), 1, floor, 0, 0, 0]
        : [0, 0, 0, 0, floor, 0, 0, 0],
    );
    const size = WEAR_SIZE ** 2 * 4;
    if (wear) this.drawn.set(wear.points, paint * size);
    else if (this.worn.has(paint))
      this.drawn.fill(0, paint * size, (paint + 1) * size);
    else return;
    this.redrawn = true;
    if (wear) this.used();
    if (wear) this.worn.add(paint);
    else this.worn.delete(paint);
  }
  /** The height of the deck of each. */
  private readonly floors = new Float32Array(PAINTS);
  /** Rows with drawn wear. */
  private readonly worn = new Set<number>();
  private redrawn = false;
  private marked = false;
  set(part: number, state: Partial<SurfaceState>) {
    if (!within(part, PARTS) || !part) return;
    const {
      worn = 0,
      rust = 0,
      wet = 0,
      hit = 0,
      burnt = 0,
      frost = 0,
      dirt = 0,
    } = state;
    this.marked = true;
    if (worn || rust || wet || hit || burnt || frost || dirt) this.used();
    this.marks.set(
      [worn, rust, wet, hit, burnt, frost, dirt, 0].map((x) =>
        Math.round(255 * Math.min(1, Math.max(0, x))),
      ),
      part * 8,
    );
  }
  /** Whether anything was ever worn, wet or hurt. */
  isUsed = false;
  private used() {
    if (this.isUsed) return;
    this.isUsed = true;
    this.onUsed?.();
  }
  /** Brings what changed to the graphics card. Every picture asks for it, so nobody else has to. */
  send() {
    const palette = this.palette.getInternalTexture();
    this.changed.forEach((span, row) => {
      const [from, to] = span as [number, number];
      if (to <= from) return;
      span[0] = WIDTH;
      span[1] = 0;
      if (!palette) return;
      const start = row * WIDTH * 4;
      // All three engines have it; only their common type does not say so.
      (this.scene.getEngine() as Engine).updateTextureData(
        palette,
        this.halves.subarray(start + from * 4, start + to * 4),
        ...([from, row, to - from, 1] as const),
      );
    });
    if (this.marked) this.state.update(this.marks);
    this.marked = false;
    if (this.redrawn) this.wear.update(this.drawn);
    this.redrawn = false;
  }
  dispose() {
    this.scene.onBeforeRenderObservable.remove(this.observer);
    for (const t of [
      this.table,
      this.relief,
      this.palette,
      this.state,
      this.wear,
    ])
      t.dispose();
  }
  get colourCount() {
    return this.known.reduce((sum, { size }) => sum + size, 0);
  }
}

/** The text of the shader. A review page may put another one here and look at it without a reload. */
export const SURFACE_TEXT = {
  body: BEFORE_LIGHTS,
  functions: FUNCTIONS,
  translate: surfaceCode,
  revision: 1,
};

export class SurfacePlugin extends MaterialPluginBase {
  private readonly budget: ReturnType<typeof shaderBudget>;
  constructor(
    material: PBRMaterial,
    readonly store: SurfaceStore,
    private readonly tier: SurfaceTier = "high",
    /** For floors and walls built from layers: it goes on top of their own detail maps (`ShipSkin`). */
    private readonly skin = false,
  ) {
    // Before the baked light of the cabin (186), which multiplies the colour that is found here. With detail maps
    // after them (189).
    super(
      material,
      "Surface",
      skin ? 190 : 180,
      {
        SURFACE_REVISION: 0,
        SURFACE_FINE: false,
        SURFACE_ROUND: false,
        SURFACE_PARALLAX: false,
        SURFACE_SKIN: false,
      },
      false,
      false,
    );
    this.doNotSerialize = true;
    this.budget = shaderBudget(store.scene);
    // Only now are `store` and `tier` set, which the code needs.
    this._pluginManager._addPlugin(this);
    this._enable(true);
  }
  /** For a copy of the material, which Babylon makes without plugins (`cloneShipMaterial`). */
  putOn(material: PBRMaterial) {
    return new SurfacePlugin(material, this.store, this.tier, this.skin);
  }
  override getClassName() {
    return "SurfacePlugin";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(defines: MaterialDefines) {
    const t = SURFACE_TIERS[this.tier];
    // Babylon finds a compiled shader by its switches, so another text needs another number.
    defines.SURFACE_REVISION = SURFACE_TEXT.revision;
    defines.SURFACE_FINE = t.fine;
    defines.SURFACE_ROUND = t.round;
    defines.SURFACE_PARALLAX = !!t.parallax;
    defines.SURFACE_SKIN = this.skin;
    // This shader keeps narrow highlights calm by itself, with the fine relief in it. Babylon turns its own way on for
    // every material when the first glass comes, so what the material says about it does not count here.
    defines.SPECULARAA = false;
    // Babylon keeps the falloff of a lamp that went out. The same shader would be built again under another name.
    for (let i = +defines.LIGHTCOUNT || 0; i < defines.MAXLIGHTCOUNT; i++)
      for (const kind of ["GLTF", "PHYSICAL", "STANDARD"])
        if (defines[`LIGHT_FALLOFF_${kind}${i}`])
          defines[`LIGHT_FALLOFF_${kind}${i}`] = false;
  }
  override getAttributes(attributes: string[]) {
    attributes.push("surfaceKey", "surfacePart", "surfacePlate");
  }
  override getSamplers(samplers: string[]) {
    samplers.push(
      "surfaceTable",
      "surfaceState",
      "surfacePalette",
      "surfaceRelief",
    );
    if (!this.skin) samplers.push("surfaceWear");
  }
  /** Ships have no drawn wear, and with their detail maps there would be one picture too many for WebGL2. */
  private get pictures(): BaseTexture[] {
    const { table, state, palette, relief, wear } = this.store;
    return [table, state, palette, relief, ...(this.skin ? [] : [wear])];
  }
  override getActiveTextures(textures: BaseTexture[]) {
    textures.push(...this.pictures);
  }
  override isReadyForSubMesh() {
    // Before Babylon looks for its shader. One for other lamps than it will be drawn with is never used.
    return !this.budget.dark && this.pictures.every((t) => t.isReady());
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    const { table, state, palette, relief, wear } = this.store;
    buffer.setTexture("surfaceTable", table);
    buffer.setTexture("surfaceState", state);
    buffer.setTexture("surfacePalette", palette);
    buffer.setTexture("surfaceRelief", relief);
    if (!this.skin) buffer.setTexture("surfaceWear", wear);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL,
      varyings = SURFACE_VARYINGS.map((v) =>
        gpu ? `varying ${v}: vec4f;` : `varying vec4 ${v};`,
      ).join("\n");
    if (type === "vertex") {
      const out = gpu ? "vertexOutputs." : "",
        own = gpu ? "vertexInputs." : "",
        v4 = gpu ? "vec4f" : "vec4";
      return {
        CUSTOM_VERTEX_DEFINITIONS:
          varyings +
          (gpu
            ? "\nattribute surfaceKey: vec4f;\nattribute surfacePart: vec2f;\nattribute surfacePlate: vec4f;"
            : "\nattribute vec4 surfaceKey; attribute vec2 surfacePart; attribute vec4 surfacePlate;"),
        CUSTOM_VERTEX_MAIN_END: `
          ${out}vSurfPlace=${v4}(${own}position,${own}surfaceKey.w);
#ifdef NORMAL
          ${out}vSurfNormal=${v4}(${own}normal,${own}surfacePart.x*65535.0);
#else
          ${out}vSurfNormal=${v4}(0.0,1.0,0.0,${own}surfacePart.x*65535.0);
#endif
          ${out}vSurfKeys=${v4}(${own}surfaceKey.xyz*255.0,${own}surfacePart.y*65535.0);
          ${out}vSurfPlate=${own}surfacePlate;
          ${out}vSurfX=${v4}(normalize(finalWorld[0].xyz),
            sign(dot(cross(finalWorld[0].xyz,finalWorld[1].xyz),finalWorld[2].xyz)));
          ${out}vSurfY=${v4}(normalize(finalWorld[1].xyz),0.0);`,
      };
    }
    if (type !== "fragment") return null;
    const near = SURFACE_TIERS[this.tier].parallax ?? [0, 1],
      calm = SURFACE_FINISHES.rubber,
      own = SURFACE_FINISHES["plastic-light"],
      code = (s: string) =>
        SURFACE_TEXT.translate(s, gpu)
          .replaceAll(
            "SKIN_STUDIO",
            (calm.environment / own.environment).toFixed(4),
          )
          .replaceAll("SKIN_GLINT", (calm.specular / own.specular).toFixed(4))
          .replaceAll("SURFACE_NEAR", near[0].toFixed(1))
          .replaceAll("SURFACE_FAR", near[1].toFixed(1));
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: [
        varyings,
        gpu
          ? ["surfaceTable", "surfaceState", "surfacePalette"]
              .map((t) => `var ${t}: texture_2d<f32>;`)
              .join("\n") +
            "\nvar surfaceReliefSampler: sampler; var surfaceRelief: texture_2d_array<f32>;" +
            (this.skin
              ? ""
              : "\nvar surfaceWearSampler: sampler; var surfaceWear: texture_2d_array<f32>;")
          : "uniform highp sampler2D surfaceTable; uniform highp sampler2D surfaceState; uniform highp sampler2D surfacePalette; uniform highp sampler2DArray surfaceRelief;" +
            (this.skin ? "" : " uniform highp sampler2DArray surfaceWear;"),
        ...SURFACE_GLOBALS.map((g) =>
          gpu ? `var<private> ${g}: f32;` : `float ${g};`,
        ),
        ...SURFACE_COLOURS.map((g) =>
          gpu ? `var<private> ${g}: vec3f;` : `vec3 ${g};`,
        ),
        readers(gpu),
        code(SURFACE_TEXT.functions),
      ].join("\n"),
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: code(SURFACE_TEXT.body),
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        metallicRoughness=${gpu ? "vec2f" : "vec2"}(surfMetal,surfRough); ior=surfIor;`,
      // One faction wears its paint less shiny.
      [`!${REFLECTANCE.gloss}`]:
        "mix(metallicReflectanceFactors.a,1.0,step(0.5,surfMetal));",
      [`!${REFLECTANCE.base}`]: "surfF0*outParams.specularWeight;",
      // Bare metal mirrors the room as brightly as the lamps shine here, so it goes dark with them.
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        ${gpu ? "var surfLamps: vec3f" : "vec3 surfLamps"}=diffuseBase;
#ifdef CABIN_BOUNCE
        surfLamps+=${gpu ? "fragmentInputs." : ""}vCabinLight.rgb;
#endif
        finalEmissive+=surfGlow;
        finalRadianceScaled+=surfSheen*dot(surfLamps,${gpu ? "vec3f" : "vec3"}(0.3,0.6,0.1));
#ifdef REFLECTION
        finalIrradiance*=surfStudio; finalRadianceScaled*=surfStudio;
#endif
#ifdef SPECULARTERM
        finalSpecularScaled*=surfGlint;
#endif
#ifdef CABIN_BOUNCE
        cabinDiffuse*=surfShade*(1.0-0.45*surfMetal);
#endif`,
    };
  }
}

/** The one material of a scene. Glass, and lamps that move, keep their own for now, see the wiki page. */
export function surfaceMaterial(
  store: SurfaceStore,
  tier: SurfaceTier = "high",
  name = "surface",
  /** Puts the detail maps of layered floors and walls on it. */
  skin?: (material: PBRMaterial) => unknown,
) {
  const material = new PBRMaterial(name, store.scene);
  material.albedoColor.set(1, 1, 1);
  applySurfaceFinish(material, "plastic-light");
  skin?.(material);
  new SurfacePlugin(material, store, tier, !!skin);
  return material;
}
