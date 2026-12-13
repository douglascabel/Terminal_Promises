import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { rowPosition } from './scene/Board';
import { BOARD_Y, BOARD_Z } from './scene/layout';
import type { Board } from '../data/governanceService';
import { TOUR_AUTOSTART, TOUR_PREVIEW_SHOT, type TourActions } from '../tour/tourMode';
import { centreOf, showClickRipple, showCut, showStartPrompt } from '../tour/tourOverlay';

/*
 * Cinematic tour (?tour=1). A scripted camera glides through the phases below while the tour clicks
 * a departures row, an arrivals row and the title, then glides back to
 * the opening frame and starts again (or, with loop off, cuts to black).
 *
 * World layout, for editing the shots below (metres; y is up, the hall looks toward -z):
 *   board housing   centre (0, 2.12, 0.3), 18.3 wide × 5.22 tall; face at z ≈ 1.0
 *   departures      left half, centre x = -4.2; arrivals right half, centre x = +4.2
 *   rows            7 per board, row 0 at y = 3.10, then every 0.40 down (row 6 at y = 0.70)
 *   floor           y = -5.68; side walls at x = ±17.5 (balconies from |x| > 15.1)
 *   window wall     z ≈ -9.4 behind the board, raking outward; apron and jets beyond it
 *   board top       y = 4.73; hanging cables above it at x = ±2.4 and ±6.2 (z = 0.2)
 *   vault           underside ≈ 8.3–9.7 m high on the centre line, much higher toward the sides
 * Keep camera waypoints within |x| < 13, y between -3 and 6.5, z > -7, and off the board. Crossing
 * over the board, stay at least 1 m above its top and away from the cables (x = 0 or x ≈ ±4.3).
 */

// ─── 1. Timing (seconds) ────────────────────────────────────────────────────────────────────────
export const TOUR_TIMING = {
  /** With ?autostart=1: wait this long after the scene appears before starting. */
  autostartDelay: 4,
  /** Pause on the wide frame before the opening zoom begins (the reshuffle cascade starts here). */
  openingHold: 1.2,
  /** Phase 1: very slow zoom from the wide establishing frame to the full board. */
  openingZoom: 12,
  /** Phase 2: ease in to the departures row, click it, hold to read the dossier. */
  departuresApproach: 3.4,
  departuresHold: 5,
  /** Phase 3: glide back to the full board (the dossier closes as the move starts). */
  backToBoard: 3.2,
  /** Phase 4: rise up and over the board, look out left over the apron, then right. */
  overTheBoard: 4.2,
  /** Phase 4 swoop: out to the left, then across to the right, in one continuous move. */
  sweep: 7.6,
  /** Share of the swoop spent going left (the rest sweeps right). */
  sweepTurn: 0.4,
  /** Peak bank into the left turn and the right sweep (radians; positive banks left). */
  sweepBank: { left: 0.06, right: -0.075 },
  /** Lens widening at the fastest point of the right sweep (degrees). */
  sweepFovBoost: 5,
  /** Phase 5: back over the board and down to the arrivals row, click it, hold to read the dossier. */
  arrivalsApproach: 6.5,
  arrivalsHold: 5,
  /** Phase 6: pull back to the full board. */
  backToBoardAgain: 3,
  /** Phase 7: a beat on the full board before the title is clicked. */
  beforeTitle: 1,
  /** Phase 7: the title's card stays open this long. */
  titleHold: 5,
  /** Loop: glide from the board back to the opening wide frame, then the tour starts again. */
  returnToStart: 7,
  /** Largest timeline step per frame, so a dropped frame while recording never makes the camera jump. */
  maxFrameDelta: 0.05,
} as const;

// ─── 2. What the tour clicks, and how it looks ──────────────────────────────────────────────────
export const TOUR_OPTIONS = {
  departuresRow: 2,
  arrivalsRow: 3,
  /** Turn the clicked row over to its next entry, so the click is seen and heard (flaps + sound). */
  flipClickedRows: true,
  /** Reshuffle at the start of each loop, so the opening zoom plays over a full-board cascade. */
  reshuffleAtStart: true,
  /** Run forever, gliding back to the opening frame; false ends with a hard cut to black instead. */
  loop: true,
  /** A soft ring where each click happens, so the interaction reads in the video. */
  clickRipples: true,
  /** Hide the mouse pointer while the tour runs. */
  hideCursor: true,
  /** Without loop: silence the board at the cut. */
  muteAtCut: true,
  /** Vertical field of view: 16:9 recordings, and portrait windows (9:16 recorded directly). */
  fov: { landscape: 36, portrait: 54 },
} as const;

// ─── 3. Camera shots ────────────────────────────────────────────────────────────────────────────
type Point = readonly [number, number, number];

interface Shot {
  position: Point;
  target: Point;
}

const BOARD_CENTRE: Point = [0, BOARD_Y + 0.43, BOARD_Z];

export const TOUR_SHOTS = {
  /** Phase 1 start: far down the hall, low, with the vault and side balconies in frame. */
  wide: { position: [0, 0.2, 44], target: [0, BOARD_Y + 0.9, BOARD_Z] },
  /** The full board, centred with margin in 16:9 (the divider stays centred for a 9:16 crop). */
  board: { position: [0, 2.0, 21], target: BOARD_CENTRE },
  /** Phase 7: a slow push-in on the full board under the title card. */
  boardClose: { position: [0, 2.15, 19.4], target: BOARD_CENTRE },
} satisfies Record<string, Shot>;

/** Camera offset from a row's centre when framing that row (the whole row fits a 16:9 frame). */
export const ROW_FRAMING: Point = [0, -0.35, 8.2];

/**
 * Phase 4–5 path, as lists of waypoints (camera position + the point it looks at). Each list is one
 * smooth move; the camera travels at a steady speed through the positions while its aim follows
 * the targets.
 */
export const OVER_THE_BOARD = {
  /** Up from the board shot, swooping over the top of the board (between the middle cables). */
  rise: [
    TOUR_SHOTS.board,
    { position: [0, 5.4, 9.5], target: [0, 3.2, -12] },
    { position: [0, 6.6, 1.4], target: [0, 1.2, -30] },
    { position: [0, 6.3, -3.2], target: [0, 0.5, -40] },
  ],
  /**
   * One continuous swoop: glide out to the left behind the board while turning to look across the
   * left apron, loop round toward the glass, then a fast, low arc across to the right apron.
   */
  sweep: [
    { position: [0, 6.3, -3.2], target: [0, 0.5, -40] },
    { position: [-3.4, 5.9, -4.4], target: [-20, -0.5, -40] },
    { position: [-6.2, 5.5, -5.4], target: [-38, -1.5, -30] },
    { position: [-2.8, 5.0, -6.9], target: [-14, -0.5, -46] },
    { position: [2.8, 5.0, -6.9], target: [14, -0.5, -46] },
    { position: [6.2, 5.5, -5.4], target: [38, -1.5, -30] },
  ],
} satisfies Record<string, Shot[]>;

// ─── Timeline ───────────────────────────────────────────────────────────────────────────────────

type Ease = (t: number) => number;
const easeInOutSine: Ease = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const easeInOutCubic: Ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

type TourEvent =
  | { type: 'reshuffle' }
  | { type: 'clickRow'; board: Board; row: number }
  | { type: 'clearSelection' }
  | { type: 'title'; open: boolean }
  | { type: 'cut' };

interface Move {
  phase: string;
  start: number;
  duration: number;
  path: THREE.CatmullRomCurve3;
  aim: THREE.CatmullRomCurve3;
  ease: Ease;
  /** Camera roll (radians) and field-of-view widening (degrees) over the move, from eased progress. */
  bank?: (u: number) => number;
  fovBoost?: (u: number) => number;
  /** Events at seconds into this move. */
  events: { at: number; event: TourEvent }[];
}

const toVector = (point: Point) => new THREE.Vector3(point[0], point[1], point[2]);

function curve(points: Point[]): THREE.CatmullRomCurve3 {
  // A two-point curve is a straight line; centripetal Catmull-Rom avoids overshoot on longer paths.
  return new THREE.CatmullRomCurve3(points.map(toVector), false, 'centripetal');
}

function rowShot(board: Board, row: number): Shot {
  const centre = rowPosition({ board, row });
  return {
    position: [centre.x + ROW_FRAMING[0], centre.y + ROW_FRAMING[1], centre.z + ROW_FRAMING[2]],
    target: [centre.x, centre.y, centre.z],
  };
}

/** A gentle approach: through a point between the two shots, slightly raised, so the move arcs. */
function approach(from: Shot, to: Shot): Shot[] {
  const mid = (a: Point, b: Point, lift: number): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + lift, (a[2] + b[2]) / 2];
  return [from, { position: mid(from.position, to.position, 0.35), target: mid(from.target, to.target, 0) }, to];
}

export function buildTimeline(): Move[] {
  const t = TOUR_TIMING;
  const o = TOUR_OPTIONS;
  const departures = rowShot('departures', o.departuresRow);
  const arrivals = rowShot('arrivals', o.arrivalsRow);
  const steps: Omit<Move, 'start'>[] = [];
  const add = (
    phase: string,
    duration: number,
    shots: Shot[],
    ease: Ease,
    events: Move['events'] = [],
    extras: Pick<Move, 'bank' | 'fovBoost'> = {},
  ) =>
    steps.push({
      phase,
      duration,
      path: curve(shots.map((shot) => shot.position)),
      aim: curve(shots.map((shot) => shot.target)),
      ease,
      events,
      ...extras,
    });

  const wide = TOUR_SHOTS.wide;
  add('0 · Wide establishing frame', t.openingHold, [wide, wide], easeInOutSine, o.reshuffleAtStart ? [{ at: 0, event: { type: 'reshuffle' } }] : []);
  add('1 · Slow opening zoom', t.openingZoom, [wide, TOUR_SHOTS.board], easeInOutSine);
  add('2 · Departures row: approach', t.departuresApproach, approach(TOUR_SHOTS.board, departures), easeInOutCubic);
  add('2 · Departures row: click and read', t.departuresHold, [departures, departures], easeInOutSine, [
    { at: 0, event: { type: 'clickRow', board: 'departures', row: o.departuresRow } },
  ]);
  add('3 · Back to the board', t.backToBoard, approach(departures, TOUR_SHOTS.board), easeInOutCubic, [
    { at: 0, event: { type: 'clearSelection' } },
  ]);
  add('4 · Up and over the board', t.overTheBoard, OVER_THE_BOARD.rise, easeInOutCubic);
  // Bank into the left turn, then the other way through the right sweep, widening the lens at speed.
  const turn = t.sweepTurn;
  const arc = (u: number, from: number, to: number) => (u <= from || u >= to ? 0 : Math.sin((Math.PI * (u - from)) / (to - from)));
  add('4 · Swoop left, then sweep right', t.sweep, OVER_THE_BOARD.sweep, easeInOutSine, [], {
    bank: (u) => t.sweepBank.left * arc(u, 0, turn) + t.sweepBank.right * arc(u, turn, 1),
    fovBoost: (u) => t.sweepFovBoost * arc(u, turn, 1),
  });
  // Back over the board between the right-hand cables (x ≈ 4.3), easing down to the arrivals row.
  const lookingRight = OVER_THE_BOARD.sweep[OVER_THE_BOARD.sweep.length - 1];
  add(
    '5 · Arrivals row: approach',
    t.arrivalsApproach,
    [
      lookingRight,
      { position: [4.3, 6.1, -1.2], target: [14, 0, -20] },
      { position: [4.3, 5.7, 4.2], target: [4.6, 1.6, -4] },
      arrivals,
    ],
    easeInOutCubic,
  );
  add('5 · Arrivals row: click and read', t.arrivalsHold, [arrivals, arrivals], easeInOutSine, [
    { at: 0, event: { type: 'clickRow', board: 'arrivals', row: o.arrivalsRow } },
  ]);
  add('6 · Back to the board', t.backToBoardAgain, approach(arrivals, TOUR_SHOTS.board), easeInOutCubic, [
    { at: 0, event: { type: 'clearSelection' } },
  ]);
  // Phase 7: one slow push-in, so the camera keeps breathing under the title card.
  const closingDuration = t.beforeTitle + t.titleHold;
  add('7 · The title card', closingDuration, [TOUR_SHOTS.board, TOUR_SHOTS.boardClose], easeInOutSine, [
    { at: t.beforeTitle, event: { type: 'title', open: true } },
    ...(o.loop ? [] : [{ at: closingDuration, event: { type: 'cut' } as const }]),
  ]);
  if (o.loop) {
    add('8 · Back to the opening frame', t.returnToStart, [TOUR_SHOTS.boardClose, { position: [0, 1.4, 32], target: [0, 2.9, BOARD_Z] }, wide], easeInOutSine, [
      { at: 0, event: { type: 'title', open: false } },
    ]);
  }

  let start = 0;
  return steps.map((step) => {
    const move = { ...step, start };
    start += step.duration;
    return move;
  });
}

// ─── Component ──────────────────────────────────────────────────────────────────────────────────

type Status = 'waiting' | 'running' | 'done';

/**
 * Replaces the visitor's camera controls while ?tour=1 is set. It owns the default camera, turns
 * off pointer events on the 3D scene so a stray mouse can't hover or click rows, and runs the
 * timeline from useFrame with a clamped delta.
 */
export default function TourCamera({ actions }: { actions: TourActions }) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const size = useThree((state) => state.size);
  const setEvents = useThree((state) => state.setEvents);
  const timeline = useMemo(buildTimeline, []);
  const total = timeline[timeline.length - 1].start + timeline[timeline.length - 1].duration;
  const status = useRef<Status>('waiting');
  const clock = useRef({ waited: 0, elapsed: 0, fired: new Set<string>() });
  const begin = useRef<() => void>(() => undefined);
  const position = useMemo(() => new THREE.Vector3(), []);
  const target = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    camera.fov = size.width >= size.height ? TOUR_OPTIONS.fov.landscape : TOUR_OPTIONS.fov.portrait;
    camera.updateProjectionMatrix();
  }, [camera, size.height, size.width]);

  // No raycast hover or clicks on rows while the tour drives the scene.
  useEffect(() => {
    setEvents({ enabled: false });
    return () => setEvents({ enabled: true });
  }, [setEvents]);

  // Start: on a click (which also unlocks audio), or by itself with ?autostart=1.
  useEffect(() => {
    document.documentElement.dataset.tour = 'waiting';
    console.info(
      '[tour] timeline (s)\n' +
        timeline.map((move) => `${move.start.toFixed(1).padStart(5)}  ${move.phase} (${move.duration}s)`).join('\n') +
        `\n${total.toFixed(1).padStart(5)}  ${TOUR_OPTIONS.loop ? 'loop to the start' : 'cut'}`,
    );
    begin.current = () => {
      if (status.current !== 'waiting') return;
      actions.startSound();
      status.current = 'running';
      document.documentElement.dataset.tour = 'running';
      if (TOUR_OPTIONS.hideCursor) document.body.style.cursor = 'none';
    };
    const removePrompt = TOUR_AUTOSTART || TOUR_PREVIEW_SHOT ? () => undefined : showStartPrompt(() => begin.current());
    return () => {
      removePrompt();
      document.body.style.cursor = '';
    };
  }, [actions, timeline, total]);

  const fire = (event: TourEvent) => {
    const ripple = (point: { x: number; y: number } | null) => {
      if (TOUR_OPTIONS.clickRipples && point) showClickRipple(point.x, point.y);
    };
    switch (event.type) {
      case 'reshuffle':
        actions.reshuffle();
        break;
      case 'clickRow': {
        const projected = rowPosition({ board: event.board, row: event.row }).project(camera);
        const canvas = document.querySelector('.board-canvas')?.getBoundingClientRect();
        if (canvas) {
          ripple({
            x: canvas.left + ((projected.x + 1) / 2) * canvas.width,
            y: canvas.top + ((1 - projected.y) / 2) * canvas.height,
          });
        }
        actions.clickRow(event.board, event.row, TOUR_OPTIONS.flipClickedRows);
        break;
      }
      case 'clearSelection':
        actions.clearSelection();
        break;
      case 'title':
        if (event.open) ripple(centreOf('title'));
        actions.setTitleOpen(event.open);
        break;
      case 'cut':
        showCut();
        if (TOUR_OPTIONS.muteAtCut) actions.stopSound();
        status.current = 'done';
        document.documentElement.dataset.tour = 'done';
        console.info('[tour] cut');
        break;
    }
  };

  useFrame((_, delta) => {
    if (TOUR_PREVIEW_SHOT) {
      camera.position.set(...TOUR_PREVIEW_SHOT.position);
      camera.lookAt(...TOUR_PREVIEW_SHOT.target);
      return;
    }
    const step = Math.min(delta, TOUR_TIMING.maxFrameDelta);
    const state = clock.current;
    if (status.current === 'done') return;
    if (status.current === 'waiting') {
      state.waited += step;
      if (TOUR_AUTOSTART && state.waited >= TOUR_TIMING.autostartDelay) begin.current();
    } else {
      state.elapsed += step;
      if (state.elapsed >= total) {
        if (TOUR_OPTIONS.loop) {
          // Back on the opening frame: start the timeline again, events and all.
          state.elapsed -= total;
          state.fired.clear();
        } else {
          state.elapsed = total;
        }
      }
    }

    const now = state.elapsed;
    const move = timeline.find((candidate) => now < candidate.start + candidate.duration) ?? timeline[timeline.length - 1];
    const local = Math.min(1, Math.max(0, (now - move.start) / move.duration));
    // Constant speed along the camera path; the aim follows the same segment of its own curve.
    const u = move.ease(local);
    const t = move.path.getLength() > 1e-4 ? move.path.getUtoTmapping(u, 0) : u; // 0: map by u
    move.path.getPoint(t, position);
    move.aim.getPoint(t, target);
    camera.position.copy(position);
    camera.lookAt(target);
    if (move.bank) camera.rotateZ(move.bank(u));
    const baseFov = size.width >= size.height ? TOUR_OPTIONS.fov.landscape : TOUR_OPTIONS.fov.portrait;
    const fov = baseFov + (move.fovBoost ? move.fovBoost(u) : 0);
    if (Math.abs(camera.fov - fov) > 1e-3) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    if (status.current !== 'running') return;
    // For recording scripts: the current phase, e.g. wait for [data-tour-phase^="5"].
    if (document.documentElement.dataset.tourPhase !== move.phase) document.documentElement.dataset.tourPhase = move.phase;
    timeline.forEach((candidate, index) => {
      for (const [eventIndex, { at, event }] of candidate.events.entries()) {
        const key = `${index}:${eventIndex}`;
        if (!state.fired.has(key) && now >= candidate.start + at - 1e-6) {
          state.fired.add(key);
          fire(event);
        }
      }
    });
  });

  return null;
}
