import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import Airliner from './Airliner';

/*
 * The inside of the maintenance hangar, seen 250 m away through its open doors.
 *
 * The sun and sky light everything outdoors, so the interior cannot use lit materials: it would
 * glow like the apron. Instead every interior surface and prop is unlit, with its lighting baked into
 * vertex colours from one simple model:
 *  - daylight spills in through the doors and falls off toward the back;
 *  - the vault and upper walls are darker than the floor;
 *  - faces turned up or toward the doors are brighter than faces turned away;
 *  - the high-bay lamps throw pools of light on the floor, and the jet shades the floor beneath it.
 * All of it is merged into one draw call, apart from the jet, the lamps and the lit office windows.
 *
 * Contents: an airliner in for maintenance with yellow docks at its nose, engines and tail; a
 * mezzanine of lit offices along the back wall; an overhead crane; a spare engine on its stand;
 * tool chests, workbenches, crates, a tug and painted floor markings.
 *
 * Hangar frame: floor at y = 0, 96 m wide (x), 56 m deep (z), doors open toward +z.
 */

const HALF_WIDTH = 47.4;
const BACK_Z = -27.4;
const FRONT_Z = 28;
/** Ceiling-mounted high-bay lamps (x, z), shared by the lamp geometry and the floor light pools. */
const LAMPS = [-30, -15, 0, 15, 30].flatMap((x) => [-14, 0, 14].map((z) => [x, z] as const));
/** Where the jet stands: nose toward the doors. */
const JET_Z = -1;

type Rgb = [number, number, number];

const smoothstep = (edge0: number, edge1: number, x: number) => THREE.MathUtils.smoothstep(x, edge0, edge1);

/** Overall interior brightness relative to daylight outside (vertex colours are linear). */
const EXPOSURE = 0.42;

/** Interior light level at a point, before surface orientation. */
function ambient(x: number, y: number, z: number): number {
  const daylight = 0.42 + 0.58 * smoothstep(BACK_Z, FRONT_Z, z) ** 1.6;
  const height = 1 - 0.45 * smoothstep(3, 34, y);
  const corners = 1 - 0.25 * smoothstep(30, HALF_WIDTH, Math.abs(x));
  return daylight * height * corners * EXPOSURE;
}

/** Bakes the interior lighting model into a part's vertex colours; strips normals and UVs. */
function bake(geometry: THREE.BufferGeometry, color: Rgb, gain = 1): THREE.BufferGeometry {
  const part = geometry.index ? geometry.toNonIndexed() : geometry;
  if (!part.attributes.normal) part.computeVertexNormals();
  const position = part.attributes.position;
  const normal = part.attributes.normal;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    // Up-facing and door-facing faces catch more light.
    const facing = 0.62 + 0.28 * Math.max(0, normal.getY(i)) + 0.18 * normal.getZ(i) - 0.12 * Math.max(0, -normal.getY(i));
    const level = ambient(x, y, z) * facing * gain;
    colors[i * 3] = color[0] * level;
    colors[i * 3 + 1] = color[1] * level;
    colors[i * 3 + 2] = color[2] * level;
  }
  part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  part.deleteAttribute('normal');
  if (part.attributes.uv) part.deleteAttribute('uv');
  return part;
}

/** The floor: light-grey epoxy, door spill, lamp pools and the jet's shade, at 1 m resolution. */
function floor(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(HALF_WIDTH * 2, FRONT_Z - BACK_Z, 96, 56)
    .rotateX(-Math.PI / 2)
    .translate(0, 0.04, (FRONT_Z + BACK_Z) / 2);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    let light = ambient(x, 0, z) * 0.34;
    for (const [lx, lz] of LAMPS) light += 0.022 * Math.exp(-((x - lx) ** 2 + (z - lz) ** 2) / 30);
    // Shade under the fuselage and wings.
    const underFuselage = Math.abs(x) < 3.2 && z > JET_Z - 22 && z < JET_Z + 22 ? 0.55 : 1;
    const underWing = Math.abs(x) < 27 && z > JET_Z - 1 - Math.abs(x) * 0.22 && z < JET_Z + 7 - Math.abs(x) * 0.22 ? 0.75 : 1;
    light *= Math.min(underFuselage, underWing);
    colors.set([light * 0.92, light * 0.97, light * 0.95], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.deleteAttribute('normal');
  geometry.deleteAttribute('uv');
  return geometry.toNonIndexed();
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** A scaffold dock: a deck on four legs with guard rails on three sides. */
function dock(width: number, depth: number, height: number, x: number, z: number, openSide: 'x+' | 'x-' | 'z+' | 'z-'): THREE.BufferGeometry[] {
  const parts = [box(width, 0.3, depth, x, height, z)];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(box(0.2, height, 0.2, x + sx * (width / 2 - 0.15), height / 2, z + sz * (depth / 2 - 0.15)));
  // Diagonal bracing reads as a lattice at a distance: two cross bars per long side.
  parts.push(box(width, 0.12, 0.12, x, height * 0.5, z - depth / 2 + 0.1), box(width, 0.12, 0.12, x, height * 0.5, z + depth / 2 - 0.1));
  const rail = (w: number, d: number, rx: number, rz: number) => parts.push(box(w, 0.08, d, rx, height + 1.1, rz), box(w, 0.08, d, rx, height + 0.55, rz));
  if (openSide !== 'z-') rail(width, 0.08, x, z - depth / 2);
  if (openSide !== 'z+') rail(width, 0.08, x, z + depth / 2);
  if (openSide !== 'x-') rail(0.08, depth, x - width / 2, z);
  if (openSide !== 'x+') rail(0.08, depth, x + width / 2, z);
  return parts;
}

const COLORS = {
  wall: [0.36, 0.37, 0.37] as Rgb,
  soffit: [0.3, 0.31, 0.32] as Rgb,
  steel: [0.16, 0.17, 0.18] as Rgb,
  safety: [0.78, 0.58, 0.08] as Rgb,
  red: [0.55, 0.08, 0.07] as Rgb,
  bench: [0.3, 0.32, 0.33] as Rgb,
  crate: [0.42, 0.31, 0.19] as Rgb,
  engine: [0.45, 0.46, 0.47] as Rgb,
  glass: [0.08, 0.1, 0.11] as Rgb,
};

function buildInterior() {
  const parts: THREE.BufferGeometry[] = [floor()];

  // Shell, all facing inward: back wall, side walls, the vault soffit and the inside of the door header.
  parts.push(bake(new THREE.PlaneGeometry(HALF_WIDTH * 2, 16, 24, 4).translate(0, 8, BACK_Z), COLORS.wall));
  for (const side of [-1, 1]) {
    parts.push(bake(new THREE.PlaneGeometry(FRONT_Z - BACK_Z, 16, 14, 4).rotateY((-side * Math.PI) / 2).translate(side * HALF_WIDTH, 8, 0.3), COLORS.wall));
  }
  parts.push(
    bake(
      new THREE.CylinderGeometry(47.3, 47.3, FRONT_Z - BACK_Z, 32, 6, true, -Math.PI / 2, Math.PI)
        .rotateX(Math.PI / 2)
        .scale(1, 0.42, 1)
        .translate(0, 15.9, 0.3),
      COLORS.soffit,
    ),
  );
  parts.push(bake(box(HALF_WIDTH * 2, 4, 0.3, 0, 18, FRONT_Z - 0.5), COLORS.steel));

  // Roof trusses: arched chords with tie beams and vertical hangers.
  for (const z of [-20, -6, 8, 22]) {
    parts.push(bake(new THREE.TorusGeometry(46.6, 0.4, 4, 28, Math.PI).scale(1, 0.42, 1).translate(0, 15.6, z), COLORS.steel));
    parts.push(bake(box(93, 0.45, 0.45, 0, 15.4, z), COLORS.steel));
    for (const x of [-32, -16, 0, 16, 32]) {
      const top = 15.6 + Math.sqrt(Math.max(0, 46.6 ** 2 - x * x)) * 0.42;
      parts.push(bake(box(0.22, top - 15.4, 0.22, x, (top + 15.4) / 2, z), COLORS.steel));
    }
  }

  // Overhead crane: runway beams along the side walls and a yellow bridge girder with its hoist.
  for (const side of [-1, 1]) parts.push(bake(box(0.8, 1, FRONT_Z - BACK_Z - 2, side * 45.8, 14.2, 0), COLORS.steel));
  parts.push(bake(box(91.6, 1.3, 1.1, 0, 14.9, -14), COLORS.safety), bake(box(2.2, 1.4, 2.6, -18, 13.6, -14), COLORS.safety));
  parts.push(bake(box(0.06, 7, 0.06, -18, 9.6, -14), COLORS.steel), bake(box(0.6, 0.5, 0.6, -18, 5.9, -14), COLORS.safety));

  // Mezzanine offices along the back wall (west half): slab, columns, guard rail, stair.
  parts.push(bake(box(40, 0.5, 6, -24, 4.4, BACK_Z + 3), COLORS.bench));
  for (let x = -42; x <= -6; x += 6) parts.push(bake(box(0.35, 4.2, 0.35, x, 2.1, BACK_Z + 5.7), COLORS.steel));
  parts.push(bake(box(40, 0.08, 0.08, -24, 5.65, BACK_Z + 5.95), COLORS.safety), bake(box(40, 0.08, 0.08, -24, 5.15, BACK_Z + 5.95), COLORS.safety));
  for (let step = 0; step < 10; step += 1) parts.push(bake(box(1.4, 0.18, 0.5, -2.8, 0.42 * (step + 1), BACK_Z + 6.5 - step * 0.45), COLORS.steel));
  // Workshop doors below the mezzanine.
  for (const x of [-36, -20]) parts.push(bake(box(5, 3.6, 0.15, x, 1.8, BACK_Z + 0.1), COLORS.glass));

  // Maintenance docks around the jet (positions in the hangar frame, nose toward +z).
  const engineZ = JET_Z + 4;
  for (const side of [-1, 1]) {
    parts.push(...dock(2.4, 5.5, 2.6, side * 14.6, engineZ, side > 0 ? 'x-' : 'x+').map((p) => bake(p, COLORS.safety)));
    parts.push(...dock(2.4, 5.5, 2.6, side * 5.4, engineZ, side > 0 ? 'x+' : 'x-').map((p) => bake(p, COLORS.safety)));
    // Wing-root access stair.
    for (let step = 0; step < 8; step += 1) parts.push(bake(box(1.2, 0.16, 0.45, side * 3.4, 0.5 * (step + 1), JET_Z - 6 - step * 0.5), COLORS.safety));
  }
  parts.push(...dock(7, 3, 3.9, 0, JET_Z + 25.6, 'z-').map((p) => bake(p, COLORS.safety))); // nose dock
  parts.push(...dock(3.6, 4.5, 11, 3.4, JET_Z - 23.6, 'x-').map((p) => bake(p, COLORS.safety))); // tail dock, beside the fin

  // Spare engine on its transport stand, east bay.
  parts.push(bake(new THREE.CylinderGeometry(1.55, 1.4, 4.6, 16).rotateX(Math.PI / 2).translate(33, 2.3, -16), COLORS.engine));
  parts.push(bake(new THREE.CircleGeometry(1.5, 16).translate(33, 2.3, -13.65), [0.06, 0.06, 0.07]));
  parts.push(bake(box(3.6, 0.7, 5.4, 33, 0.35, -16), COLORS.safety));

  // Tool chests and workbenches along both side walls; crates and pallets in the back corners.
  for (const side of [-1, 1]) {
    for (let z = -22; z <= 20; z += 7) {
      parts.push(bake(box(0.8, 1.25, 1.8, side * 45.9, 0.63, z), COLORS.red));
      parts.push(bake(box(0.9, 0.95, 2.6, side * 45.8, 0.48, z + 3), COLORS.bench));
    }
  }
  let seed = 5;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (const [cx, cz] of [
    [40, -24],
    [-42, -12],
    [24, -24],
  ]) {
    for (let i = 0; i < 6; i += 1) {
      const w = 1.4 + random() * 1.2;
      const h = 1 + random() * 0.8;
      const stack = i % 3 === 2 ? 1 : 0;
      parts.push(bake(box(w, h, w * 0.8, cx + (i % 3) * 2.1 - 2, h / 2 + stack * 1.3, cz + Math.floor(i / 3) * 2.2), COLORS.crate));
    }
  }
  // Tug parked by the doors, and a ground power unit.
  parts.push(bake(box(2.4, 1.3, 4, -22, 0.65, 18), [0.55, 0.55, 0.52]), bake(box(1.8, 1.1, 1.6, 20, 0.55, 19), [0.5, 0.5, 0.47]));

  // Painted floor markings: yellow walkway lines and the jet's centreline.
  for (const z of [JET_Z + 23.6, JET_Z - 24.2]) parts.push(bake(box(80, 0.02, 0.2, 0, 0.07, z), COLORS.safety, 0.9));
  for (const side of [-1, 1]) parts.push(bake(box(0.2, 0.02, 48, side * 40, 0.07, 0), COLORS.safety, 0.9));
  parts.push(bake(box(0.25, 0.02, 46, 0, 0.07, JET_Z), [0.9, 0.9, 0.86], 0.8));

  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Unable to merge the hangar interior.');
  return merged;
}

/** The jet in for maintenance: the regular airliner, with matte, dimmed materials for the interior light. */
function HangaredJet() {
  const group = useRef<THREE.Group>(null);
  const dimmed = useMemo(() => new Map<THREE.Material, THREE.Material>(), []);
  const lastCheck = useRef(-1);
  useFrame(({ clock }) => {
    // The model swaps in after it loads, so re-check twice a second (cheap: a dozen meshes).
    if (clock.elapsedTime - lastCheck.current < 0.5 || !group.current) return;
    lastCheck.current = clock.elapsedTime;
    group.current.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const original = mesh.material as THREE.MeshStandardMaterial;
      if ([...dimmed.values()].includes(original)) return;
      let dim = dimmed.get(original);
      if (!dim) {
        // Matte and dim: the model's metallic finish would otherwise mirror the bright sky and sun.
        dim = new THREE.MeshLambertMaterial({ map: original.map ?? null, color: new THREE.Color(0.26, 0.26, 0.27) });
        dimmed.set(original, dim);
      }
      mesh.material = dim;
      mesh.castShadow = false;
    });
  });
  return (
    <group ref={group} position={[0, 0, JET_Z]} rotation={[0, Math.PI / 2, 0]}>
      <Airliner livery="classic" />
    </group>
  );
}

export default function HangarInterior() {
  const resources = useMemo(() => {
    const lamps = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.25, 1.9), toneMapped: false });
    const offices = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.72, 0.64, 0.5), toneMapped: false });
    const lampGeometry = mergeGeometries(
      LAMPS.map(([x, z]) => new THREE.CylinderGeometry(0.75, 0.9, 0.35, 10).translate(x, 15.1 + (1 - (x / 48) ** 2) * 2.3, z)),
    );
    // Ribbon windows of the mezzanine offices (upper floor) and the workshop below, lit from inside.
    const officeGeometry = mergeGeometries([
      ...[-38, -30, -22, -14, -8].map((x) => new THREE.PlaneGeometry(5.2, 1.7).translate(x, 6.6, BACK_Z + 0.06)),
      ...[-28, -12].map((x) => new THREE.PlaneGeometry(4, 1.4).translate(x, 2.4, BACK_Z + 0.06)),
    ]);
    return {
      shell: buildInterior(),
      shellMaterial: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }),
      lamps,
      offices,
      lampGeometry,
      officeGeometry,
    };
  }, []);
  return (
    <group>
      <mesh geometry={resources.shell} material={resources.shellMaterial} />
      <mesh geometry={resources.lampGeometry} material={resources.lamps} />
      <mesh geometry={resources.officeGeometry} material={resources.offices} />
      <HangaredJet />
    </group>
  );
}
