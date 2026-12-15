import { HANDHELD_DEFINITIONS } from "@sidereal/content/inventory";
import { Activity } from "lucide-react";
import { useEffect, useRef, useState, useMemo } from "react";
import { RotateCcw, ScanFace, Shirt } from "lucide-react";
import {
  CHARACTER_EQUIPMENT_SLOTS,
  CHARACTER_COMPONENTS,
  CHARACTER_COMPONENT_SETS,
  CHARACTER_HAIR_STYLES,
} from "@sidereal/content/character-components";
import {
  CHARACTER_FACE_VARIANTS,
  CHARACTER_EXPRESSIONS,
  CHARACTER_FACE_DETAILS,
  CHARACTER_FACIAL_HAIR,
} from "@sidereal/content/appearance";
import { CREW_WARDROBE } from "@sidereal/content/crew-wardrobe";
import {
  CREW_OUTFITS,
  resolveCrewAppearance,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import { createCharacterPreview } from "@sidereal/render/character-preview";

import { practiceItems } from "@sidereal/render/training-station";
import CrewArena from "./CrewArena";

const motions = {
  Idle: {},
  Walk: { moving: true },
  Sprint: { moving: true, sprinting: true },
  "Side step": { moving: true, travelYaw: Math.PI / 2 },
  Reverse: { moving: true, travelYaw: Math.PI },
  Crouch: { crouching: true },
  "Crouch walk": { moving: true, crouching: true },
  Climb: { climbing: true, moving: true },
  Seated: { seated: true },
  "EVA drift": { hovering: true },
  "Carry cargo": { carrying: true, moving: true },
  Downed: { downed: true },
};
type Pose = "carry" | "hip" | "aim" | "scoped";
const options = CHARACTER_EQUIPMENT_SLOTS.map((slot) => ({
  slot,
  parts: [
    ...CHARACTER_COMPONENTS.filter((i) => i.slot === slot).map((i) => ({
      id: i.id,
      name:
        CREW_OUTFITS[i.archetype as keyof typeof CREW_OUTFITS]?.name ?? i.name,
      detail: i.name,
    })),
    ...CREW_WARDROBE.filter((i) => i.slot === slot).map((i) => ({
      name: i.name,
      id: "wardrobe-" + i.id,
      detail: i.name,
    })),
  ],
}));
function label(value: string) {
  return value.replace(/^hair\.|^[mf]_/, "").replaceAll("_", " ");
}
export default function CrewStudio({
  arena,
  look,
  change,
}: {
  arena: boolean;
  look: CrewAppearance;
  change: (look: CrewAppearance) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const preview = useRef<ReturnType<typeof createCharacterPreview> | null>(
    null,
  );
  const [motion, setMotion] = useState<keyof typeof motions>("Idle");
  const [equipment, setEquipment] = useState("");
  const [pose, setPose] = useState<Pose>("aim");
  const [action, setAction] = useState<{
    name: "wave" | "pick_up" | "reload" | "use_interact";
    sequence: number;
  }>();
  const [arenaItem, setArenaItem] = useState<string>();
  const selected = arena
    ? (arenaItem ?? (equipment || "compact-carbine"))
    : equipment;
  const item =
    practiceItems.get(selected) ??
    HANDHELD_DEFINITIONS.find((d) => d.id === selected);
  const appearance = useMemo(
    () => ({
      ...look,
      equippedComponents:
        look.equippedComponents ??
        CHARACTER_COMPONENT_SETS[look.outfit ?? "captain"],
      civilianBase: true,
      equipmentItem: item?.crewItemId,
    }),
    [look, item],
  );
  const held = item?.pose ? pose : "carry";
  const [face, setFace] = useState(false);
  const [message, setMessage] = useState("Loading crew…");
  useEffect(() => {
    if (arena) return;
    const host = mount.current!;
    let view: ReturnType<typeof createCharacterPreview>;
    try {
      view = createCharacterPreview({ width: 620, height: 840, loadout: true });
    } catch {
      setMessage("WebGL preview unavailable.");
      return;
    }
    preview.current = view;
    host.appendChild(view.canvas);
    let frame = 0;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let painted = false;
    const tick = (t: number) => {
      if (view.status === "error") {
        setMessage(view.error ?? "Unable to open crew.");
        return;
      }
      if (view.render(t / 1000, reduced.matches) && !painted) {
        setMessage("");
        painted = true;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      preview.current = null;
      view.canvas.remove();
      view.dispose();
    };
  }, [arena]);
  useEffect(() => {
    preview.current?.setAppearance(look.outfit ?? "captain", appearance);
  }, [arena, look.outfit, appearance]);
  useEffect(() => {
    preview.current?.setMotion({
      ...motions[motion],
      combat: held !== "carry",
      holdPose: held === "carry" ? undefined : held,
      action,
    });
  }, [arena, motion, held, action]);
  useEffect(() => {
    preview.current?.focusFace(face);
  }, [arena, face]);
  if (arena)
    return (
      <CrewArena
        appearance={appearance}
        selected={selected}
        changeItem={setArenaItem}
      />
    );
  const resolved = resolveCrewAppearance(look);
  const update = (delta: CrewAppearance) => change({ ...look, ...delta });
  const features = [
    [
      "faceVariant",
      "Face",
      CHARACTER_FACE_VARIANTS.filter((v) =>
        v.startsWith(resolved.bodyType[0] + "_"),
      ),
    ],
    ["expression", "Expression", CHARACTER_EXPRESSIONS],
    ["hairStyle", "Hair", CHARACTER_HAIR_STYLES],
    ["facialHair", "Facial hair", CHARACTER_FACIAL_HAIR],
    ["faceDetail", "Markings", CHARACTER_FACE_DETAILS],
  ] as const;
  return (
    <>
      <div className="wb-portrait">
        <div
          className="wb-portrait-view"
          ref={mount}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              preview.current?.rotate(e.movementX * 0.014);
          }}
        />
        {message && <div role="status">{message}</div>}
        <div className="wb-row">
          <button aria-pressed={face} onClick={() => setFace(!face)}>
            <ScanFace />
            {face ? "Full body" : "Face"}
          </button>
          <button onClick={() => preview.current?.rotate(-Math.PI / 2)}>
            Turn left
          </button>
          <button onClick={() => preview.current?.setRotation(0)}>
            <RotateCcw />
            Front
          </button>
          <button onClick={() => preview.current?.rotate(Math.PI / 2)}>
            Turn right
          </button>
        </div>
      </div>
      <div className="wb-properties">
        <h3>
          <Activity />
          Motion
        </h3>
        <div className="wb-pairs">
          <label>
            Movement
            <select
              value={motion}
              onChange={(e) =>
                setMotion(e.target.value as keyof typeof motions)
              }
            >
              {Object.keys(motions).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Held item
            <select
              value={equipment}
              onChange={(e) => {
                setEquipment(e.target.value);
                setPose("aim");
              }}
            >
              <option value="">None</option>
              {HANDHELD_DEFINITIONS.filter((d) => d.crewItemId).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {item?.pose && (
          <div className="wb-row">
            {(["carry", "hip", "aim", "scoped"] as const)
              .filter((p) => p !== "scoped" || item.pose === "rifle")
              .map((p) => (
                <button
                  key={p}
                  aria-pressed={held === p}
                  onClick={() => setPose(p)}
                >
                  {p[0].toUpperCase() + p.slice(1)}
                </button>
              ))}
          </div>
        )}
        <div className="wb-row">
          {(
            ["wave", "use_interact", item?.pose ? "reload" : "pick_up"] as const
          ).map((name) => (
            <button
              key={name}
              onClick={() =>
                setAction((prev) => ({
                  name,
                  sequence: (prev?.sequence ?? 0) + 1,
                }))
              }
            >
              {
                {
                  wave: "Wave",
                  pick_up: "Pick up",
                  reload: "Reload",
                  use_interact: "Interact",
                }[name]
              }
            </button>
          ))}
        </div>
        <h3>
          <Shirt />
          Wardrobe
        </h3>
        <label>
          Loadout
          <select
            value={resolved.outfit}
            onChange={(e) => {
              const outfit = e.target.value as CrewAppearance["outfit"];
              update({
                outfit,
                equippedComponents: CHARACTER_COMPONENT_SETS[e.target.value],
              });
            }}
          >
            {Object.entries(CREW_OUTFITS).map(([id, p]) => (
              <option key={id} value={id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="wb-pairs">
          {options.map(({ slot, parts }) => (
            <label key={slot}>
              {slot === "helmet" ? "Headgear" : slot}
              <select
                title={
                  parts.find(
                    (part) => part.id === resolved.equippedComponents[slot],
                  )?.detail
                }
                value={resolved.equippedComponents[slot] ?? ""}
                onChange={(e) => {
                  const next = { ...resolved.equippedComponents };
                  if (e.target.value) next[slot] = e.target.value;
                  else delete next[slot];
                  update({ equippedComponents: next });
                }}
              >
                <option value="">None</option>
                {parts.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <h3>
          <ScanFace />
          Appearance
        </h3>
        <button
          onClick={() => {
            const next = { ...resolved.equippedComponents };
            delete next.helmet;
            delete next.visor;
            update({ equippedComponents: next });
            setFace(true);
          }}
        >
          Remove headgear
        </button>
        <div className="wb-pairs">
          <label>
            Body
            <select
              value={resolved.bodyType}
              onChange={(e) =>
                update({
                  bodyType: e.target.value === "female" ? "female" : "male",
                  faceVariant: undefined,
                })
              }
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </label>
          {features.map(([key, name, list]) => (
            <label key={key}>
              {name}
              <select
                value={resolved[key]}
                onChange={(e) => update({ [key]: e.target.value })}
              >
                {list.map((v) => (
                  <option key={v} value={v}>
                    {label(v)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {(["skin", "hair", "eyes", "suit", "accent", "trim"] as const).map(
            (key) => (
              <label key={key}>
                {key} colour
                <input
                  type="color"
                  value={resolved[key]}
                  onChange={(e) => update({ [key]: e.target.value })}
                />
              </label>
            ),
          )}
        </div>
      </div>
    </>
  );
}
