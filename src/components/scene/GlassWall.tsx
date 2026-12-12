import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { FLOOR_Y, SEAM_HALF_WIDTH, SHELL_FRONT_Z, SHELL_HALF_WIDTH, glassTop, wallZ } from './layout';
import { makeGlassMaterial, type Glazing } from './glassMaterial';

const BAYS = 14;
const COLUMNS_PER_BAY = 4;
const TRANSOM_HEIGHTS = [FLOOR_Y + 0.32, -2.2, 1.9, 6.4, 10.6];
/** Depth of the head frame along the top of the glass. */
const HEAD_HEIGHT = 0.16;

interface Mullion {
  from: THREE.Vector3;
  to: THREE.Vector3;
  thickness: number;
  depth: number;
}

function basePoint(x: number): THREE.Vector3 {
  return new THREE.Vector3(x, FLOOR_Y, wallZ(x));
}

function topPoint(x: number): THREE.Vector3 {
  const top = glassTop(x);
  return new THREE.Vector3(x, top.y, top.z);
}

/** Point on the raked mullion line at x, at height y (null above the glass). */
function pointAtHeight(x: number, y: number): THREE.Vector3 | null {
  const bottom = basePoint(x);
  const top = topPoint(x);
  if (y > top.y - 0.15) return null;
  const t = (y - bottom.y) / (top.y - bottom.y);
  return bottom.lerp(top, t);
}

/**
 * Plan positions sampled along the wall: the pane columns, plus both sides of each edge of the
 * skylight seam, where the top of the glass steps up from the shell to the skylight.
 */
function topLineXs(): number[] {
  const columns = BAYS * COLUMNS_PER_BAY;
  const xs = Array.from({ length: columns + 1 }, (_, i) => -SHELL_HALF_WIDTH + (2 * SHELL_HALF_WIDTH * i) / columns);
  for (const side of [-1, 1]) xs.push(side * (SEAM_HALF_WIDTH - 0.002), side * (SEAM_HALF_WIDTH + 0.002));
  return xs.sort((a, b) => a - b);
}

/** All the panes as one surface whose top edge follows the underside of the roof. */
function makeGlassGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const xs = topLineXs();
  for (const x of xs) {
    const bottom = basePoint(x);
    const top = topPoint(x);
    positions.push(bottom.x, bottom.y, bottom.z, top.x, top.y, top.z);
  }
  for (let i = 0; i < xs.length - 1; i += 1) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeMullions(): Mullion[] {
  const mullions: Mullion[] = [];
  for (let i = 0; i <= BAYS; i += 1) {
    const x = -SHELL_HALF_WIDTH + (2 * SHELL_HALF_WIDTH * i) / BAYS;
    mullions.push({ from: basePoint(x), to: topPoint(x), thickness: 0.09, depth: 0.32 });
  }
  for (let bay = 0; bay < BAYS; bay += 1) {
    const x0 = -SHELL_HALF_WIDTH + (2 * SHELL_HALF_WIDTH * bay) / BAYS;
    const x1 = -SHELL_HALF_WIDTH + (2 * SHELL_HALF_WIDTH * (bay + 1)) / BAYS;
    for (const y of TRANSOM_HEIGHTS) {
      const from = pointAtHeight(x0, y);
      const to = pointAtHeight(x1, y);
      if (from && to) mullions.push({ from, to, thickness: y === TRANSOM_HEIGHTS[0] ? 0.5 : 0.07, depth: 0.22 });
    }
  }
  // Head frame: a continuous channel along the top of the glass, tight against the roof, so every
  // mullion lands on a frame rather than stopping short against the concrete.
  const head = topLineXs().map((x) => topPoint(x).add(new THREE.Vector3(0, -HEAD_HEIGHT / 2 + 0.04, 0)));
  for (let i = 0; i < head.length - 1; i += 1) {
    mullions.push({ from: head[i], to: head[i + 1], thickness: HEAD_HEIGHT, depth: 0.3 });
  }
  return mullions;
}

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const up = new THREE.Vector3(0, 1, 0);

/** Phones get a smaller snapshot; the reflections are faint, so detail matters little there. */
const COARSE_POINTER = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * The hall snapshot behind the glass reflections: taken from just inside the window wall, between
 * it and the board, once the scene has had a moment to load. One cube render (six views) in all.
 */
const HALL_PROBE = {
  position: new THREE.Vector3(0, 2.2, -6.8),
  /** The hall as a box: side walls, floor, the mean height of the vault, glass to entrance. */
  boxMin: new THREE.Vector3(-SHELL_HALF_WIDTH, FLOOR_Y, -10.6),
  boxMax: new THREE.Vector3(SHELL_HALF_WIDTH, 12, SHELL_FRONT_Z),
  captureAfterSeconds: 2.5,
  size: COARSE_POINTER ? 256 : 512,
};

function useHallReflection(glazing: Glazing, glassMesh: React.RefObject<THREE.Mesh>) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const capture = useMemo(() => {
    const target = new THREE.WebGLCubeRenderTarget(HALL_PROBE.size, { type: THREE.HalfFloatType });
    const camera = new THREE.CubeCamera(0.2, 1200, target);
    camera.position.copy(HALL_PROBE.position);
    return { target, camera, elapsed: 0, done: false };
  }, []);

  useEffect(() => () => capture.target.dispose(), [capture]);

  useFrame((_, delta) => {
    if (capture.done) return;
    capture.elapsed += Math.min(delta, 0.1);
    if (capture.elapsed < HALL_PROBE.captureAfterSeconds) return;
    capture.done = true;
    // Photograph the hall without the glass itself, then hand the snapshot to the glass.
    const mesh = glassMesh.current;
    const autoClear = gl.autoClear;
    gl.autoClear = true; // the post-processing composer turns it off; each cube face needs a clear
    if (mesh) mesh.visible = false;
    capture.camera.update(gl, scene);
    if (mesh) mesh.visible = true;
    gl.autoClear = autoClear;
    // Ask three to (re)build the blurred reflection levels from the new snapshot.
    capture.target.texture.needsPMREMUpdate = true;
    glazing.reflectHall({ texture: capture.target.texture, ...HALL_PROBE });
  });
}

export default function GlassWall() {
  const glass = useMemo(makeGlassGeometry, []);
  const mullions = useMemo(makeMullions, []);
  const glazing = useMemo(
    () =>
      makeGlassMaterial({
        x0: -SHELL_HALF_WIDTH,
        bayWidth: (2 * SHELL_HALF_WIDTH) / BAYS,
        transoms: TRANSOM_HEIGHTS,
      }),
    [],
  );
  const frames = useRef<THREE.InstancedMesh>(null);
  const glassMesh = useRef<THREE.Mesh>(null);
  useHallReflection(glazing, glassMesh);

  useLayoutEffect(() => {
    const mesh = frames.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const direction = new THREE.Vector3();
    const middle = new THREE.Vector3();
    const scale = new THREE.Vector3();
    mullions.forEach(({ from, to, thickness, depth }, index) => {
      direction.subVectors(to, from);
      const length = direction.length();
      direction.normalize();
      quaternion.setFromUnitVectors(up, direction);
      middle.addVectors(from, to).multiplyScalar(0.5);
      scale.set(thickness, length, depth);
      matrix.compose(middle, quaternion, scale);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [mullions]);

  return (
    <group>
      <mesh ref={glassMesh} geometry={glass} material={glazing.material} renderOrder={2} />
      <instancedMesh ref={frames} args={[unitBox, undefined, mullions.length]} castShadow receiveShadow>
        <meshStandardMaterial color="#3E474A" metalness={0.75} roughness={0.42} />
      </instancedMesh>
    </group>
  );
}
