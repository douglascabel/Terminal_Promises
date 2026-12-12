import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import GroundSigns from './GroundSigns';
import { makeAsphalt, makeGrass, makeSlabs, type PbrSet } from './textures';

/*
 * The airfield surface, laid out in world coordinates (the apron level is `y`):
 *  - mown grass everywhere that is not paved;
 *  - the concrete apron in front of the terminal, with service-road lanes and a red equipment line;
 *  - an asphalt taxiway (z = -150) with connectors, and pads under the hangar and the warehouse;
 *  - the runway (z = RUNWAY_Z) with edge stripes, centreline, aiming-point and touchdown markings;
 *  - lead-in lines and stop bars for both parked jets, derived from their actual parking positions;
 *  - runway-holding positions on the exits, threshold markings, and painted signs (GroundSigns.tsx).
 * Paint sits a few centimetres up with polygon offset, so it never shimmers against the paving.
 * Large surfaces get world-space macro variation so their textures never visibly repeat, and a
 * second, finer sampling of the same texture near the camera so close-up paving stays crisp.
 */

export const TAXIWAY_Z = -150;
const TAXIWAY_WIDTH = 26;
const RUNWAY_WIDTH = 46;
const RUNWAY_HALF_LENGTH = 850;
/** Apron connectors onto the taxiway, and the runway exits with their holding positions. */
const CONNECTORS = [-120, 0, 120];
const CONNECTOR_Z = -132.5;
const EXITS = [-260, 260];
const EXIT_WIDTH = 24;
/** Runway-holding position on the exits, about 60 m from the runway centreline (ICAO, code E). */
const holdZ = (runwayZ: number) => runwayZ + 60;

/** Parked jets as placed in Exterior.tsx: [x, z, heading]. */
export const STANDS: [number, number, number][] = [
  [-34, -62, -0.95],
  [38, -78, -2.3],
];

/** A flat ribbon following a curve, lying on the ground. */
function ribbon(points: THREE.Vector3[], width: number, segments = 64): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const positions: number[] = [];
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= segments; i += 1) {
    const point = curve.getPointAt(i / segments);
    curve.getTangentAt(i / segments, tangent);
    side.crossVectors(up, tangent).normalize().multiplyScalar(width / 2);
    positions.push(point.x + side.x, 0, point.z + side.z, point.x - side.x, 0, point.z - side.z);
  }
  for (let i = 0; i < segments; i += 1) {
    const a = i * 2;
    // Wound counter-clockwise seen from above, so the ribbon faces up (paint is single-sided).
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** A flat rectangle on the ground: centre (x, z), size along x and z, optional yaw. */
function patch(x: number, z: number, sx: number, sz: number, yaw = 0): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2).rotateY(yaw).translate(x, 0, z);
}

/** Dashed line along x at a given z. */
function dashes(z: number, x0: number, x1: number, dash: number, gap: number, width: number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  for (let x = x0; x < x1; x += dash + gap) parts.push(patch(x + dash / 2, z, dash, width));
  return parts;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  // Keep only the attributes every part has (paint ribbons carry no UVs, and need none).
  const shared = Object.keys(flat[0].attributes).filter((name) => flat.every((part) => name in part.attributes));
  for (const part of flat) {
    for (const name of Object.keys(part.attributes)) if (!shared.includes(name)) part.deleteAttribute(name);
  }
  const merged = mergeGeometries(flat);
  if (!merged) throw new Error('Unable to merge ground geometry.');
  return merged;
}

/** World-space UVs (metres / tile) so textures keep a true scale on every patch. */
function worldUv(geometry: THREE.BufferGeometry, tile: number): THREE.BufferGeometry {
  const position = geometry.attributes.position;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i += 1) {
    uv[i * 2] = position.getX(i) / tile;
    uv[i * 2 + 1] = position.getZ(i) / tile;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** Lead-in line for a stand: along the aircraft's axis from the nose-gear stop bar, then a turn onto the taxiway. */
function leadIn([x, z, heading]: [number, number, number]): { line: THREE.BufferGeometry; stopBar: THREE.BufferGeometry } {
  // Aircraft frame: nose toward local -x. World direction of the nose and nose-gear position.
  const nose = new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading));
  const gear = new THREE.Vector3(x, 0, z).addScaledVector(nose, 18.4);
  const ahead = gear.clone().addScaledVector(nose, 25);
  const toward = Math.sign(nose.x) || 1;
  const line = ribbon(
    [
      gear.clone().addScaledVector(nose, -26), // runs back under the aircraft to the tail
      gear,
      ahead,
      new THREE.Vector3(ahead.x + toward * 14, 0, (ahead.z + TAXIWAY_Z) / 2 - 4),
      new THREE.Vector3(ahead.x + toward * 40, 0, TAXIWAY_Z + 1),
      new THREE.Vector3(ahead.x + toward * 70, 0, TAXIWAY_Z),
    ],
    0.3,
    96,
  );
  const stopBar = patch(gear.x, gear.z, 6, 0.45, Math.atan2(nose.x, nose.z));
  return { line, stopBar };
}

type Surface = 'concrete' | 'grass' | 'asphalt';

interface SurfaceOptions {
  roughness: number;
  /** World-space frequency (1/m) and strength of the low-frequency tone variation. */
  macroScale: number;
  macroStrength: number;
  /** How many times finer the close-up detail layer is than the base tile. */
  detail: number;
  runwayZ: number;
}

/*
 * Ground shading on top of the standard material, all in world space:
 *  - macro variation: broad tonal patches so a tiled texture never visibly repeats;
 *  - a close-up detail layer: the same texture at a finer scale, faded in near the camera;
 *  - grass: anti-tiling (rotated re-samplings blended by noise), hue and clump variation, mowing
 *    stripes and large drier, yellower areas;
 *  - asphalt: rubber deposits in the runway's touchdown zones and along the centrelines;
 *  - concrete: oil and fuel staining, and tyre-darkened lanes, around the parked aircraft.
 */
function surfaceMaterial(kind: Surface, set: PbrSet, options: SurfaceOptions): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, roughness: options.roughness });
  const stands = STANDS.map(([x, z, heading]) => new THREE.Vector4(x, z, Math.cos(heading), Math.sin(heading)));
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uMacroScale: { value: options.macroScale },
      uMacroStrength: { value: options.macroStrength },
      uDetail: { value: options.detail },
      uRunwayZ: { value: options.runwayZ },
      uTaxiwayZ: { value: TAXIWAY_Z },
      uStands: { value: stands },
    });
    shader.defines = { ...shader.defines, [`SURFACE_${kind.toUpperCase()}`]: '' };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGroundWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGroundWorld;
uniform float uMacroScale;
uniform float uMacroStrength;
uniform float uDetail;
uniform float uRunwayZ;
uniform float uTaxiwayZ;
uniform vec4 uStands[${stands.length}];
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float gDistance = distance(cameraPosition, vGroundWorld);
float gNear = 1.0 - smoothstep(12.0, 70.0, gDistance);
vec2 gXZ = vGroundWorld.xz;
// Close-up detail: the same texture, finer, normalised to keep the base tone.
#ifdef SURFACE_GRASS
  // Anti-tiling: blend the tile with two rotated, rescaled samplings of itself, weighted by
  // world-space noise, so no two patches of turf repeat. Then lusher and drier hues, and a
  // mottle of clumps at the metre scale.
  vec2 gUvB = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.47 + vec2(0.37, 0.71);
  vec2 gUvC = mat2(-0.28, 0.96, -0.96, -0.28) * vMapUv * 1.63 + vec2(0.11, 0.53);
  float gW1 = smoothstep(0.25, 0.75, gNoise(gXZ * 0.06));
  float gW2 = smoothstep(0.35, 0.8, gNoise(gXZ * 0.11 + 31.0));
  vec3 gTurf = mix(texture2D(map, vMapUv).rgb, texture2D(map, gUvB).rgb, gW1);
  gTurf = mix(gTurf, texture2D(map, gUvC).rgb, gW2 * 0.6);
  diffuseColor.rgb = gTurf * diffuse;
  float gLush = gNoise(gXZ * 0.08 + 7.0);
  diffuseColor.rgb *= mix(vec3(1.1, 0.95, 0.82), vec3(0.86, 1.06, 0.96), gLush);
  diffuseColor.rgb *= 0.88 + (gNoise(gXZ * 0.35) * 0.5 + gNoise(gXZ * 0.9 + 3.0) * 0.5) * 0.24;
#endif
// Close-up detail: the same texture, finer, as a ratio to its local average (clamped, so a dark
// stain in the average never turns its clean surroundings into a bright halo).
vec3 gFine = texture2D(map, vMapUv * uDetail).rgb;
vec3 gRatio = clamp(gFine / max(vec3(0.05), texture2D(map, vMapUv * uDetail, 6.0).rgb), vec3(0.7), vec3(1.3));
diffuseColor.rgb *= mix(vec3(1.0), gRatio, gNear * 0.6);
vec2 gMacroUv = gXZ * uMacroScale;
float gMacro = gNoise(gMacroUv) * 0.6 + gNoise(gMacroUv * 2.7 + 13.1) * 0.4;
diffuseColor.rgb *= 1.0 + uMacroStrength * (gMacro - 0.5);
float gWear = 0.0;
#ifdef SURFACE_GRASS
  // Mowing stripes, 6 m wide, running along the field; drier, yellower areas.
  float stripe = smoothstep(-0.25, 0.25, sin(gXZ.y * 3.14159 / 6.0 + gNoise(gXZ * 0.02) * 1.5));
  diffuseColor.rgb *= 0.93 + stripe * 0.12;
  float dry = smoothstep(0.55, 0.8, gNoise(gXZ * 0.006 + 4.0) * 0.7 + gNoise(gXZ * 0.03) * 0.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.12, 0.8), dry * 0.6);
#endif
#ifdef SURFACE_ASPHALT
  // Rubber laid down by tyres: touchdown zones at both runway ends, and the centrelines.
  float runwayAxis = exp(-pow((gXZ.y - uRunwayZ) / 7.0, 2.0));
  float touchdown = smoothstep(120.0, 260.0, abs(gXZ.x)) * (1.0 - smoothstep(560.0, 760.0, abs(gXZ.x)));
  float rubber = runwayAxis * (0.25 + touchdown * 0.75) * (0.55 + gNoise(gXZ * vec2(0.05, 0.6)) * 0.6);
  rubber += exp(-pow((gXZ.y - uTaxiwayZ) / 2.2, 2.0)) * 0.35 * (0.6 + gNoise(gXZ * vec2(0.04, 0.5)) * 0.5);
  diffuseColor.rgb *= 1.0 - clamp(rubber, 0.0, 1.0) * 0.55;
  gWear = rubber;
#endif
#ifdef SURFACE_CONCRETE
  // Around each parked aircraft: oil and fuel staining near the engines and gear, darker lanes
  // where the tugs and trucks run.
  for (int i = 0; i < ${stands.length}; i++) {
    vec2 rel = gXZ - uStands[i].xy;
    vec2 local = vec2(dot(rel, uStands[i].zw * vec2(1.0, -1.0)), dot(rel, uStands[i].wz));
    float footprint = exp(-pow(local.x / 26.0, 2.0) - pow(local.y / 12.0, 2.0));
    float oil = smoothstep(0.5, 0.85, gNoise(gXZ * 0.35 + float(i) * 9.0) * 0.6 + gNoise(gXZ * 1.3) * 0.4);
    gWear += footprint * (0.35 + oil * 0.9);
  }
  // The service road along the terminal is tyre-darkened.
  gWear += exp(-pow((gXZ.y + 17.0) / 4.0, 2.0)) * 0.35 * (0.6 + gNoise(gXZ * vec2(0.05, 0.8)) * 0.6);
  diffuseColor.rgb *= 1.0 - clamp(gWear, 0.0, 1.0) * 0.32;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.02, 0.98, 0.9), clamp(gWear, 0.0, 1.0) * 0.4);
#endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
// Tyre rubber on asphalt is slightly smoother; stains on concrete stay matte (see generateSlabs).
#ifdef SURFACE_ASPHALT
roughnessFactor = clamp(roughnessFactor - gWear * 0.12, 0.4, 1.0);
#endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        THREE.ShaderChunk.normal_fragment_maps.replace(
          'mapN.xy *= normalScale;',
          'mapN.xy += (texture2D(normalMap, vNormalMapUv * uDetail).xy * 2.0 - 1.0) * gNear * 0.8;\n\tmapN.xy *= normalScale;',
        ),
      );
  };
  material.customProgramCacheKey = () => `ground-${kind}`;
  return material;
}

export default function Ground({ y, runwayZ }: { y: number; runwayZ: number }) {
  const resources = useMemo(() => {
    const concrete = surfaceMaterial('concrete', makeSlabs([1, 1]), { roughness: 1, macroScale: 1 / 45, macroStrength: 0.28, detail: 5.3, runwayZ });
    const grass = surfaceMaterial('grass', makeGrass([1, 1]), { roughness: 1, macroScale: 1 / 70, macroStrength: 0.5, detail: 4.1, runwayZ });
    const asphalt = surfaceMaterial('asphalt', makeAsphalt([1, 1]), { roughness: 1, macroScale: 1 / 55, macroStrength: 0.25, detail: 3.7, runwayZ });
    const paint = (color: string) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

    const grassField = worldUv(patch(0, -300, 3000, 1400), 9);
    const apron = worldUv(merge([
      patch(0, -66, 520, 124), // terminal apron
      patch(-150, -205, 130, 120, 0.35), // hangar pad
      patch(150, -200, 160, 100, -0.3), // warehouse pad
    ]), 20);
    const taxiway = worldUv(merge([
      patch(0, TAXIWAY_Z, 1800, TAXIWAY_WIDTH),
      ...CONNECTORS.map((x) => patch(x, CONNECTOR_Z, 24, 10)), // connectors from the apron
      patch(0, runwayZ, RUNWAY_HALF_LENGTH * 2, RUNWAY_WIDTH), // runway
      ...EXITS.map((x) => patch(x, (TAXIWAY_Z + runwayZ) / 2, EXIT_WIDTH, Math.abs(runwayZ - TAXIWAY_Z) + 2)), // runway exits
    ]), 6);

    const stands = STANDS.map(leadIn);
    const yellow = merge([
      patch(0, TAXIWAY_Z, 1800, 0.3), // taxiway centreline
      patch(0, TAXIWAY_Z - TAXIWAY_WIDTH / 2 + 0.6, 1800, 0.15),
      patch(0, TAXIWAY_Z - TAXIWAY_WIDTH / 2 + 0.9, 1800, 0.15),
      patch(0, TAXIWAY_Z + TAXIWAY_WIDTH / 2 - 0.6, 1800, 0.15),
      patch(0, TAXIWAY_Z + TAXIWAY_WIDTH / 2 - 0.9, 1800, 0.15),
      ...stands.flatMap(({ line, stopBar }) => [line, stopBar]),
      // Centrelines on the apron connectors and the runway exits.
      ...CONNECTORS.map((x) => patch(x, CONNECTOR_Z, 0.3, 10)),
      ...EXITS.map((x) => patch(x, (TAXIWAY_Z + runwayZ) / 2, 0.3, Math.abs(runwayZ - TAXIWAY_Z) - RUNWAY_WIDTH / 2 - TAXIWAY_WIDTH / 2)),
      // Runway-holding position marking, pattern A: two solid lines on the taxiway side, two
      // dashed lines on the runway side, 0.15 m wide with 0.15 m gaps.
      ...EXITS.flatMap((x) => [
        patch(x, holdZ(runwayZ) + 0.45, EXIT_WIDTH, 0.15),
        patch(x, holdZ(runwayZ) + 0.15, EXIT_WIDTH, 0.15),
        ...[-0.15, -0.45].flatMap((dz) =>
          Array.from({ length: 13 }, (_, k) => patch(x - EXIT_WIDTH / 2 + 0.45 + k * 1.8, holdZ(runwayZ) + dz, 0.9, 0.15)),
        ),
      ]),
    ]);
    const white = merge([
      // Service road lanes along the terminal.
      ...dashes(-14, -250, 250, 3, 3, 0.15),
      patch(0, -20, 500, 0.15),
      // Runway: edge stripes, centreline dashes, aiming points and touchdown-zone bars.
      patch(0, runwayZ - RUNWAY_WIDTH / 2 + 1, 1700, 0.9),
      patch(0, runwayZ + RUNWAY_WIDTH / 2 - 1, 1700, 0.9),
      ...dashes(runwayZ, -RUNWAY_HALF_LENGTH + 90, RUNWAY_HALF_LENGTH - 90, 30, 20, 0.9),
      // Threshold markings ("piano keys"): 12 stripes, 30 m long, 6 m from each runway end.
      ...[-1, 1].flatMap((end) =>
        [-1, 1].flatMap((side) =>
          Array.from({ length: 6 }, (_, k) => patch(end * (RUNWAY_HALF_LENGTH - 21), runwayZ + side * (2.4 + k * 3.5), 30, 1.8)),
        ),
      ),
      ...[-1, 1].flatMap((side) => [
        patch(150, runwayZ + side * 9, 45, 9),
        ...[260, 300, 340].flatMap((x) => [patch(x, runwayZ + side * 6, 22, 1.8), patch(x, runwayZ + side * 9.5, 22, 1.8)]),
        ...[-180, -220].map((x) => patch(x, runwayZ + side * 7.5, 22, 1.8)),
      ]),
    ]);
    const red = merge([patch(0, -24, 500, 0.25)]);

    return {
      materials: { concrete, grass, asphalt, yellow: paint('#E3B23C'), white: paint('#EDEDE6'), red: paint('#B3262E') },
      geometries: { grassField, apron, taxiway, yellow, white, red },
    };
  }, [runwayZ]);
  const { materials: m, geometries: g } = resources;

  return (
    <group position={[0, y, 0]}>
      <mesh geometry={g.grassField} material={m.grass} position={[0, -0.06, 0]} receiveShadow />
      <mesh geometry={g.apron} material={m.concrete} receiveShadow />
      <mesh geometry={g.taxiway} material={m.asphalt} position={[0, 0.02, 0]} receiveShadow />
      <mesh geometry={g.yellow} material={m.yellow} position={[0, 0.05, 0]} receiveShadow />
      <mesh geometry={g.white} material={m.white} position={[0, 0.05, 0]} receiveShadow />
      <mesh geometry={g.red} material={m.red} position={[0, 0.05, 0]} receiveShadow />
      <GroundSigns
        runwayZ={runwayZ}
        taxiwayZ={TAXIWAY_Z}
        stands={STANDS}
        standNumbers={['12', '14']}
        connectors={CONNECTORS}
        connectorZ={CONNECTOR_Z - 1.5}
        exits={EXITS}
        holdZ={holdZ(runwayZ)}
        thresholds={[-RUNWAY_HALF_LENGTH, RUNWAY_HALF_LENGTH]}
      />
    </group>
  );
}
