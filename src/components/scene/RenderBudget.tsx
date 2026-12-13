import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';

/*
 * Rendering budget helpers.
 *
 * StaticShadows: everything inside the sun's shadow frustum (the hall, lounges, board housing) is
 * static, and the moving aircraft and vehicles are far outside it. So the 4096 x 4096 shadow map is
 * rendered on load and once more after late geometry settles, instead of on every frame.
 *
 * RenderStats: append ?stats to the URL for a live readout of frame rate, draw calls, triangles
 * (counted across all post-processing passes), pixel ratio and canvas size, to compare browsers
 * and measure changes on real hardware.
 */

export function StaticShadows() {
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    const settle = window.setTimeout(() => {
      gl.shadowMap.needsUpdate = true;
    }, 1500);
    return () => {
      window.clearTimeout(settle);
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);
  return null;
}

const STATS_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('stats');

function StatsReadout() {
  const gl = useThree((state) => state.gl);
  const panel = useRef<HTMLDivElement | null>(null);
  const window_ = useRef({ start: performance.now(), frames: 0, calls: 0, triangles: 0 });

  useEffect(() => {
    gl.info.autoReset = false;
    const element = document.createElement('div');
    element.style.cssText =
      'position:fixed;left:8px;bottom:8px;z-index:50;padding:6px 8px;background:rgba(0,0,0,.7);color:#9f9;font:11px/1.4 ui-monospace,monospace;pointer-events:none;white-space:pre';
    document.body.appendChild(element);
    panel.current = element;
    return () => {
      element.remove();
      gl.info.autoReset = true;
    };
  }, [gl]);

  // Reset before any pass renders this frame, and read after all of them (priority 1 runs last).
  useFrame(() => gl.info.reset(), -1000);
  useFrame(() => {
    const stats = window_.current;
    stats.frames += 1;
    stats.calls += gl.info.render.calls;
    stats.triangles += gl.info.render.triangles;
    const elapsed = performance.now() - stats.start;
    if (elapsed >= 1000 && panel.current) {
      panel.current.textContent =
        `${((stats.frames * 1000) / elapsed).toFixed(1)} fps\n` +
        `${Math.round(stats.calls / stats.frames)} draw calls\n` +
        `${Math.round(stats.triangles / stats.frames / 1000)}k triangles\n` +
        `${gl.info.programs?.length ?? 0} shader programs\n` +
        `pixel ratio ${gl.getPixelRatio().toFixed(2)}, ${gl.domElement.width}x${gl.domElement.height}`;
      window_.current = { start: performance.now(), frames: 0, calls: 0, triangles: 0 };
    }
  }, 1);
  return null;
}

export function RenderStats() {
  return STATS_ENABLED ? <StatsReadout /> : null;
}

/*
 * FrameCap: renders at most 60 frames a second, whatever the display's refresh rate.
 *
 * Safari already limits pages to 60 fps on 120 Hz displays; Chrome and Edge render at the full
 * 120 Hz, which doubles the GPU load for the same picture and makes the scene judder as soon as a
 * frame takes longer than 8 ms. With the canvas in `frameloop="demand"`, this loop asks for a frame
 * every 1/60 s (an accumulator keeps the average exact on 90, 120 or 144 Hz displays), so every
 * browser runs the scene at the same pace.
 */
const FRAME_MS = 1000 / 60;

export function FrameCap() {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    let id = 0;
    let last = performance.now();
    let budget = FRAME_MS;
    const tick = (now: number) => {
      budget = Math.min(FRAME_MS * 2, budget + (now - last));
      last = now;
      // Fire slightly early (2 ms), so a 60 Hz display never skips a frame through timing jitter.
      if (budget >= FRAME_MS - 2) {
        budget = Math.max(0, budget - FRAME_MS);
        invalidate();
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [invalidate]);
  return null;
}

/*
 * Adaptive quality, the same in every browser.
 *
 * Each level sets a pixel budget (the canvas never renders more pixels than this, whatever the
 * screen), a pixel-ratio ceiling, MSAA (desktop) and bloom strength. The governor watches the real
 * frame rate in 1.5 s windows: two slow windows in a row (< 48 fps) step down a level; a long run of
 * full-rate windows steps back up, at most twice, so it never oscillates. It ignores the first
 * seconds after load and after each change (shader compiles, texture uploads, buffer resizes).
 * During the tour it settles while the start prompt shows and the opening frame holds, then locks,
 * so a recording never changes resolution mid-shot.
 */
export interface QualityLevel {
  pixelBudget: number;
  maxDpr: number;
  msaa: boolean;
  bloom: number;
}

export const QUALITY_LEVELS: QualityLevel[] = [
  { pixelBudget: 5.2e6, maxDpr: 2, msaa: true, bloom: 0.42 },
  { pixelBudget: 3.6e6, maxDpr: 1.6, msaa: true, bloom: 0.42 },
  { pixelBudget: 2.6e6, maxDpr: 1.25, msaa: false, bloom: 0.36 },
  { pixelBudget: 1.7e6, maxDpr: 1, msaa: false, bloom: 0.3 },
];

/** Pixel ratio for a level: native, capped by the level's ceiling and pixel budget. */
export function pixelRatioFor(level: QualityLevel, width: number, height: number): number {
  const native = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const budget = Math.sqrt(level.pixelBudget / Math.max(1, width * height));
  return Math.max(0.75, Math.min(native, level.maxDpr, budget));
}

interface GovernorProps {
  level: number;
  setLevel: (level: number) => void;
  /** Lowest level index allowed (phones start lower). */
  floor?: number;
  /** When true, measurements stop and the level stays as it is. */
  locked: () => boolean;
}

export function QualityGovernor({ level, setLevel, floor = 0, locked }: GovernorProps) {
  const state = useRef({ windowStart: 0, frames: 0, settleUntil: 0, slow: 0, fast: 0, ups: 0 });
  useEffect(() => {
    // Give each level time to settle before judging it.
    state.current.settleUntil = performance.now() + (state.current.windowStart === 0 ? 3000 : 1500);
    state.current.windowStart = performance.now();
    state.current.frames = 0;
    state.current.slow = 0;
    state.current.fast = 0;
  }, [level]);
  useFrame(() => {
    const s = state.current;
    const now = performance.now();
    if (locked() || now < s.settleUntil || document.visibilityState !== 'visible') {
      s.windowStart = now;
      s.frames = 0;
      return;
    }
    s.frames += 1;
    const elapsed = now - s.windowStart;
    if (elapsed < 1500) return;
    const fps = (s.frames * 1000) / elapsed;
    s.windowStart = now;
    s.frames = 0;
    s.slow = fps < 48 ? s.slow + 1 : 0;
    s.fast = fps >= 57 ? s.fast + 1 : 0;
    if (s.slow >= 2 && level < QUALITY_LEVELS.length - 1) {
      setLevel(level + 1);
    } else if (s.fast >= 8 && level > floor && s.ups < 2) {
      s.ups += 1;
      setLevel(level - 1);
    }
  });
  return null;
}
