import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * The airfield's boundary woodland, seen 400-700 m away through the glass.
 *
 * Three tree types, each modelled once and drawn as one instanced mesh:
 *  - broadleaf: a short trunk under a crown of several lumpy foliage masses;
 *  - lime (tall, oval broadleaf): a stacked, narrower crown;
 *  - pine: a trunk with ragged, stacked whorls of dark needles.
 * Foliage masses are noise-displaced spheres with smooth normals, so the sun models each clump.
 * Ambient occlusion is baked into vertex colours (crowns darken toward their base and core, the
 * outer leaves catch the light), with a per-vertex speckle that reads as leaf texture. Every
 * instance gets its own size, lean, yaw and a slight shift in hue and brightness.
 *
 * Budget: about 150k triangles on desktops, half that on phones, in six instanced draw calls.
 *
 * Placement: a dense belt of mixed trees behind the runway in staggered, gappy rows, a second,
 * farther mass for depth (lighter models, it is mostly haze), and copses at the ends of the field.
 */

type Rgb = [number, number, number];

const linear = (hex: string): Rgb => {
  const color = new THREE.Color(hex);
  return [color.r, color.g, color.b];
};

const PALETTE = {
  bark: linear('#3A2E24'),
  broadleaf: linear('#4C6B2E'),
  lime: linear('#5C7A34'),
  pine: linear('#2E4A2E'),
};

/** Deterministic 3D value noise (cheap; used only while building geometry). */
function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const corner = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return lerp(
    lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), u), lerp(corner(0, 1, 0), corner(1, 1, 0), u), v),
    lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), u), lerp(corner(0, 1, 1), corner(1, 1, 1), u), v),
    w,
  );
}

interface Crown {
  /** Crown extent, for the ambient-occlusion gradient. */
  base: number;
  top: number;
  centre: THREE.Vector3;
}

/** Paints a part: foliage gets baked occlusion and speckle, bark a flat dark tone. */
function paint(geometry: THREE.BufferGeometry, color: Rgb, crown: Crown | null, seed: number): THREE.BufferGeometry {
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const colors = new Float32Array(position.count * 3);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i);
    let shade = 1;
    if (crown) {
      n.fromBufferAttribute(normal, i);
      const height = THREE.MathUtils.clamp((p.y - crown.base) / (crown.top - crown.base), 0, 1);
      out.copy(p).sub(crown.centre).normalize();
      const exposure = THREE.MathUtils.clamp(n.dot(out) * 0.5 + 0.5, 0, 1);
      const speckle = 0.78 + noise3(p.x * 2.6 + seed, p.y * 2.6, p.z * 2.6) * 0.44;
      shade = (0.42 + 0.58 * height ** 0.8) * (0.6 + 0.4 * exposure) * speckle;
    }
    colors[i * 3] = color[0] * shade;
    colors[i * 3 + 1] = color[1] * shade;
    colors[i * 3 + 2] = color[2] * shade;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** A lumpy foliage mass: a sphere pushed in and out by 3D noise, with smooth normals. */
function foliage(radius: number, centre: THREE.Vector3, squash: number, seed: number, detail: number): THREE.BufferGeometry {
  const geometry = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute('normal').deleteAttribute('uv'));
  const position = geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i).normalize();
    const bump = noise3(v.x * 1.7 + seed, v.y * 1.7 + seed * 0.3, v.z * 1.7) * 0.5 + noise3(v.x * 4.1, v.y * 4.1 + seed, v.z * 4.1) * 0.25;
    const r = radius * (0.78 + bump * 0.5);
    position.setXYZ(i, centre.x + v.x * r, centre.y + v.y * r * squash, centre.z + v.z * r);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function trunk(height: number, radius: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius * 0.7, radius, height, 6, 1, true).translate(0, height / 2, 0).deleteAttribute('uv');
}

function finish(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // Every part is indexed (foliage and whorls are welded with mergeVertices), so merge as is.
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Unable to merge tree geometry.');
  merged.computeBoundingSphere();
  return merged;
}

/** Broadleaf (oak, plane): about 10 m tall, a wide crown of 3-6 foliage masses. */
function broadleaf(masses: number, detail: number): THREE.BufferGeometry {
  const crown: Crown = { base: 3.2, top: 10.2, centre: new THREE.Vector3(0, 6.4, 0) };
  const parts = [paint(trunk(5, 0.42), PALETTE.bark, null, 0)];
  parts.push(paint(foliage(3.1, new THREE.Vector3(0, 6.6, 0), 0.82, 1.3, detail), PALETTE.broadleaf, crown, 1));
  for (let i = 0; i < masses - 1; i += 1) {
    const angle = (i / (masses - 1)) * Math.PI * 2 + 0.4;
    const reach = 2.1 + (i % 2) * 0.5;
    const centre = new THREE.Vector3(Math.cos(angle) * reach, 5.4 + ((i * 0.9) % 1.8), Math.sin(angle) * reach);
    parts.push(paint(foliage(2.1 + (i % 3) * 0.3, centre, 0.85, 3.1 + i * 2.7, detail), PALETTE.broadleaf, crown, i + 2));
  }
  return finish(parts);
}

/** Lime / tall broadleaf: about 13 m, a narrow oval crown of stacked masses. */
function lime(masses: number, detail: number): THREE.BufferGeometry {
  const crown: Crown = { base: 3, top: 13, centre: new THREE.Vector3(0, 8, 0) };
  const parts = [paint(trunk(5, 0.36), PALETTE.bark, null, 0)];
  for (let i = 0; i < masses; i += 1) {
    const t = i / Math.max(1, masses - 1);
    const centre = new THREE.Vector3(Math.sin(i * 2.3) * 0.7, 5 + t * 6, Math.cos(i * 2.3) * 0.7);
    const radius = 2.5 - Math.abs(t - 0.4) * 1.6;
    parts.push(paint(foliage(radius, centre, 1.05, 5.7 + i * 1.9, detail), PALETTE.lime, crown, i + 7));
  }
  return finish(parts);
}

/** Pine / spruce: about 14 m, ragged stacked whorls. */
function pine(whorls: number): THREE.BufferGeometry {
  const crown: Crown = { base: 2, top: 14, centre: new THREE.Vector3(0, 7.5, 0) };
  const parts = [paint(trunk(6, 0.3), PALETTE.bark, null, 0)];
  for (let i = 0; i < whorls; i += 1) {
    const t = i / whorls;
    const radius = 3.1 * (1 - t * 0.78);
    const height = 4.2 - t * 1.4;
    const cone = new THREE.ConeGeometry(radius, height, 8, 1, true).deleteAttribute('uv');
    const position = cone.attributes.position;
    const v = new THREE.Vector3();
    // Ragged outline: push each rim vertex in or out.
    for (let k = 0; k < position.count; k += 1) {
      v.fromBufferAttribute(position, k);
      const spread = Math.hypot(v.x, v.z);
      if (spread > 0.01) {
        const jitter = 0.75 + hash3(v.x * 3 + i, v.y * 3, v.z * 3) * 0.5;
        position.setXYZ(k, v.x * jitter, v.y - (jitter - 0.75) * 0.6, v.z * jitter);
      }
    }
    cone.translate(0, 3.2 + t * 9.4 + height / 2, 0);
    const merged = mergeVertices(cone);
    merged.computeVertexNormals();
    parts.push(paint(merged, PALETTE.pine, crown, i + 11));
  }
  return finish(parts);
}

/** Tints foliage per instance: mostly brightness, a little hue; bark barely changes. */
function instanceTint(random: () => number): THREE.Color {
  const brightness = 0.82 + random() * 0.36;
  const warmth = (random() - 0.5) * 0.14;
  return new THREE.Color(brightness * (1 + warmth), brightness, brightness * (1 - warmth * 0.6));
}

interface Planting {
  x: number;
  z: number;
  scale: number;
  kind: 0 | 1 | 2;
}

function plantings(density: number): { near: Planting[]; far: Planting[] } {
  let state = 11;
  const random = () => ((state = (state * 16807) % 2147483647) - 1) / 2147483646;
  const near: Planting[] = [];
  const far: Planting[] = [];
  const kind = (): 0 | 1 | 2 => {
    const r = random();
    return r < 0.48 ? 0 : r < 0.72 ? 1 : 2;
  };
  // Main belt behind the runway: three staggered rows; a slow noise opens gaps and clumps.
  for (let row = 0; row < 3; row += 1) {
    // The back rows are mostly hidden behind the front one, so they are sparser.
    for (let x = -1150; x < 1150; x += (row === 0 ? 9 : 14) / density) {
      const gap = Math.sin(x * 0.011 + row) * 0.5 + Math.sin(x * 0.037 + row * 2.1) * 0.5;
      if (gap < -0.55 + row * 0.1) continue;
      const z = -412 - row * 13 - random() * 9 + Math.sin(x * 0.006) * 14;
      near.push({ x: x + (random() - 0.5) * 7, z, scale: 0.95 + random() * 0.55 + (row === 1 ? 0.15 : 0), kind: kind() });
    }
  }
  // Copses at the ends of the field, beyond the runway thresholds.
  for (const [cx, cz, count] of [
    [-1000, -260, 26],
    [1020, -230, 26],
    [-960, -120, 14],
    [980, -110, 14],
  ] as const) {
    for (let i = 0; i < count * density; i += 1) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * 40;
      near.push({ x: cx + Math.cos(angle) * radius, z: cz + Math.sin(angle) * radius * 0.6, scale: 0.8 + random() * 0.6, kind: kind() });
    }
  }
  // Farther woodland, for depth: lighter models, mostly lost in haze.
  for (let i = 0; i < 220 * density; i += 1) {
    far.push({ x: -1300 + random() * 2600, z: -500 - random() * 160, scale: 0.9 + random() * 0.7, kind: kind() });
  }
  return { near, far };
}

function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, list: Planting[], apronY: number, seed: number): THREE.InstancedMesh {
  let state = seed;
  const random = () => ((state = (state * 16807) % 2147483647) - 1) / 2147483646;
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, list.length));
  mesh.count = list.length;
  const helper = new THREE.Object3D();
  list.forEach((tree, index) => {
    helper.position.set(tree.x, apronY - 0.2, tree.z);
    helper.rotation.set((random() - 0.5) * 0.06, random() * Math.PI * 2, (random() - 0.5) * 0.06);
    const s = tree.scale;
    helper.scale.set(s * (0.9 + random() * 0.2), s, s * (0.9 + random() * 0.2));
    helper.updateMatrix();
    mesh.setMatrixAt(index, helper.matrix);
    mesh.setColorAt(index, instanceTint(random));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export default function Woodland({ apronY, lite = false }: { apronY: number; lite?: boolean }) {
  const meshes = useMemo(() => {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const { near, far } = plantings(lite ? 0.6 : 1);
    // Near belt: ~330 triangles a tree. Far woodland (mostly haze): ~60. Phones use lighter models.
    const nearModels = lite ? [broadleaf(3, 1), lime(3, 1), pine(3)] : [broadleaf(4, 1), lime(3, 1), pine(4)];
    const farModels = [broadleaf(2, 0), lime(3, 0), pine(2)];
    const byKind = (list: Planting[], kind: number) => list.filter((tree) => tree.kind === kind);
    return [
      ...nearModels.map((model, kind) => instanced(model, material, byKind(near, kind), apronY, 101 + kind)),
      ...farModels.map((model, kind) => instanced(model, material, byKind(far, kind), apronY, 201 + kind)),
    ];
  }, [apronY, lite]);
  return (
    <group>
      {meshes.map((mesh, index) => (
        <primitive key={index} object={mesh} />
      ))}
    </group>
  );
}
