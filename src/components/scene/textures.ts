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

/** Stamps soft round spots into one or more fields (wrapping), calling `apply` with a 0-1 weight. */
function stampSpots(
  size: number,
  count: number,
  random: () => number,
  radius: () => number,
  apply: (index: number, weight: number, spot: number) => void,
) {
  for (let n = 0; n < count; n += 1) {
    const cx = random() * size;
    const cy = random() * size;
    const r = radius();
    const stretch = 0.6 + random() * 0.8;
    const reach = Math.ceil(r * Math.max(1, stretch) + 1);
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        const d = Math.hypot((dx + 0.5 - (cx % 1)) / stretch, dy + 0.5 - (cy % 1)) / (r + 0.5);
        if (d >= 1) continue;
        const x = (Math.floor(cx) + dx + size) % size;
        const y = (Math.floor(cy) + dy + size) % size;
        apply(y * size + x, 1 - d * d, n);
      }
    }
  }
}

/** Bilinear, wrapping upsample of a square field: low-frequency layers are generated small. */
function upsample(field: Float32Array, from: number, to: number): Float32Array {
  const out = new Float32Array(to * to);
  const ratio = from / to;
  for (let y = 0; y < to; y += 1) {
    const fy = y * ratio;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const r0 = y0 * from;
    const r1 = ((y0 + 1) % from) * from;
    for (let x = 0; x < to; x += 1) {
      const fx = x * ratio;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const x1 = (x0 + 1) % from;
      const top = field[r0 + x0] + (field[r0 + x1] - field[r0 + x0]) * tx;
      const bottom = field[r1 + x0] + (field[r1 + x1] - field[r1 + x0]) * tx;
      out[y * to + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/** Ridged noise: thin, branching lines where a warped fractal field crosses its midpoint. */
function crackField(size: number, period: number, seed: number, width: number): Float32Array {
  const base = fbmField(size, period, 3, seed, 0.55);
  const warp = upsample(fbmField(size / 4, period * 2, 2, seed + 1, 0.5), size / 4, size);
  const lines = new Float32Array(size * size);
  for (let index = 0; index < lines.length; index += 1) {
    const ridge = Math.abs(base[index] + (warp[index] - 0.5) * 0.12 - 0.5);
    lines[index] = Math.max(0, 1 - ridge / width);
  }
  return lines;
}

function rgbTexture(r: Float32Array, g: Float32Array, b: Float32Array, size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let index = 0; index < r.length; index += 1) {
    data[index * 4] = Math.max(0, Math.min(255, r[index]));
    data[index * 4 + 1] = Math.max(0, Math.min(255, g[index]));
    data[index * 4 + 2] = Math.max(0, Math.min(255, b[index]));
    data[index * 4 + 3] = 255;
  }
  return toTexture(data, size, true, [1, 1]);
}

/**
 * Apron concrete, one 20 m tile of 4 x 4 cast slabs (5 m each): sawn joints with dark, slightly
 * ragged sealant and chipped arrises, per-slab tone (a few newer, paler replacement slabs), hairline
 * cracks, exposed aggregate, and oil drips and fuel stains that are darker and glossier than the slab.
 */
function generateSlabs(): PbrSet {
  const size = 512;
  const slabs = 4;
  const cell = size / slabs;
  const random = seeded(109);
  // Fine layers at full size; broad ones are generated at 128 px and upsampled (5x cheaper overall).
  const grain = fbmField(size, 64, 2, 101, 0.55);
  const jag = fbmField(size / 2, 32, 2, 113, 0.5);
  const cloud = upsample(fbmField(128, 4, 4, 103, 0.55), 128, size);
  const wear = upsample(fbmField(128, 8, 4, 107, 0.6), 128, size);
  const crackMask = upsample(fbmField(128, 4, 2, 131, 0.5), 128, size);
  const cracks = crackField(size, 3, 127, 0.012);
  const slabTone = Array.from({ length: slabs * slabs }, () => (random() < 0.18 ? 0.1 + random() * 0.06 : random() * 0.1 - 0.05));
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const warmth = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const jx = Math.min(x % cell, cell - (x % cell));
      const jy = Math.min(y % cell, cell - (y % cell));
      const ragged = jag[(y >> 1) * (size / 2) + (x >> 1)];
      const toJoint = Math.min(jx, jy) + (ragged - 0.5) * 1.4;
      const joint = toJoint < 1.1 ? 1 : 0;
      // Chipped arrises: a narrow, rougher, slightly darker band along each joint.
      const arris = joint ? 0 : Math.max(0, 1 - toJoint / 3.5) * (ragged > 0.55 ? 1 : 0.35);
      const slab = slabTone[Math.floor(y / cell) * slabs + Math.floor(x / cell)];
      const crack = cracks[index] * (crackMask[index] > 0.66 ? 0.6 : 0) * (1 - joint);
      const grime = Math.max(0, wear[index] - 0.55) * 1.6;
      height[index] = grain[index] * 0.45 - joint * 0.9 - arris * 0.25 - crack * 0.5;
      tone[index] =
        0.6 + slab + (cloud[index] - 0.5) * 0.16 + (grain[index] - 0.5) * 0.16 - grime * 0.2 - arris * 0.1 - crack * 0.3 - joint * 0.42;
      rough[index] = 0.86 + (grain[index] - 0.5) * 0.12 - joint * 0.1;
      warmth[index] = grime * 0.5;
    }
  }
  // Exposed aggregate: small light and dark stones.
  stampSpots(size, 9000, random, () => 0.4 + random() ** 2 * 1.1, (index, weight) => {
    tone[index] += (random() < 0.5 ? 0.05 : -0.08) * weight;
    height[index] += 0.12 * weight;
  });
  // Oil drips and fuel stains: dark, warm-tinted, soft-edged; a few large ones. Dried into the
  // concrete they stay matte (a glossy stain mirrors the bright sky at grazing angles and reads as
  // snow or standing water).
  stampSpots(size, 70, random, () => (random() < 0.12 ? 9 + random() * 14 : 1.5 + random() * 5), (index, weight) => {
    const stain = Math.min(1, weight * 1.5);
    tone[index] -= 0.2 * stain;
    rough[index] -= 0.04 * stain;
    warmth[index] += 0.6 * stain;
  });
  const r = new Float32Array(size * size);
  const g = new Float32Array(size * size);
  const b = new Float32Array(size * size);
  for (let index = 0; index < tone.length; index += 1) {
    const t = Math.max(0, Math.min(1, tone[index]));
    const w = Math.min(1, warmth[index]);
    // Weathered light-grey concrete, slightly warm; stains lean brown.
    r[index] = 40 + t * 150 + w * 6;
    g[index] = 41 + t * 148 + w * 2;
    b[index] = 40 + t * 142 - w * 6;
  }
  return { map: rgbTexture(r, g, b, size), normalMap: normalMap(height, size, 3.2, [1, 1]), roughnessMap: grayMap(rough, size, [1, 1]) };
}

/** Airfield grass, one 9 m tile: dense mown turf, clumps, clover patches, dry straw and bare spots. */
function generateGrass(): PbrSet {
  const size = 256;
  const random = seeded(229);
  const blades = fbmField(size, 128, 2, 211, 0.7);
  const tufts = fbmField(size, 32, 2, 217, 0.6);
  const clumps = fbmField(size, 8, 3, 223, 0.55);
  const dry = fbmField(size, 4, 3, 227, 0.5);
  const r = new Float32Array(size * size);
  const g = new Float32Array(size * size);
  const b = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  for (let index = 0; index < r.length; index += 1) {
    const dryness = Math.min(1, Math.max(0, dry[index] - 0.48) * 2.2);
    const shade = 0.55 + blades[index] * 0.5 + (tufts[index] - 0.5) * 0.35 + (clumps[index] - 0.5) * 0.3;
    r[index] = (50 + 78 * dryness) * shade;
    g[index] = (82 + 38 * dryness) * shade;
    b[index] = (34 + 14 * dryness) * shade;
    height[index] = blades[index] * 0.6 + tufts[index] * 0.4;
    rough[index] = 0.92 + blades[index] * 0.08;
  }
  // Clover and weeds: darker, bluer-green rosettes; a few pale flower heads; bare soil spots.
  stampSpots(size, 160, random, () => 1 + random() * 3, (index, weight) => {
    r[index] *= 1 - 0.3 * weight;
    g[index] *= 1 - 0.12 * weight;
    b[index] *= 1 + 0.1 * weight;
  });
  stampSpots(size, 220, random, () => 0.5, (index, weight) => {
    r[index] += 70 * weight;
    g[index] += 66 * weight;
    b[index] += 50 * weight;
  });
  stampSpots(size, 6, random, () => 3 + random() * 5, (index, weight) => {
    const soil = Math.min(1, weight * 1.4);
    r[index] = r[index] * (1 - soil) + 96 * soil;
    g[index] = g[index] * (1 - soil) + 84 * soil;
    b[index] = b[index] * (1 - soil) + 64 * soil;
  });
  return { map: rgbTexture(r, g, b, size), normalMap: normalMap(height, size, 3, [1, 1]), roughnessMap: grayMap(rough, size, [1, 1]) };
}

/** Taxiway and runway asphalt, one 6 m tile: dark binder, light chippings, sealed cracks, repair patches. */
function generateAsphalt(): PbrSet {
  const size = 256;
  const random = seeded(313);
  const aggregate = fbmField(size, 128, 2, 307, 0.65);
  const patch = fbmField(size, 4, 3, 311, 0.55);
  const cracks = crackField(size, 2, 317, 0.018);
  const crackMask = fbmField(size, 4, 2, 331, 0.5);
  const tone = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  for (let index = 0; index < tone.length; index += 1) {
    const seal = cracks[index] * (crackMask[index] > 0.55 ? 1 : 0);
    tone[index] = 0.3 + aggregate[index] * 0.3 + (patch[index] - 0.5) * 0.3 - seal * 0.28;
    height[index] = aggregate[index] - seal * 0.4;
    rough[index] = 0.9 + aggregate[index] * 0.08 - seal * 0.35;
  }
  // Light chippings in the surface course.
  stampSpots(size, 2600, random, () => 0.35 + random() * 0.6, (index, weight) => {
    tone[index] += 0.22 * weight;
    height[index] += 0.3 * weight;
  });
  for (let index = 0; index < tone.length; index += 1) tone[index] = Math.max(0, Math.min(1, tone[index]));
  return {
    map: colorMap(tone, size, [22, 23, 24], [128, 127, 124], [1, 1]),
    normalMap: normalMap(height, size, 3.4, [1, 1]),
    roughnessMap: grayMap(rough, size, [1, 1]),
  };
}

/**
 * Tileable noise for the sky's clouds, generated once (256 x 256, four independent channels):
 * R broad cloud masses, G fine erosion detail, B domain-warp field, A streaky cirrus.
 * Sampling a mip-mapped texture is far cheaper per pixel than evaluating noise in the shader, and
 * the mip chain keeps distant clouds near the horizon from shimmering.
 */
function generateCloudNoise(): Pick<PbrSet, 'map'> {
  const size = 256;
  const channels = [fbmField(size, 4, 6, 401, 0.52), fbmField(size, 16, 4, 409, 0.55), fbmField(size, 4, 3, 419, 0.5), fbmField(size, 8, 5, 421, 0.6)];
  const data = new Uint8Array(size * size * 4);
  for (let index = 0; index < size * size; index += 1) {
    for (let c = 0; c < 4; c += 1) data[index * 4 + c] = Math.max(0, Math.min(255, channels[c][index] * 255));
  }
  return { map: toTexture(data, size, false, [1, 1]) };
}

/*
 * Generation runs off the main thread.
 *
 * Generating every set costs about 0.9 s of CPU, which used to block the page while the scene
 * mounted. Now each make* call returns at once with textures holding a tiny placeholder (the set's
 * average colour, a flat normal), and the real pixels are generated in a background worker and
 * swapped in when ready: each texture gets a new image source, which three uploads as a fresh GPU
 * texture. Materials keep the same texture objects, so nothing recompiles.
 *
 * Callers get clones with their own tiling repeat; clones share the image (and the GPU upload),
 * so a repeat costs nothing. If workers are unavailable, generation falls back to the main thread,
 * one set per task, after the first frames.
 */

/** The generators, by name: run in the worker (see textureWorker.ts), or here as a fallback. */
export const GENERATORS = {
  whiteConcrete: generateWhiteConcrete,
  carpet: () => generateCarpet([1, 1]),
  upholstery: () => generateUpholstery([1, 1]),
  slabs: generateSlabs,
  grass: generateGrass,
  asphalt: generateAsphalt,
  clouds: generateCloudNoise,
} satisfies Record<string, () => Partial<PbrSet>>;

export type SetName = keyof typeof GENERATORS;
type Channel = keyof PbrSet;

/** Placeholder pixels while a set generates: average albedo, flat normal, matte. */
const PLACEHOLDER_ALBEDO: Record<SetName, [number, number, number, number]> = {
  whiteConcrete: [236, 234, 228, 255],
  carpet: [112, 16, 26, 255],
  upholstery: [128, 128, 128, 255],
  slabs: [128, 129, 126, 255],
  grass: [70, 96, 44, 255],
  asphalt: [60, 60, 61, 255],
  // Clouds: zero density, so the sky starts clear and the clouds fade in.
  clouds: [0, 128, 128, 0],
};
const CHANNELS: Record<SetName, Channel[]> = {
  whiteConcrete: ['map', 'normalMap', 'roughnessMap'],
  carpet: ['map', 'normalMap', 'roughnessMap'],
  upholstery: ['normalMap', 'roughnessMap'],
  slabs: ['map', 'normalMap', 'roughnessMap'],
  grass: ['map', 'normalMap', 'roughnessMap'],
  asphalt: ['map', 'normalMap', 'roughnessMap'],
  clouds: ['map'],
};
const SRGB_CHANNELS = new Set<Channel>(['map']);

function placeholder(name: SetName, channel: Channel): THREE.DataTexture {
  const pixel = channel === 'map' ? PLACEHOLDER_ALBEDO[name] : channel === 'normalMap' ? [128, 128, 255, 255] : [230, 230, 230, 255];
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) data.set(pixel, i * 4);
  return toTexture(data, 4, SRGB_CHANNELS.has(channel) && name !== 'clouds', [1, 1]);
}

export interface GeneratedImage {
  data: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
}

interface Entry {
  base: Partial<Record<Channel, THREE.DataTexture>>;
  clones: Partial<Record<Channel, THREE.Texture>>[];
}

const entries = new Map<SetName, Entry>();

function applyImages(entry: Entry, images: Partial<Record<Channel, GeneratedImage>>) {
  for (const [channel, image] of Object.entries(images) as [Channel, GeneratedImage][]) {
    const source = new THREE.Source(image);
    for (const set of [entry.base, ...entry.clones]) {
      const texture = set[channel];
      if (!texture) continue;
      texture.source = source;
      texture.needsUpdate = true;
    }
  }
}

/** Runs a generator and returns its raw pixels (used by the worker and by the fallback). */
export function generateImages(name: SetName): Partial<Record<Channel, GeneratedImage>> {
  const set = GENERATORS[name]() as Partial<Record<Channel, THREE.DataTexture>>;
  const images: Partial<Record<Channel, GeneratedImage>> = {};
  for (const [channel, texture] of Object.entries(set) as [Channel, THREE.DataTexture][]) {
    const { data, width, height } = texture.image as GeneratedImage;
    images[channel] = { data, width, height };
  }
  return images;
}

let workers: Worker[] | null = null;
let nextWorker = 0;

function spawnWorkers(): Worker[] {
  if (workers) return workers;
  workers = [];
  if (typeof Worker === 'undefined') return workers;
  const count = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  try {
    for (let i = 0; i < count; i += 1) {
      const worker = new Worker(new URL('./textureWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ name: SetName; images: Partial<Record<Channel, GeneratedImage>> }>) => {
        const entry = entries.get(event.data.name);
        if (entry && !generatedNames.has(event.data.name)) applyImages(entry, event.data.images);
        generatedNames.add(event.data.name);
      };
      worker.onerror = () => {
        // A worker that cannot start: generate its queue here instead.
        worker.terminate();
        workers = workers?.filter((w) => w !== worker) ?? [];
        for (const name of entries.keys()) if (!generatedNames.has(name)) generateHere(name);
      };
      workers.push(worker);
    }
  } catch {
    workers = [];
  }
  return workers;
}

const generatedNames = new Set<SetName>();
const fallbackQueue: SetName[] = [];

function generateHere(name: SetName) {
  if (fallbackQueue.includes(name)) return;
  fallbackQueue.push(name);
  if (fallbackQueue.length > 1) return;
  const step = () => {
    const next = fallbackQueue[0];
    const entry = entries.get(next);
    if (entry && !generatedNames.has(next)) {
      applyImages(entry, generateImages(next));
      generatedNames.add(next);
    }
    fallbackQueue.shift();
    if (fallbackQueue.length) window.setTimeout(step, 0);
  };
  window.setTimeout(step, 0);
}

function request(name: SetName) {
  const pool = spawnWorkers();
  if (!pool.length) {
    generateHere(name);
    return;
  }
  pool[nextWorker % pool.length].postMessage(name);
  nextWorker += 1;
}

/** Shared textures for a set (placeholders until generated), cloned with their own repeat. */
function shared(name: SetName, repeat: [number, number]): Partial<Record<Channel, THREE.Texture>> {
  let entry = entries.get(name);
  if (!entry) {
    entry = { base: {}, clones: [] };
    for (const channel of CHANNELS[name]) entry.base[channel] = placeholder(name, channel);
    entries.set(name, entry);
    request(name);
  }
  const copy: Partial<Record<Channel, THREE.Texture>> = {};
  for (const [channel, texture] of Object.entries(entry.base) as [Channel, THREE.Texture][]) {
    const clone = texture.clone();
    clone.repeat.set(repeat[0], repeat[1]);
    copy[channel] = clone;
  }
  entry.clones.push(copy);
  return copy;
}

/** The white concrete set, shared by every interior concrete surface (see whiteConcrete.ts). */
export function makeWhiteConcrete(): PbrSet {
  return shared('whiteConcrete', [1, 1]) as PbrSet;
}

export function makeCarpet(repeat: [number, number]): PbrSet {
  return shared('carpet', repeat) as PbrSet;
}

export function makeUpholstery(repeat: [number, number]): Omit<PbrSet, 'map'> {
  return shared('upholstery', repeat) as Omit<PbrSet, 'map'>;
}

export function makeSlabs(repeat: [number, number]): PbrSet {
  return shared('slabs', repeat) as PbrSet;
}

export function makeGrass(repeat: [number, number]): PbrSet {
  return shared('grass', repeat) as PbrSet;
}

export function makeAsphalt(repeat: [number, number]): PbrSet {
  return shared('asphalt', repeat) as PbrSet;
}

/**
 * Tileable noise for the sky's clouds (see generateCloudNoise): non-colour data, lightly
 * anisotropic so the cloud deck stays sharp toward the horizon.
 */
export function makeCloudNoise(): THREE.Texture {
  const texture = shared('clouds', [1, 1]).map as THREE.Texture;
  texture.anisotropy = 4;
  return texture;
}
