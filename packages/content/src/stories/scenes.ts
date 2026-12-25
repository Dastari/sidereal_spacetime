/**
 * Scripted station scenes (#876), as data. Authored defaults: a published scene of the same id
 * takes the place of one. Only the server reads this folder; players receive a scene's cues only
 * when the server starts that scene for them, never as a list.
 */
import type { Scene } from "@sidereal/scripting/rules";

export const SCENES: Readonly<Record<string, Scene>> = {};
