import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { CameraControls, ContactShadows, Environment, Lightformer } from '@react-three/drei';
import { Bloom, EffectComposer, HueSaturation, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import Board, { rowPosition, type Selection } from './scene/Board';
import type { Board as BoardName } from '../data/governanceService';
import Shell from './scene/Shell';
import GlassWall from './scene/GlassWall';
import SideWalls from './scene/SideWalls';
import Lounges from './scene/Lounge';
import Furnishings from './scene/Furnishings';
import Exterior, { HAZE, SUN_DIRECTION } from './scene/Exterior';
import { BOARD_SIDE_OFFSET, BOARD_Y, FLOOR_Y, validateLayout } from './scene/layout';
import { makeCameraColliders } from './scene/colliders';
import { FrameCap, pixelRatioFor, QUALITY_LEVELS, QualityGovernor, RenderStats, StaticShadows } from './scene/RenderBudget';
import type { BoardEntry } from '../data/governanceService';
import type { TourActions } from '../tour/tourMode';

// Loaded only when ?tour=1 is set, so visitors never download it.
const TourCamera = lazy(() => import('./TourCamera'));

export type { Selection };

interface TWABoardHousingProps {
  departures: BoardEntry[];
  arrivals: BoardEntry[];
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  /** On narrow portrait screens, frame one board at a time so the flaps stay legible. */
  focus: BoardName | null;
  /** Set only with ?tour=1: the scripted camera replaces the visitor's controls. */
  tour?: TourActions | null;
}

if (import.meta.env.DEV) {
  for (const problem of validateLayout()) console.error(`[layout] ${problem}`);
}

/** Phones and tablets: lighter shadows and resolution so the scene stays fluid. */
const COARSE_POINTER = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

const HOME_TARGET = new THREE.Vector3(0, BOARD_Y + 0.5, 0);
/** Default view: slightly below the board, looking up into the vault, as a visitor would. */
const HOME_ELEVATION = -0.04;

function CameraRig({ selection, focus }: { selection: Selection | null; focus: BoardName | null }) {
  const controls = useRef<CameraControls>(null);
  const size = useThree((state) => state.size);
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const colliders = useMemo(makeCameraColliders, []);

  // Collision: the camera is pulled in front of the vault, walls, glass, balconies and floor.
  useEffect(() => {
    if (controls.current) controls.current.colliderMeshes = colliders;
  }, [colliders]);

  useEffect(() => {
    const rig = controls.current;
    if (!rig) return;
    const aspect = size.width / Math.max(1, size.height);
    // Portrait screens get a wider lens so the camera can stay inside the hall.
    camera.fov = aspect < 1 ? 54 : 36;
    camera.updateProjectionMatrix();
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    // Fit the full 18.6-unit board width (plus margin) at any aspect ratio.
    const widthFit = 23 / (2 * Math.tan(halfFov) * aspect);
    // Short landscape windows (phones on their side) have a slimmer header, so the board can come
    // closer and fill more of the height.
    const short = size.height < 520 && aspect > 1;
    const heightFit = (short ? 10 : 14) / (2 * Math.tan(halfFov));
    const distance = Math.max(short ? 16 : 22, widthFit, heightFit);
    rig.maxDistance = Math.max(34, distance + 6);

    const fit = (width: number) => width / (2 * Math.tan(halfFov) * aspect);
    if (!selection && focus) {
      // One board, straight on, filling the width of a portrait screen.
      const x = (focus === 'departures' ? -1 : 1) * BOARD_SIDE_OFFSET;
      const focusDistance = Math.max(12, fit(10.6));
      void rig.setLookAt(x, HOME_TARGET.y, focusDistance, x, HOME_TARGET.y, HOME_TARGET.z, true);
    } else if (!selection) {
      void rig.setLookAt(
        0,
        HOME_TARGET.y + distance * Math.sin(HOME_ELEVATION),
        distance,
        HOME_TARGET.x,
        HOME_TARGET.y,
        HOME_TARGET.z,
        true,
      );
    } else if (aspect < 1) {
      // Portrait: show the whole row, raised into the upper part of the screen above the dossier.
      const row = rowPosition(selection);
      const rowDistance = Math.max(9, fit(8.8));
      const lift = rowDistance * Math.tan(halfFov) * 0.62;
      void rig.setLookAt(row.x, row.y - lift, row.z + rowDistance, row.x, row.y - lift, row.z, true);
    } else {
      const row = rowPosition(selection);
      // On wide screens the dossier sits on the right, so frame the row left of centre.
      const shift = aspect > 1.1 ? 1.9 : 0;
      void rig.setLookAt(row.x * 0.92 + shift, row.y - 0.25, 9.2, row.x + shift, row.y, row.z, true);
    }
  }, [camera, focus, selection, size.height, size.width]);

  return (
    <CameraControls
      ref={controls}
      makeDefault
      smoothTime={0.55}
      draggingSmoothTime={0.18}
      minDistance={6}
      maxDistance={34}
      minPolarAngle={Math.PI * 0.3}
      maxPolarAngle={Math.PI * 0.56}
      minAzimuthAngle={-0.75}
      maxAzimuthAngle={0.75}
      dollySpeed={0.6}
      truckSpeed={0}
    />
  );
}

/** Image-based lighting built from light cards, so reflections need no downloaded HDRI. */
function TerminalEnvironment() {
  return (
    <Environment resolution={256} frames={1} environmentIntensity={0.9}>
      <color attach="background" args={['#B9C9D2']} />
      {/* Daylight through the curtain wall behind the board. */}
      <Lightformer form="rect" intensity={3.2} color="#EAF3F8" position={[0, 2, -30]} scale={[80, 20, 1]} />
      {/* Bright sky dome above. */}
      <Lightformer form="rect" intensity={1.6} color="#DDE8F2" position={[0, 30, 0]} rotation-x={Math.PI / 2} scale={[60, 60, 1]} />
      {/* Warm bounce from the carpet. */}
      <Lightformer form="rect" intensity={0.22} color="#9A4A4E" position={[0, -12, 0]} rotation-x={-Math.PI / 2} scale={[60, 60, 1]} />
      {/* Skylight seam. */}
      <Lightformer form="rect" intensity={4} color="#FFFFFF" position={[0, 14, 4]} rotation-x={Math.PI / 2} scale={[1.2, 40, 1]} />
      {/* Side glazing. */}
      <Lightformer form="rect" intensity={1.2} color="#F4EEDF" position={[-30, 4, 0]} rotation-y={Math.PI / 2} scale={[40, 14, 1]} />
      <Lightformer form="rect" intensity={1.2} color="#F4EEDF" position={[30, 4, 0]} rotation-y={-Math.PI / 2} scale={[40, 14, 1]} />
    </Environment>
  );
}

/** Centre of the sun's shadow coverage: the hall and the near apron with its parked jets. */
const SHADOW_CENTRE = new THREE.Vector3(0, FLOOR_Y, -40);
/** Half-size of the shadow frustum (m). Rendered once (StaticShadows), so coverage is free per frame. */
const SHADOW_EXTENT = 80;

function Lighting() {
  const light = useRef<THREE.DirectionalLight>(null);
  const target = useRef<THREE.Object3D>(null);
  useEffect(() => {
    if (light.current && target.current) light.current.target = target.current;
  }, []);
  const sun = SUN_DIRECTION.clone().multiplyScalar(160).add(SHADOW_CENTRE);
  return (
    <>
      <hemisphereLight args={['#EEF3F6', '#E6DDD3', 0.85]} />
      <object3D ref={target} position={SHADOW_CENTRE} />
      <directionalLight
        ref={light}
        position={[sun.x, sun.y, sun.z]}
        intensity={3.1}
        color="#FFF2DE"
        castShadow
        shadow-mapSize={COARSE_POINTER ? [2048, 2048] : [4096, 4096]}
        shadow-camera-left={-SHADOW_EXTENT}
        shadow-camera-right={SHADOW_EXTENT}
        shadow-camera-top={SHADOW_EXTENT}
        shadow-camera-bottom={-SHADOW_EXTENT}
        shadow-camera-near={40}
        shadow-camera-far={340}
        shadow-bias={-0.0003}
        shadow-normalBias={0.06}
        shadow-radius={3}
      />
      {/* Soft fill on the board face from the hall. */}
      <spotLight
        position={[0, 9, 14]}
        angle={0.55}
        penumbra={1}
        intensity={140}
        distance={40}
        decay={2}
        color="#FFF4E2"
        target-position={[0, BOARD_Y, 0]}
      />
    </>
  );
}

/*
 * No screen-space ambient occlusion: its halos slide across the carpet as the view moves. Grounding
 * comes from the sun's shadow maps, contact shadows and the occlusion baked into the vault.
 */
function PostProcessing({ level }: { level: number }) {
  // Desktop: 4x MSAA on the scene render (clean geometry edges: flap cells, mullions, wings).
  // Phones and the lower quality levels: no MSAA but SMAA, which is much cheaper.
  const msaa = QUALITY_LEVELS[level].msaa && !COARSE_POINTER;
  const bloomIntensity = QUALITY_LEVELS[level].bloom;
  // The composer needs concrete effect children (no fragments), hence two explicit variants.
  return msaa ? (
    <EffectComposer multisampling={4} enableNormalPass={false}>
      <Bloom mipmapBlur luminanceThreshold={0.92} luminanceSmoothing={0.2} intensity={bloomIntensity} radius={0.7} />
      {/* AgX keeps whites and saturated reds natural; a small saturation lift restores the status tiles. */}
      <ToneMapping mode={ToneMappingMode.AGX} />
      <HueSaturation saturation={0.1} />
      <Vignette offset={0.32} darkness={0.42} />
    </EffectComposer>
  ) : (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <Bloom mipmapBlur luminanceThreshold={0.92} luminanceSmoothing={0.2} intensity={bloomIntensity} radius={0.7} />
      <ToneMapping mode={ToneMappingMode.AGX} />
      <HueSaturation saturation={0.1} />
      <Vignette offset={0.32} darkness={0.42} />
      <SMAA />
    </EffectComposer>
  );
}

/*
 * Everything that never changes after load, memoised so board updates (an ambient flip every
 * 10-15 s, a click, a reshuffle) re-render only the board. Without this, each update also re-ran the
 * one-shot passes of ContactShadows and the light-card Environment: drei counts their frames in the
 * component body, so every parent re-render rendered the contact shadows (about 120 draw calls) and
 * the environment cube again.
 */
const StaticScene = memo(function StaticScene() {
  return (
    <>
      <fog attach="fog" args={[HAZE.color, HAZE.near, HAZE.far]} />
      <TerminalEnvironment />
      <Lighting />
      <Exterior />
      <Shell />
      <GlassWall />
      <SideWalls />
      <Lounges />
      <Furnishings />
      <ContactShadows
        position={[0, FLOOR_Y + 0.012, 1]}
        opacity={0.55}
        scale={34}
        blur={2.4}
        far={3}
        resolution={1024}
        color="#3A1517"
        frames={1}
      />
    </>
  );
});

/** Phones start at the first level without MSAA; desktops at full quality. */
const START_LEVEL = COARSE_POINTER ? 2 : 0;

function useViewport() {
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return viewport;
}

export default function TWABoardHousing({ departures, arrivals, selection, onSelect, focus, tour = null }: TWABoardHousingProps) {
  // Quality is chosen the same way in every browser (see QualityGovernor): native pixel ratio up to
  // a pixel budget, stepped down only if the measured frame rate says so.
  const [level, setLevel] = useState(START_LEVEL);
  const viewport = useViewport();
  const dpr = pixelRatioFor(QUALITY_LEVELS[level], viewport.width, viewport.height);
  // In the tour, the governor settles before the camera starts moving, then locks.
  const tourRunningSince = useRef<number | null>(null);
  const locked = useCallback(() => {
    if (!tour) return false;
    const mode = document.documentElement.dataset.tour;
    if (mode !== 'running' && mode !== 'done') return false;
    tourRunningSince.current ??= performance.now();
    return performance.now() - tourRunningSince.current > 2500;
  }, [tour]);

  return (
    <Canvas
      className="board-canvas"
      shadows="soft"
      dpr={dpr}
      // Frames are requested by FrameCap: at most 60 a second, in every browser.
      frameloop="demand"
      camera={{ position: [0, 3, 26], fov: 36, near: 0.5, far: 1200 }}
      gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
      onCreated={({ gl }) => {
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.toneMappingExposure = 1;
      }}
    >
      <FrameCap />
      <QualityGovernor level={level} setLevel={setLevel} floor={START_LEVEL} locked={locked} />
      <StaticScene />
      <Board departures={departures} arrivals={arrivals} selection={selection} onSelect={onSelect} />
      {tour ? (
        <Suspense fallback={null}>
          <TourCamera actions={tour} />
        </Suspense>
      ) : (
        <CameraRig selection={selection} focus={focus} />
      )}
      <PostProcessing level={level} />
      <StaticShadows />
      <RenderStats />
    </Canvas>
  );
}
