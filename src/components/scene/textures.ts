import * as THREE from 'three';

/*
 * Procedural PBR texture sets, generated once at load. Everything here tiles seamlessly, so the
 * scene ships no binary image assets and makes no network requests for materials.
 */

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise: lattice of `period` cells that wraps at the edges. */
function makeLattice(period: number, random: () => number): Float32Array {
  const lattice = new Float32Array(period * period);
  for (let index = 0; index < lattice.length; index += 1) lattice[index] = random();
  return lattice;
}

function sampleLattice(lattice: Float32Array, period: number, u: number, v: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((x0 % period) + period) % period;
  const iy0 = ((y0 % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;
  const a = lattice[iy0 * period + ix0];
  const b = lattice[iy0 * period + ix1];
  const c = lattice[iy1 * period + ix0];
  const d = lattice[iy1 * period + ix1];
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal noise field in [0, 1], `size` x `size`, tileable. */
function fbmField(size: number, basePeriod: number, octaves: number, seed: number, gain = 0.5): Float32Array {
  const random = seeded(seed);
  const layers = Array.from({ length: octaves }, (_, octave) => {
    const period = basePeriod * 2 ** octave;
    return { period, lattice: makeLattice(period, random), amplitude: gain ** octave };
  });
  const total = layers.reduce((sum, layer) => sum + layer.amplitude, 0);
  const field = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let value = 0;
      for (const layer of layers) {
        value += sampleLattice(layer.lattice, layer.period, x / size, y / size) * layer.amplitude;
      }
      field[y * size + x] = value / total;
    }
  }
  return field;
}

function toTexture(data: Uint8Array<ArrayBuffer>, size: number, srgb: boolean, repeat: [number, number]): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Tangent-space normal map from a height field (central differences, wrapping). */
function normalMap(height: Float32Array, size: number, strength: number, repeat: [number, number]): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const left = height[y * size + ((x - 1 + size) % size)];
      const right = height[y * size + ((x + 1) % size)];
      const down = height[((y - 1 + size) % size) * size + x];
      const up = height[((y + 1) % size) * size + x];
      const nx = (left - right) * strength;
      const ny = (down - up) * strength;
      const length = Math.hypot(nx, ny, 1);
      const offset = (y * size + x) * 4;
      data[offset] = ((nx / length) * 0.5 + 0.5) * 255;
      data[offset + 1] = ((ny / length) * 0.5 + 0.5) * 255;
      data[offset + 2] = ((1 / length) * 0.5 + 0.5) * 255;
      data[offset + 3] = 255;
    }
  }
  return toTexture(data, size, false, repeat);
}

function grayMap(values: Float32Array, size: number, repeat: [number, number]): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let index = 0; index < values.length; index += 1) {
    const value = Math.max(0, Math.min(255, values[index] * 255));
    data[index * 4] = value;
    data[index * 4 + 1] = value;
    data[index * 4 + 2] = value;
    data[index * 4 + 3] = 255;
  }
  return toTexture(data, size, false, repeat);
}

function colorMap(
  values: Float32Array,
  size: number,
  dark: [number, number, number],
  light: [number, number, number],
  repeat: [number, number],
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let index = 0; index < values.length; index += 1) {
    const t = values[index];
    data[index * 4] = dark[0] + (light[0] - dark[0]) * t;
    data[index * 4 + 1] = dark[1] + (light[1] - dark[1]) * t;
    data[index * 4 + 2] = dark[2] + (light[2] - dark[2]) * t;
    data[index * 4 + 3] = 255;
  }
  return toTexture(data, size, true, repeat);
}

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

/**
 * TWA-style white concrete: an off-white, matte, finely speckled surface (exposed fine aggregate),
 * with faint broad mottling. The speckles are small pits with darker, greyer grains in them, so
 * grazing light picks out the grain and the surface reads as concrete rather than paint.
 */
function generateWhiteConcrete(): PbrSet {
  const size = 512;
  const random = seeded(4242);
  const broad = fbmField(size, 3, 4, 31, 0.55);
  const grain = fbmField(size, 128, 2, 37, 0.5);
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  for (let index = 0; index < height.length; index += 1) {
    height[index] = broad[index] * 0.25 + grain[index] * 0.35;
    tone[index] = 0.9 + (broad[index] - 0.5) * 0.12 + (grain[index] - 0.5) * 0.06;
    rough[index] = 0.86 + grain[index] * 0.1;
  }
  // Aggregate grains: small soft dots, mostly darker and greyer, a few lighter.
  const grains = 26000;
  for (let n = 0; n < grains; n += 1) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = 0.55 + random() ** 2.2 * 1.6;
    const darkness = random() < 0.85 ? 0.18 + random() * 0.32 : -0.08;
    const reach = Math.ceil(radius + 1);
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        const falloff = 1 - Math.hypot(dx + 0.5 - (cx % 1), dy + 0.5 - (cy % 1)) / (radius + 0.5);
        if (falloff <= 0) continue;
        const x = (Math.floor(cx) + dx + size) % size;
        const y = (Math.floor(cy) + dy + size) % size;
        const index = y * size + x;
        const weight = Math.min(1, falloff * 1.6);
        tone[index] -= darkness * weight;
        height[index] -= 0.22 * weight * (0.5 + radius / 2);
        rough[index] += 0.04 * weight;
      }
    }
  }
  for (let index = 0; index < tone.length; index += 1) tone[index] = Math.min(1, Math.max(0, tone[index]));
  return {
    map: colorMap(tone, size, [150, 146, 138], [247, 245, 239], [1, 1]),
    normalMap: normalMap(height, size, 2.4, [1, 1]),
    roughnessMap: grayMap(rough, size, [1, 1]),
  };
}

/** Dense cut-pile crimson carpet: tufted fibre noise with a faint tonal cloud. */
function generateCarpet(repeat: [number, number]): PbrSet {
  const size = 512;
  const fibre = fbmField(size, 128, 2, 37, 0.6);
  const tuft = fbmField(size, 64, 2, 41, 0.5);
  const cloud = fbmField(size, 4, 3, 53, 0.5);
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  for (let index = 0; index < height.length; index += 1) {
    height[index] = fibre[index] * 0.6 + tuft[index] * 0.4;
    tone[index] = 0.25 + fibre[index] * 0.45 + cloud[index] * 0.3;
    rough[index] = 0.88 + fibre[index] * 0.12;
  }
  return {
    map: colorMap(tone, size, [74, 8, 16], [150, 22, 34], repeat),
    normalMap: normalMap(height, size, 4.2, repeat),
    roughnessMap: grayMap(rough, size, repeat),
  };
}

/** Wool-blend upholstery: a tight basket weave with slubs. */
function generateUpholstery(repeat: [number, number]): Omit<PbrSet, 'map'> {
  const size = 256;
  const slub = fbmField(size, 32, 2, 71, 0.5);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const threads = 64;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x / size) * threads * Math.PI * 2;
      const v = (y / size) * threads * Math.PI * 2;
      const over = Math.sin(u) * Math.sin(v * 0.5) > 0 ? Math.abs(Math.sin(v)) : Math.abs(Math.sin(u));
      const index = y * size + x;
      height[index] = over * 0.7 + slub[index] * 0.3;
      rough[index] = 0.7 + over * 0.15;
    }
  }
  return {
    normalMap: normalMap(height, size, 2.2, repeat),
    roughnessMap: grayMap(rough, size, repeat),
  };
}


/*
 * Generating a texture set costs ~130 ms of main-thread time, so each one is generated once and
 * shared. Callers get clones with their own tiling repeat; clones share the image (and the GPU
 * upload), so a repeat costs nothing.
 */
const generated = new Map<string, Partial<PbrSet>>();

function shared<T extends Partial<PbrSet>>(key: string, generate: () => T, repeat: [number, number]): T {
  let base = generated.get(key) as T | undefined;
  if (!base) {
    base = generate();
    generated.set(key, base);
  }
  const copy = {} as T;
  for (const [name, texture] of Object.entries(base) as [keyof T, THREE.Texture][]) {
    const clone = texture.clone();
    clone.repeat.set(repeat[0], repeat[1]);
    copy[name] = clone as T[keyof T];
  }
  return copy;
}

/** The white concrete set, shared by every interior concrete surface (see whiteConcrete.ts). */
export function makeWhiteConcrete(): PbrSet {
  return shared('whiteConcrete', generateWhiteConcrete, [1, 1]);
}

export function makeCarpet(repeat: [number, number]): PbrSet {
  return shared('carpet', () => generateCarpet([1, 1]), repeat);
}

export function makeUpholstery(repeat: [number, number]): Omit<PbrSet, 'map'> {
  return shared('upholstery', () => generateUpholstery([1, 1]), repeat);
}

/**
 * Cut-pile carpet as a fabric, not a hard floor: no mirror-like specular (fibres scatter light),
 * a faint, rough sheen that only rises at grazing angles, and low environment reflection.
 */
export function makeCarpetMaterial(set: PbrSet, normalStrength = 0.7): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    map: set.map,
    normalMap: set.normalMap,
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    roughnessMap: set.roughnessMap,
    roughness: 1,
    metalness: 0,
    specularIntensity: 0.08,
    sheen: 0.55,
    sheenColor: new THREE.Color('#7A1621'),
    sheenRoughness: 0.9,
    envMapIntensity: 0.3,
  });
}

/** Apron concrete: 4 x 4 slabs per tile with sealed joints, per-slab tone, wear and stains. */
function generateSlabs(repeat: [number, number]): PbrSet {
  // Seen from 40 m or more, so 256 px (about 8 cm per pixel on a 20 m tile) is plenty.
  const size = 256;
  const slabs = 4;
  const cell = size / slabs;
  const grain = fbmField(size, 32, 3, 101, 0.5);
  const cloud = fbmField(size, 4, 4, 103, 0.55);
  const stain = fbmField(size, 8, 4, 107, 0.6);
  const random = seeded(109);
  const slabTone = Array.from({ length: slabs * slabs }, () => random() * 0.16 - 0.08);
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const jx = Math.min(x % cell, cell - (x % cell));
      const jy = Math.min(y % cell, cell - (y % cell));
      const joint = Math.min(jx, jy) < 1 ? 1 : 0;
      const slab = slabTone[Math.floor(y / cell) * slabs + Math.floor(x / cell)];
      const oil = Math.max(0, stain[index] - 0.62) * 2.2;
      height[index] = grain[index] * 0.4 - joint * 0.45;
      tone[index] = 0.62 + slab * 0.6 + cloud[index] * 0.18 + grain[index] * 0.08 - oil * 0.35 - joint * 0.12;
      rough[index] = 0.82 + grain[index] * 0.12 - oil * 0.3;
    }
  }
  return {
    map: colorMap(tone, size, [96, 98, 96], [212, 212, 205], repeat),
    normalMap: normalMap(height, size, 2.4, repeat),
    roughnessMap: grayMap(rough, size, repeat),
  };
}

/** Airfield grass: mown turf with clumps and dry patches. */
function generateGrass(repeat: [number, number]): PbrSet {
  const size = 256;
  const blades = fbmField(size, 64, 2, 211, 0.6);
  const clumps = fbmField(size, 8, 3, 223, 0.55);
  const dry = fbmField(size, 4, 3, 227, 0.5);
  const tone = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const data = new Uint8Array(size * size * 4);
  for (let index = 0; index < tone.length; index += 1) {
    const dryness = Math.max(0, dry[index] - 0.5) * 1.6;
    const shade = 0.35 + blades[index] * 0.4 + clumps[index] * 0.25;
    // Blend between green turf and straw-coloured dry grass.
    data[index * 4] = (62 + 70 * dryness) * shade * 1.6;
    data[index * 4 + 1] = (88 + 40 * dryness) * shade * 1.6;
    data[index * 4 + 2] = (44 + 20 * dryness) * shade * 1.4;
    data[index * 4 + 3] = 255;
    height[index] = blades[index] * 0.7 + clumps[index] * 0.3;
    rough[index] = 0.95;
  }
  const map = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat[0], repeat[1]);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return { map, normalMap: normalMap(height, size, 3, repeat), roughnessMap: grayMap(rough, size, repeat) };
}

/** Runway and taxiway asphalt: dark aggregate, rubber deposits, fine cracks. */
function generateAsphalt(repeat: [number, number]): PbrSet {
  const size = 256;
  const aggregate = fbmField(size, 128, 2, 307, 0.65);
  const patch = fbmField(size, 4, 3, 311, 0.55);
  const tone = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  for (let index = 0; index < tone.length; index += 1) {
    tone[index] = 0.28 + aggregate[index] * 0.35 + patch[index] * 0.25;
    height[index] = aggregate[index];
    rough[index] = 0.88 + aggregate[index] * 0.1;
  }
  return {
    map: colorMap(tone, size, [38, 39, 40], [130, 130, 128], repeat),
    normalMap: normalMap(height, size, 3.2, repeat),
    roughnessMap: grayMap(rough, size, repeat),
  };
}

export function makeSlabs(repeat: [number, number]): PbrSet {
  return shared('slabs', () => generateSlabs([1, 1]), repeat);
}

export function makeGrass(repeat: [number, number]): PbrSet {
  return shared('grass', () => generateGrass([1, 1]), repeat);
}

export function makeAsphalt(repeat: [number, number]): PbrSet {
  return shared('asphalt', () => generateAsphalt([1, 1]), repeat);
}

/**
 * Breaks up visible tiling on large surfaces: modulates the albedo with low-frequency value noise
 * sampled in world space, so neighbouring tiles of the same texture never look identical.
 */
export function addMacroVariation<T extends THREE.MeshStandardMaterial>(material: T, scale: number, strength: number): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uMacroScale = { value: scale };
    shader.uniforms.uMacroStrength = { value: strength };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMacroWorld;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvMacroWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vMacroWorld;
uniform float uMacroScale;
uniform float uMacroStrength;
float macroHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float macroNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(macroHash(i), macroHash(i + vec2(1.0, 0.0)), u.x), mix(macroHash(i + vec2(0.0, 1.0)), macroHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
vec2 macroUv = vMacroWorld.xz * uMacroScale;
float macro = macroNoise(macroUv) * 0.6 + macroNoise(macroUv * 2.7 + 13.1) * 0.4;
diffuseColor.rgb *= 1.0 + uMacroStrength * (macro - 0.5);`,
      );
  };
  material.customProgramCacheKey = () => `macro-${scale}-${strength}`;
  return material;
}
