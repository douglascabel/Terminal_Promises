import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeCarpet, makeCarpetMaterial, makeUpholstery } from './textures';
import { makeWhiteConcreteMaterial } from './whiteConcrete';
import { FLOOR_Y, LOUNGES, SHELL_FRONT_Z, SHELL_HALF_WIDTH, wallZ } from './layout';

/*
 * Each lounge is a sculpted island after the TWA sunken lounges: a low white parapet, undercut at
 * the base so it reads as cantilevered while still bearing on the floor, around a carpeted well
 * with a ring of upholstered cushions and a tulip table lit by its own globe lamp.
 *
 * Access: the parapet and the cushion ring both open on the same side (+z, toward the hall). One
 * 15 cm step - a carpeted landing flush with the well floor - leads straight in, so there is
 * nothing to climb over.
 *
 * Every part is lathed from one radius, so they share a centre, a floor plane and a scale, and the
 * pieces of each material are merged into a single draw call.
 */

const WELL_FLOOR = 0.15;
const PARAPET_HEIGHT = 0.48;
/** Width of the opening in the parapet, in radians (about 1.2 m at the outer edge). */
const ENTRY_ARC = 0.46;
/** The cushion ring leaves a wider gap than the parapet so the way in stays clear. */
const BENCH_ARC = Math.PI * 1.7;
const CUSHIONS = 10;
const CUSHION_GAP = 0.014;
const TABLE_TOP = WELL_FLOOR + 0.53;

const v2 = (points: [number, number][]) => points.map(([r, y]) => new THREE.Vector2(r, y));

function parapetProfile(radius: number): THREE.Vector2[] {
  return v2([
    [radius - 0.38, 0],
    [radius - 0.26, 0.05],
    [radius - 0.1, 0.18],
    [radius, 0.32],
    [radius - 0.02, 0.42],
    [radius - 0.1, PARAPET_HEIGHT],
    [radius - 0.3, PARAPET_HEIGHT],
    [radius - 0.4, 0.43],
    [radius - 0.44, 0.28],
    [radius - 0.46, WELL_FLOOR],
  ]);
}

/** Cushion cross-section: a seat with a rolled front edge and a raked back. */
function cushionProfile(radius: number): THREE.Vector2[] {
  const inner = radius - 1.32;
  const outer = radius - 0.47;
  return v2([
    [inner + 0.05, WELL_FLOOR],
    [inner, WELL_FLOOR + 0.18],
    [inner + 0.02, WELL_FLOOR + 0.33],
    [inner + 0.1, WELL_FLOOR + 0.4],
    [outer - 0.38, WELL_FLOOR + 0.42],
    [outer - 0.3, WELL_FLOOR + 0.48],
    [outer - 0.22, WELL_FLOOR + 0.84],
    [outer - 0.14, WELL_FLOOR + 0.93],
    [outer - 0.02, WELL_FLOOR + 0.93],
    [outer, WELL_FLOOR + 0.87],
    [outer, WELL_FLOOR],
  ]);
}

/** Saarinen-style tulip table: a flared foot, a slender stem and a round top. */
function tableProfile(): THREE.Vector2[] {
  return v2([
    [0.001, WELL_FLOOR],
    [0.34, WELL_FLOOR],
    [0.32, WELL_FLOOR + 0.03],
    [0.1, WELL_FLOOR + 0.12],
    [0.05, WELL_FLOOR + 0.28],
    [0.06, WELL_FLOOR + 0.4],
    [0.2, TABLE_TOP - 0.03],
    [0.56, TABLE_TOP - 0.02],
    [0.57, TABLE_TOP],
    [0.001, TABLE_TOP],
  ]);
}

/** A flat cap closing a lathed section at angle phi around the lathe axis. */
function cap(profile: THREE.Vector2[], phi: number): THREE.BufferGeometry {
  const geometry = new THREE.ShapeGeometry(new THREE.Shape(profile), 4);
  geometry.rotateY(phi - Math.PI / 2);
  return geometry;
}

/** A lathed arc with both ends capped, as one geometry. */
function cappedArc(profile: THREE.Vector2[], start: number, length: number, segments: number): THREE.BufferGeometry {
  const parts = [new THREE.LatheGeometry(profile, segments, start, length), cap(profile, start), cap(profile, start + length)];
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Unable to merge lounge geometry.');
  merged.computeVertexNormals();
  return merged;
}

function makeIslandGeometry(radius: number) {
  // Lathe angle phi = 0 points to +z, where both openings are centred.
  const parapet = cappedArc(parapetProfile(radius), ENTRY_ARC / 2, Math.PI * 2 - ENTRY_ARC, 128);

  const benchStart = Math.PI - BENCH_ARC / 2;
  const cushionArc = BENCH_ARC / CUSHIONS;
  const cushions = mergeGeometries(
    Array.from({ length: CUSHIONS }, (_, index) =>
      cappedArc(cushionProfile(radius), benchStart + index * cushionArc + CUSHION_GAP / 2, cushionArc - CUSHION_GAP, 14),
    ),
  );
  if (!cushions) throw new Error('Unable to merge lounge cushions.');

  // Landing in the opening: one 15 cm step from the hall floor, flush with the well floor.
  const landingDepth = 0.82;
  const landingWidth = 2 * (radius - 0.46) * Math.sin(ENTRY_ARC / 2) - 0.04;
  const landing = new THREE.BoxGeometry(landingWidth, WELL_FLOOR, landingDepth).translate(
    0,
    WELL_FLOOR / 2,
    radius - 0.46 + landingDepth / 2 - 0.12,
  );
  const well = new THREE.CircleGeometry(radius - 0.45, 96).rotateX(-Math.PI / 2).translate(0, WELL_FLOOR, 0);
  const floor = mergeGeometries([well.toNonIndexed(), landing.toNonIndexed()]);
  if (!floor) throw new Error('Unable to merge lounge floor.');

  // Warm cove light tucked under the front edge of the cushions.
  const cove = new THREE.LatheGeometry(
    v2([
      [radius - 1.33, WELL_FLOOR + 0.03],
      [radius - 1.33, WELL_FLOOR + 0.06],
    ]),
    96,
    benchStart,
    BENCH_ARC,
  );

  return { parapet, cushions, floor, cove, table: new THREE.LatheGeometry(tableProfile(), 64) };
}

interface LoungeMaterials {
  rim: THREE.Material;
  carpet: THREE.Material;
  upholstery: THREE.Material;
  table: THREE.Material;
  glow: THREE.Material;
  lamp: THREE.Material;
  brass: THREE.Material;
}

interface LoungeIslandProps {
  x: number;
  z: number;
  rotation: number;
  radius: number;
  materials: LoungeMaterials;
}

function LoungeIsland({ x, z, rotation, radius, materials }: LoungeIslandProps) {
  const geometries = useMemo(() => makeIslandGeometry(radius), [radius]);

  return (
    <group position={[x, FLOOR_Y, z]} rotation={[0, rotation, 0]}>
      <mesh geometry={geometries.parapet} material={materials.rim} castShadow receiveShadow />
      <mesh geometry={geometries.floor} material={materials.carpet} castShadow receiveShadow />
      <mesh geometry={geometries.cushions} material={materials.upholstery} castShadow receiveShadow />
      <mesh geometry={geometries.cove} material={materials.glow} />
      <mesh geometry={geometries.table} material={materials.table} castShadow receiveShadow />
      {/* Globe lamp on the table. */}
      <mesh material={materials.brass} position={[0, TABLE_TOP + 0.05, 0]}>
        <cylinderGeometry args={[0.012, 0.03, 0.1, 12]} />
      </mesh>
      <mesh material={materials.lamp} position={[0, TABLE_TOP + 0.17, 0]}>
        <sphereGeometry args={[0.1, 24, 16]} />
      </mesh>
      {/*
        Warm light from the globe lamp itself. A short range keeps it inside the lounge: an overhead
        downlight here sat just in front of the board (two lounges are under it) and lit its face.
      */}
      <pointLight position={[0, TABLE_TOP + 0.2, 0]} intensity={4.5} distance={4.5} decay={1.6} color="#FFCF94" />
    </group>
  );
}

/** The carpeted hall floor, bounded by the window wall, plus the three lounges. */
export default function Lounges() {
  const resources = useMemo(() => {
    const carpet = makeCarpet([26, 26]);
    const wellCarpet = makeCarpet([3, 3]);
    const weave = makeUpholstery([10, 2]);

    const floorShape = new THREE.Shape();
    const points: [number, number][] = [];
    for (let i = 0; i <= 64; i += 1) {
      const x = -SHELL_HALF_WIDTH + (2 * SHELL_HALF_WIDTH * i) / 64;
      points.push([x, wallZ(x)]);
    }
    // Shape is built in the XY plane with y = -z, then laid flat.
    floorShape.moveTo(points[0][0], -points[0][1]);
    for (const [x, z] of points.slice(1)) floorShape.lineTo(x, -z);
    floorShape.lineTo(SHELL_HALF_WIDTH, -SHELL_FRONT_Z);
    floorShape.lineTo(-SHELL_HALF_WIDTH, -SHELL_FRONT_Z);
    floorShape.closePath();
    const floor = new THREE.ShapeGeometry(floorShape, 1).rotateX(-Math.PI / 2);
    // World-space UVs so the pile scale is uniform.
    const position = floor.attributes.position;
    const uv = floor.attributes.uv;
    for (let index = 0; index < position.count; index += 1) {
      uv.setXY(index, position.getX(index) / 36, position.getZ(index) / 36);
    }

    const materials: LoungeMaterials = {
      rim: makeWhiteConcreteMaterial({ side: THREE.DoubleSide }),
      carpet: makeCarpetMaterial(wellCarpet),
      upholstery: new THREE.MeshPhysicalMaterial({
        color: '#B51E30',
        normalMap: weave.normalMap,
        normalScale: new THREE.Vector2(0.6, 0.6),
        roughnessMap: weave.roughnessMap,
        roughness: 0.85,
        sheen: 1,
        sheenColor: new THREE.Color('#FF6B78'),
        sheenRoughness: 0.45,
        side: THREE.DoubleSide,
      }),
      table: new THREE.MeshPhysicalMaterial({
        color: '#F6F4EF',
        roughness: 0.18,
        clearcoat: 0.8,
        clearcoatRoughness: 0.1,
        side: THREE.DoubleSide,
      }),
      // Unlit, above-white colours so the bloom pass gives them a soft halo.
      glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.05, 0.55), toneMapped: false, side: THREE.DoubleSide }),
      lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.5, 1.0), toneMapped: false }),
      brass: new THREE.MeshStandardMaterial({ color: '#B08D4A', metalness: 0.9, roughness: 0.3 }),
    };
    const floorMaterial = makeCarpetMaterial(carpet, 0.8);
    return { floor, floorMaterial, materials };
  }, []);

  return (
    <group>
      <mesh geometry={resources.floor} material={resources.floorMaterial} position={[0, FLOOR_Y, 0]} receiveShadow />
      {LOUNGES.map((lounge, index) => (
        <LoungeIsland key={index} {...lounge} materials={resources.materials} />
      ))}
    </group>
  );
}
