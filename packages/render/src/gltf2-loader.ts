/** Lean glTF 2.0 loader registration for Sidereal's web client.
 * Registers Babylon's glTF 2.0 loader and the glTF 2.0 extensions used by
 * Sidereal's authored GLB assets, omitting legacy glTF 1.0, KHR_interactivity
 * (flowGraph), MSFT_audio_emitter (webAudio), and KHR_gaussian_splatting. */
import "@babylonjs/loaders/glTF/2.0/glTFLoader";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_clearcoat";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_emissive_strength";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_ior";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_specular";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_transmission";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_volume";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_sheen";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_unlit";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_anisotropy";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_iridescence";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_mesh_quantization";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_texture_transform";
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_lights_punctual";
import "@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp";
import "@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_avif";
import "@babylonjs/loaders/glTF/2.0/Extensions/EXT_mesh_gpu_instancing";
import "@babylonjs/loaders/glTF/2.0/Extensions/ExtrasAsMetadata";
