import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FLOOR_Y } from './layout';
import Airliner, { AIRLINER_FOOTPRINT, type LiveryName } from './Airliner';
import { Turnaround } from './Apron';
import Facilities, { RUNWAY_Z } from './Facilities';
import Ground, { STANDS } from './Ground';
import Sky from './Sky';
import Woodland from './Vegetation';

const APRON_Y = FLOOR_Y - 0.5;

export const SUN_DIRECTION = new THREE.Vector3(-0.45, 0.42, -0.79).normalize();

/** Atmospheric haze: the scene fog and the sky's horizon share it, so distance blends into sky. */
export const HAZE = { color: '#C9D6DD', near: 170, far: 1150 };

/** Phones and tablets get a sparser woodland. */
const COARSE_POINTER = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Soft contact shadow for an aircraft: fuselage and wing footprints as blurred ellipses. */
function makeShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to draw the aircraft shadow.');
  const blob = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    context.save();
    context.translate(cx, cy);
    context.scale(rx, ry);
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, `rgba(0, 0, 0, ${alpha})`);
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(0, 0, 1, 0, Math.PI * 2);
    context.fill();
    context.restore();
  };
  blob(256, 256, 250, 34, 0.75); // fuselage, along x
  blob(262, 256, 70, 240, 0.55); // wings, along z
  blob(470, 256, 30, 70, 0.4); // tailplane
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const shadowTexture = makeShadowTexture();

interface AirlinerOnApronProps {
  position: [number, number, number];
  rotation: number;
  /** Ground handling around a parked aircraft; offset staggers the turnarounds. */
  turnaround?: number;
  lights?: boolean;
  livery?: LiveryName;
}

function ParkedAirliner({ position, rotation, turnaround, lights = false, livery }: AirlinerOnApronProps) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <Airliner lights={lights} livery={livery} />
      {turnaround !== undefined ? <Turnaround offset={turnaround} /> : null}
      <mesh position={[0.5, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <planeGeometry args={[AIRLINER_FOOTPRINT.length * 1.05, AIRLINER_FOOTPRINT.span * 1.05]} />
        <meshBasicMaterial map={shadowTexture} transparent opacity={0.3} depthWrite={false} />
      </mesh>
    </group>
  );
}

function TaxiingAirliner() {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!group.current) return;
    // A slow loop along the taxiway, 160 s per pass.
    const t = (clock.elapsedTime / 160) % 1;
    group.current.position.x = 260 - t * 520;
  });
  return (
    <group ref={group} position={[0, 0, 0]}>
      <ParkedAirliner position={[0, APRON_Y, -150]} rotation={0} lights livery="teal" />
    </group>
  );
}

/**
 * Distant skyline far beyond the runway: one instanced draw call. Fog turns it into hazy
 * silhouettes; each block gets a slightly different tone so the cluster does not read as one mass.
 */
function Skyline() {
  const towers = useMemo(() => {
    const random = (() => {
      let state = 7;
      return () => ((state = (state * 16807) % 2147483647) / 2147483647);
    })();
    const helper = new THREE.Object3D();
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#AEB9C1', roughness: 0.6, metalness: 0.2 }),
      90,
    );
    // A low, distant cluster with a few taller towers, 860-940 m out, mostly lost in haze.
    for (let i = 0; i < 90; i += 1) {
      const x = -520 + random() * 760;
      const cluster = Math.exp(-((x + 150) ** 2) / (2 * 180 ** 2));
      const height = 8 + random() * 18 + cluster * random() * 52;
      helper.position.set(x, APRON_Y + height / 2, -860 - random() * 80);
      helper.scale.set(8 + random() * 16, height, 8 + random() * 14);
      helper.rotation.set(0, (random() - 0.5) * 0.3, 0);
      helper.updateMatrix();
      mesh.setMatrixAt(i, helper.matrix);
      const tone = 0.8 + random() * 0.35;
      mesh.setColorAt(i, new THREE.Color(tone, tone * (0.98 + random() * 0.04), tone * (1 + random() * 0.06)));
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }, []);
  return <primitive object={towers} />;
}

const STAND_LIVERIES: LiveryName[] = ['navy', 'sunset'];

export default function Exterior() {
  return (
    <group>
      <Sky sun={SUN_DIRECTION} haze={HAZE.color} />
      <Ground y={APRON_Y} runwayZ={RUNWAY_Z} />
      <Skyline />
      <Woodland apronY={APRON_Y} lite={COARSE_POINTER} />
      {STANDS.map(([x, z, heading], index) => (
        <ParkedAirliner
          key={index}
          position={[x, APRON_Y, z]}
          rotation={heading}
          turnaround={index * 47}
          livery={STAND_LIVERIES[index % STAND_LIVERIES.length]}
        />
      ))}
      <TaxiingAirliner />
      <Facilities apronY={APRON_Y} />
    </group>
  );
}
