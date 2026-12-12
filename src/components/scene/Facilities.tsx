import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import Airliner from './Airliner';
import { makeCladdingMaterial } from './cladding';

/*
 * The airfield beyond the apron, sized to be read at a distance through the glass:
 *  - runway edge lights, with one jet taking off and one landing on a loop;
 *  - an arched maintenance hangar with its doors part open and a lit interior;
 *  - a sawtooth-roofed cargo warehouse with loading docks, ULD containers and a working forklift;
 *  - floodlight masts and the control tower.
 * Static structures are merged per material, so each building is a handful of draw calls.
 */

export const RUNWAY_Z = -300;

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)));
  if (!merged) throw new Error('Unable to merge facility geometry.');
  return merged;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** Vertical gradient baked into vertex colours (bottom to top), for unlit interiors. */
function gradient(geometry: THREE.BufferGeometry, bottom: number, top: number, y0: number, y1: number): THREE.BufferGeometry {
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const t = THREE.MathUtils.clamp((position.getY(i) - y0) / (y1 - y0), 0, 1);
    const value = bottom + (top - bottom) * t;
    colors.set([value, value * 0.97, value * 0.92], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Window bands: dark glazing with a mullion every `bay` metres, as merged thin boxes. */
function glazingBand(length: number, height: number, bay: number): { glass: THREE.BufferGeometry; frames: THREE.BufferGeometry } {
  const glass = new THREE.PlaneGeometry(length, height);
  const frames: THREE.BufferGeometry[] = [box(length, 0.18, 0.12, 0, height / 2, 0.04), box(length, 0.18, 0.12, 0, -height / 2, 0.04)];
  for (let x = -length / 2; x <= length / 2 + 1e-3; x += bay) frames.push(box(0.14, height, 0.12, x, 0, 0.04));
  return { glass, frames: merge(frames) };
}

function useFacilityResources(apronY: number) {
  return useMemo(() => {
    // Profiled steel: light grey walls, a darker standing-seam roof, mid-grey door leaves.
    const cladding = makeCladdingMaterial({ color: '#B9BDBC', groundY: apronY, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
    const roof = makeCladdingMaterial({ color: '#8C9294', groundY: apronY, ribPitch: 0.6, ribDepth: 1.1, roughness: 0.5, metalness: 0.45, side: THREE.DoubleSide });
    const doorLeaf = makeCladdingMaterial({ color: '#7F878B', groundY: apronY, ribPitch: 0.25, ribDepth: 1.6, roughness: 0.55, metalness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: '#2A2E31', roughness: 0.9 });
    const windowGlass = new THREE.MeshStandardMaterial({ color: '#1B2730', roughness: 0.08, metalness: 0.85, envMapIntensity: 1.4 });
    const frame = new THREE.MeshStandardMaterial({ color: '#5D6366', roughness: 0.45, metalness: 0.6 });
    const steel = new THREE.MeshStandardMaterial({ color: '#4A5154', roughness: 0.7, metalness: 0.4 });
    const interior = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 1.12, 0.92), toneMapped: false });
    const interiorShaded = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const accent = new THREE.MeshStandardMaterial({ color: '#B3202E', roughness: 0.5 });
    const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.1, 1.8), toneMapped: false });
    const edgeLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.9, 1.5), toneMapped: false });
    const uld = new THREE.MeshStandardMaterial({ color: '#B8BDC0', roughness: 0.5, metalness: 0.6 });
    const forklift = new THREE.MeshStandardMaterial({ color: '#E2B11E', roughness: 0.5 });

    // Maintenance hangar: barrel-vaulted roof over a 96 x 56 m floor, open toward the apron (+z).
    const vault = new THREE.CylinderGeometry(48, 48, 56, 40, 1, true, -Math.PI / 2, Math.PI)
      .rotateX(Math.PI / 2)
      .scale(1, 0.42, 1)
      .translate(0, 16, 0);
    let hangarWalls = merge([
      box(96, 16, 1, 0, 8, -28), // back wall
      box(1, 16, 56, -48, 8, 0),
      box(1, 16, 56, 48, 8, 0),
      box(96, 4, 1.2, 0, 18, 28.2), // door header
      // Gable ends closing the arched roof, front (above the header) and back.
      new THREE.CircleGeometry(48, 40, 0, Math.PI).scale(1, 0.42, 1).translate(0, 16, 28.2),
      new THREE.CircleGeometry(48, 40, 0, Math.PI).scale(1, 0.42, 1).translate(0, 16, -28),
    ]);
    const hangarAccent = box(96, 1.2, 1.4, 0, 20.6, 28.3);
    // Door leaves slid to each side, each four telescoping panels, slightly staggered.
    const hangarDoors = merge(
      [-1, 1].flatMap((side) => [0, 1, 2, 3].map((k) => box(5.2, 15.8, 0.5, side * (30.6 + k * 5), 8, 28.2 + k * 0.55))),
    );
    const doorTrack = merge([box(96, 0.5, 2.6, 0, 16.1, 29.1), box(96, 0.12, 2.6, 0, 0.06, 29.1)]);
    // Interior, seen through the open doors: a lit back wall and floor shading to darker corners,
    // the vault's soffit, steel trusses over the floor and rows of high-bay lamps.
    const hangarInterior = merge([
      gradient(new THREE.PlaneGeometry(94, 15.5, 1, 4).translate(0, 7.9, -27.4), 0.34, 0.16, 0, 15.5),
      gradient(new THREE.PlaneGeometry(96, 56, 1, 1).rotateX(-Math.PI / 2).translate(0, 0.05, 0), 0.28, 0.28, 0, 1),
      gradient(
        new THREE.CylinderGeometry(47.4, 47.4, 55, 24, 1, true, -Math.PI / 2, Math.PI)
          .rotateX(Math.PI / 2)
          .scale(1, 0.42, 1)
          .translate(0, 15.6, 0)
          .deleteAttribute('normal'),
        0.14,
        0.09,
        16,
        36,
      ),
    ].map((part) => part.deleteAttribute('uv')).map((part) => (part.attributes.normal ? part.deleteAttribute('normal') : part)));
    const trusses = merge(
      [-20, -6, 8, 22].flatMap((z) => [
        new THREE.TorusGeometry(46.6, 0.35, 4, 28, Math.PI).scale(1, 0.42, 1).translate(0, 15.6, z),
        box(93, 0.4, 0.4, 0, 15.4, z),
      ]),
    );
    const highBays = merge([-30, -15, 0, 15, 30].flatMap((x) => [-14, 0, 14].map((z) => box(1.4, 0.3, 1.4, x, 15.2 + (1 - (x / 48) ** 2) * 2.5, z))));
    // Clerestory glazing high on both side walls.
    const sideBand = glazingBand(50, 3, 5);
    const clerestory = [-1, 1].map((side) => sideBand.glass.clone().rotateY((side * Math.PI) / 2).translate(side * 48.6, 12.4, 0));
    const clerestoryFrames = [-1, 1].map((side) => sideBand.frames.clone().rotateY((side * Math.PI) / 2).translate(side * 48.6, 12.4, 0));
    // Two-storey office annex against the east side wall, with ribbon windows and a personnel door.
    // (Merged per material with the walls and clerestory: one draw call each.)
    const annexBand = glazingBand(20, 1.5, 2.5);
    hangarWalls = merge([hangarWalls, box(8, 7.4, 22, 52.6, 3.7, 6)]);
    const hangarGlass = merge([...clerestory, ...[2.2, 5.6].map((y) => annexBand.glass.clone().rotateY(Math.PI / 2).translate(56.65, y, 6))]);
    const hangarFrames = merge([
      ...clerestoryFrames,
      ...[2.2, 5.6].map((y) => annexBand.frames.clone().rotateY(Math.PI / 2).translate(56.65, y, 6)),
      box(0.2, 0.25, 22.4, 56.7, 7.5, 6), // parapet coping
    ]);

    // Cargo warehouse: a long shed with a sawtooth roof and a row of loading docks.
    const shed = box(120, 12, 40, 0, 6, 0);
    const teeth = merge(
      Array.from({ length: 10 }, (_, index) => {
        const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(12, 0), new THREE.Vector2(12, 4)]);
        return new THREE.ExtrudeGeometry(shape, { depth: 40, bevelEnabled: false }).translate(-60 + index * 12, 12, -20);
      }),
    );
    const docks = merge(Array.from({ length: 8 }, (_, index) => box(6, 5, 0.4, -49 + index * 14, 2.5, 20.1)));
    const litDocks = merge([2, 5].map((index) => new THREE.PlaneGeometry(5.6, 4.6).translate(-49 + index * 14, 2.5, 20.35)));
    const dockCanopy = box(120, 0.35, 4.5, 0, 6.2, 22.2);
    const dockBumpers = merge(Array.from({ length: 8 }, (_, index) => box(6.6, 0.5, 0.6, -49 + index * 14, 1.35, 20.4)));
    const shedBand = glazingBand(110, 1.6, 4);
    const shedGlass = shedBand.glass.clone().translate(0, 9.6, 20.08);
    const shedFrames = shedBand.frames.clone().translate(0, 9.6, 20.08);
    const ulds = merge(
      Array.from({ length: 14 }, (_, index) =>
        box(3.2, 2.6, 2.4, -42 + (index % 7) * 4, 1.3, 27 + Math.floor(index / 7) * 3.4),
      ),
    );

    // Floodlight masts around the apron.
    const mastGeometry = merge([new THREE.CylinderGeometry(0.35, 0.6, 30, 10).translate(0, 15, 0), box(5, 1.6, 1.2, 0, 30.8, 0)]);
    const mastLamp = new THREE.PlaneGeometry(4.6, 1.2).translate(0, 30.8, 0.62);

    // Runway edge lights (the runway surface and its markings are in Ground.tsx).
    const edgeLights = merge(
      Array.from({ length: 81 }, (_, index) =>
        [-1, 1].map((side) => new THREE.SphereGeometry(0.35, 6, 4).translate(-800 + index * 20, 0.4, side * 24)),
      ).flat(),
    );

    // Control tower.
    const tower = merge([new THREE.CylinderGeometry(3, 4.2, 40, 16).translate(0, 20, 0), new THREE.CylinderGeometry(8, 7, 1.2, 20).translate(0, 40.6, 0)]);
    const towerCab = new THREE.CylinderGeometry(7.4, 6.4, 5, 20, 1, true).translate(0, 43.6, 0);
    const towerRoof = new THREE.CylinderGeometry(4, 7.8, 1.6, 20).translate(0, 46.9, 0);

    return {
      materials: { cladding, roof, doorLeaf, dark, windowGlass, frame, steel, interior, interiorShaded, accent, lamp, edgeLight, uld, forklift },
      geometries: {
        vault, hangarWalls, hangarAccent, hangarDoors, doorTrack, hangarInterior, trusses, highBays, hangarGlass, hangarFrames,
        shed, teeth, docks, litDocks, dockCanopy, dockBumpers, shedGlass, shedFrames, ulds, mastGeometry, mastLamp, edgeLights, tower, towerCab, towerRoof,
      },
    };
  }, [apronY]);
}

/** A forklift shuttling containers between the stack and an open dock. */
function Forklift({ material }: { material: THREE.Material }) {
  const group = useRef<THREE.Group>(null);
  const load = useRef<THREE.Mesh>(null);
  const geometry = useMemo(
    () => merge([box(3, 1.4, 1.6, 0, 1.0, 0), box(0.2, 3.2, 1.4, 1.7, 1.9, 0), box(1.2, 0.12, 1.2, 2.4, 0.5, 0), box(1.2, 0.12, 0.12, -0.3, 2.6, 0)]),
    [],
  );
  useFrame(({ clock }) => {
    if (!group.current) return;
    // 24 s loop: drive from the stack to the dock (carrying), back (empty), with pauses.
    const t = clock.elapsedTime % 24;
    const out = THREE.MathUtils.smoothstep(t, 1, 8);
    const back = THREE.MathUtils.smoothstep(t, 13, 20);
    const progress = out - back;
    group.current.position.set(-12 + progress * 24, 0, 29);
    group.current.rotation.y = t > 10.5 && t < 21 ? Math.PI : 0;
    if (load.current) load.current.visible = t < 10.5;
  });
  return (
    <group ref={group}>
      <mesh geometry={geometry} material={material} />
      <mesh ref={load} position={[2.4, 1.7, 0]}>
        <boxGeometry args={[2.4, 2.2, 2]} />
        <meshStandardMaterial color="#B8BDC0" roughness={0.5} metalness={0.6} />
      </mesh>
    </group>
  );
}

/**
 * One jet using the runway on a 110 s loop: a take-off roll and climb-out toward -x, a gap, then a
 * landing in the same direction with touchdown, roll-out and turn-off.
 */
function RunwayTraffic({ apronY }: { apronY: number }) {
  const plane = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const node = plane.current;
    if (!node) return;
    const t = clock.elapsedTime % 110;
    let x = 0;
    let y = 0;
    let pitch = 0;
    let visible = true;
    if (t < 26) {
      // Take-off roll: constant acceleration over 620 m.
      const a = (2 * 620) / 26 ** 2;
      x = 300 - 0.5 * a * t * t;
    } else if (t < 46) {
      // Rotate and climb out at take-off speed.
      const v = ((2 * 620) / 26 ** 2) * 26;
      const s = t - 26;
      x = 300 - 620 - v * s;
      y = 7 * s + 0.4 * s * s;
      pitch = Math.min(0.2, s * 0.08);
    } else if (t < 56) {
      visible = false;
    } else if (t < 84) {
      // Approach on a shallow glide path, touching down at x = 120.
      const s = t - 56;
      x = 120 + 75 * (28 - s);
      y = (28 - s) * 3.4;
      pitch = 0.06;
    } else if (t < 104) {
      // Roll-out: decelerate from 75 m/s to a stop over 750 m.
      const s = t - 84;
      x = 120 - (75 * s - (75 / 40) * s * s);
      pitch = s < 1.5 ? 0.06 * (1 - s / 1.5) : 0;
    } else {
      visible = false;
    }
    node.visible = visible;
    node.position.set(x, apronY + y, RUNWAY_Z);
    // Nose points to -x; nose-up pitch is a negative rotation about z.
    node.rotation.set(0, 0, -pitch);
  });
  return (
    <group ref={plane}>
      <Airliner lights livery="silver" />
    </group>
  );
}

export default function Facilities({ apronY }: { apronY: number }) {
  const { materials: m, geometries: g } = useFacilityResources(apronY);
  return (
    <group>
      {/* Runway and its traffic. */}
      <group position={[0, apronY + 0.03, RUNWAY_Z]}>
        <mesh geometry={g.edgeLights} material={m.edgeLight} />
      </group>
      <RunwayTraffic apronY={apronY} />

      {/* Maintenance hangar, west of the apron, doors open toward the terminal. */}
      <group position={[-150, apronY, -210]} rotation={[0, 0.35, 0]}>
        <mesh geometry={g.vault} material={m.roof} />
        <mesh geometry={g.hangarWalls} material={m.cladding} />
        <mesh geometry={g.hangarAccent} material={m.accent} />
        <mesh geometry={g.hangarDoors} material={m.doorLeaf} />
        <mesh geometry={g.doorTrack} material={m.steel} />
        <mesh geometry={g.hangarInterior} material={m.interiorShaded} />
        <mesh geometry={g.trusses} material={m.steel} />
        <mesh geometry={g.highBays} material={m.lamp} />
        <mesh geometry={g.hangarGlass} material={m.windowGlass} />
        <mesh geometry={g.hangarFrames} material={m.frame} />
      </group>

      {/* Cargo warehouse, east of the apron, with docks, containers and a forklift. */}
      <group position={[150, apronY, -205]} rotation={[0, -0.3, 0]}>
        <mesh geometry={g.shed} material={m.cladding} />
        <mesh geometry={g.teeth} material={m.roof} />
        <mesh geometry={g.docks} material={m.dark} />
        <mesh geometry={g.litDocks} material={m.interior} />
        <mesh geometry={g.dockCanopy} material={m.steel} />
        <mesh geometry={g.dockBumpers} material={m.dark} />
        <mesh geometry={g.shedGlass} material={m.windowGlass} />
        <mesh geometry={g.shedFrames} material={m.frame} />
        <mesh geometry={g.ulds} material={m.uld} />
        <Forklift material={m.forklift} />
      </group>

      {/* Floodlight masts. */}
      {[
        [-75, -55],
        [75, -60],
        [-20, -118],
        [110, -130],
      ].map(([x, z]) => (
        <group key={`${x}:${z}`} position={[x, apronY, z]} rotation={[0, Math.atan2(-x, 30 - z), 0]}>
          <mesh geometry={g.mastGeometry} material={m.roof} />
          <mesh geometry={g.mastLamp} material={m.lamp} />
        </group>
      ))}

      {/* Control tower. */}
      <group position={[-235, apronY, -345]}>
        <mesh geometry={g.tower} material={m.cladding} />
        <mesh geometry={g.towerCab}>
          <meshStandardMaterial color="#5E7B86" roughness={0.1} metalness={0.6} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={g.towerRoof} material={m.dark} />
      </group>
    </group>
  );
}
