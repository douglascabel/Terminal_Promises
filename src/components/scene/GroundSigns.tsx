import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * Painted surface signs, following ICAO Annex 14 conventions:
 *  - stand numbers: yellow numerals with a black outline at the start of each lead-in line,
 *    readable by the pilot turning onto the stand;
 *  - taxiway information markings where the apron connectors meet taxiway A: a yellow box with
 *    the black taxiway designator, beside a location marking (black box, yellow border and
 *    yellow designator) naming the connector, A1 to A3;
 *  - mandatory instruction markings at the runway holding positions on both exits: a red box with
 *    the white runway designation, "09-27" (the end to the pilot's left first);
 *  - runway designators "09" and "27" beyond the threshold markings.
 * Ground markings are elongated along the direction of travel, so they read correctly from a
 * cockpit's grazing view. All signs come from one canvas atlas and are one draw call.
 */

interface Sign {
  kind: 'stand' | 'info' | 'location' | 'mandatory' | 'runway';
  text: string;
  /** Centre on the ground (world x, z, relative to the airfield's ground level). */
  x: number;
  z: number;
  /** Size across and along the direction of travel (m). */
  across: number;
  along: number;
  /** Direction the top of the characters points to (the direction of travel). */
  up: [number, number];
}

const CELL = 512;
const COLUMNS = 4;
/** How much longer than normal the characters are along the direction of travel. */
const ELONGATION = 2;

const COLORS = {
  yellow: '#E3B23C',
  black: '#141414',
  red: '#A51D29',
  white: '#F2F2EC',
};

function drawSign(context: CanvasRenderingContext2D, sign: Sign, left: number, top: number) {
  context.save();
  context.translate(left, top);
  context.beginPath();
  context.rect(0, 0, CELL, CELL);
  context.clip();
  const inset = CELL * 0.04;
  const background = { info: COLORS.yellow, location: COLORS.black, mandatory: COLORS.red } as Record<string, string>;
  if (background[sign.kind]) {
    context.fillStyle = background[sign.kind];
    context.fillRect(inset, inset, CELL - inset * 2, CELL - inset * 2);
  }
  if (sign.kind === 'location') {
    context.strokeStyle = COLORS.yellow;
    context.lineWidth = CELL * 0.05;
    context.strokeRect(CELL * 0.11, CELL * 0.11, CELL * 0.78, CELL * 0.78);
  }
  const ink = { stand: COLORS.yellow, info: COLORS.black, location: COLORS.yellow, mandatory: COLORS.white, runway: COLORS.white }[sign.kind];
  // Squeeze the text horizontally so that, mapped onto its plane, it is ELONGATION times longer
  // along the direction of travel than a normal glyph.
  const squeeze = sign.along / (sign.across * ELONGATION);
  const font = (size: number) => `700 ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  let size = CELL * 0.72;
  context.font = font(size);
  const maxWidth = CELL * (sign.kind === 'location' ? 0.6 : 0.82);
  const width = context.measureText(sign.text).width * squeeze;
  if (width > maxWidth) size *= maxWidth / width;
  context.font = font(size);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.translate(CELL / 2, CELL / 2 + size * 0.04);
  context.scale(squeeze, 1);
  if (sign.kind === 'stand') {
    context.lineJoin = 'round';
    context.lineWidth = size * 0.16;
    context.strokeStyle = COLORS.black;
    context.strokeText(sign.text, 0, 0);
  }
  context.fillStyle = ink;
  context.fillText(sign.text, 0, 0);
  context.restore();
}

/** A ground plane for one sign, its texture's top pointing along `up`, UVs into its atlas cell. */
function signPlane(sign: Sign, cell: number, rows: number): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(sign.across, sign.along).rotateX(-Math.PI / 2);
  // After rotateX the texture's top points to -z; turn it toward `up`.
  plane.rotateY(Math.atan2(-sign.up[0], -sign.up[1]));
  plane.translate(sign.x, 0, sign.z);
  const uv = plane.attributes.uv;
  const column = cell % COLUMNS;
  const row = Math.floor(cell / COLUMNS);
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, (column + uv.getX(i)) / COLUMNS, 1 - (row + 1 - uv.getY(i)) / rows);
  }
  return plane;
}

export interface SignLayout {
  runwayZ: number;
  taxiwayZ: number;
  /** Parked aircraft: [x, z, heading]. */
  stands: [number, number, number][];
  standNumbers: string[];
  /** x of the apron connectors onto the taxiway, and the z of their centre. */
  connectors: number[];
  connectorZ: number;
  /** x of the runway exits, and the z of their holding positions. */
  exits: number[];
  holdZ: number;
  /** x of the two runway thresholds (west, east). */
  thresholds: [number, number];
}

function layout(l: SignLayout): Sign[] {
  const signs: Sign[] = [];
  l.stands.forEach(([x, z, heading], index) => {
    // Nose toward the aircraft's local -x; the lead-in runs along it, ahead of the nose gear.
    const nose: [number, number] = [-Math.cos(heading), Math.sin(heading)];
    // Past the pushback tug parked at the nose, before the line turns toward the taxiway.
    const at = 18.4 + 21;
    signs.push({ kind: 'stand', text: l.standNumbers[index], x: x + nose[0] * at, z: z + nose[1] * at, across: 5, along: 7, up: nose });
  });
  l.connectors.forEach((x, index) => {
    // Facing the taxiway from the apron: designator on the right, location on the left.
    signs.push({ kind: 'location', text: `A${index + 1}`, x: x - 3.3, z: l.connectorZ, across: 5.6, along: 6, up: [0, -1] });
    signs.push({ kind: 'info', text: 'A', x: x + 3.3, z: l.connectorZ, across: 5.6, along: 6, up: [0, -1] });
  });
  for (const x of l.exits) {
    signs.push({ kind: 'mandatory', text: '09-27', x, z: l.holdZ + 9, across: 14, along: 7, up: [0, -1] });
  }
  signs.push({ kind: 'runway', text: '09', x: l.thresholds[0] + 52, z: l.runwayZ, across: 10, along: 12, up: [1, 0] });
  signs.push({ kind: 'runway', text: '27', x: l.thresholds[1] - 52, z: l.runwayZ, across: 10, along: 12, up: [-1, 0] });
  return signs;
}

export default function GroundSigns(props: SignLayout) {
  const { geometry, material } = useMemo(() => {
    const signs = layout(props);
    const rows = Math.ceil(signs.length / COLUMNS);
    const canvas = document.createElement('canvas');
    canvas.width = CELL * COLUMNS;
    canvas.height = CELL * rows;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to draw the ground signs.');
    signs.forEach((sign, index) => drawSign(context, sign, (index % COLUMNS) * CELL, Math.floor(index / COLUMNS) * CELL));
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const merged = mergeGeometries(signs.map((sign, index) => signPlane(sign, index, rows)));
    if (!merged) throw new Error('Unable to merge the ground signs.');
    return {
      geometry: merged,
      material: new THREE.MeshStandardMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        roughness: 0.75,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    };
    // The layout is static for the life of the scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <mesh geometry={geometry} material={material} position={[0, 0.07, 0]} renderOrder={1} receiveShadow />;
}
