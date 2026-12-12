import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { Selection } from './components/TWABoardHousing';

// The 3D scene (three.js and friends) loads as a separate chunk, so the page chrome appears first.
const TWABoardHousing = lazy(() => import('./components/TWABoardHousing'));
import {
  ROTATION_PERIOD,
  ROWS_PER_BOARD,
  ambientFlip,
  emptyBoardState,
  initialBoardState,
  msUntilNextRotation,
  rotationDay,
  type Board,
  type BoardState,
} from './data/governanceService';
import { enableSound, muteSound, subscribeSoundState, unmuteSound, type SoundState } from './utils/soundEngine';
import SourcesPanel from './components/SourcesPanel';
import TitleCard from './components/TitleCard';
import { TOUR_ENABLED, type TourActions } from './tour/tourMode';

/**
 * A row turns over every 10 to 15 seconds. Flips are planned up to 14.5 s apart, leaving half a
 * second of margin for timer jitter on a busy device.
 */
const AMBIENT_MIN_MS = 10_000;
const AMBIENT_MAX_MS = 14_500;

/** True on narrow portrait screens (phones), where one board is framed at a time. */
function useCompactLayout(): boolean {
  const query = '(max-aspect-ratio: 1/1) and (max-width: 820px)';
  const [compact, setCompact] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setCompact(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return compact;
}

function dayStamp(day: number): string {
  const date = new Date(day * ROTATION_PERIOD);
  return date.toISOString().slice(0, 10).replace(/-/g, '.');
}

export default function App() {
  const [board, setBoard] = useState<BoardState>(emptyBoardState);
  const [reshuffle, setReshuffle] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [sound, setSound] = useState<SoundState>('off');
  const [showSources, setShowSources] = useState(false);
  const compact = useCompactLayout();
  const [focusBoard, setFocusBoard] = useState<Board>('departures');
  const [titleOpen, setTitleOpen] = useState(false);

  // The ?tour=1 camera tour drives the same state as a visitor's clicks. Null for every visitor.
  const tour = useMemo<TourActions | null>(
    () =>
      TOUR_ENABLED
        ? {
            reshuffle: () => {
              setSelection(null);
              setReshuffle((value) => value + 1);
            },
            clickRow: (side, row, flip) => {
              if (flip) setBoard((current) => ambientFlip(current, side, row));
              setShowSources(false);
              setFocusBoard(side);
              setSelection({ board: side, row });
            },
            clearSelection: () => setSelection(null),
            setSourcesOpen: setShowSources,
            setTitleOpen,
            startSound: () => void unmuteSound(),
            stopSound: muteSound,
          }
        : null,
    [],
  );

  // Populate after the first frame so the opening cascade is visible, then check the 24-hour
  // rotation on a timer aligned to the boundary, and again whenever the tab regains focus.
  useEffect(() => {
    const start = window.setTimeout(() => setBoard(initialBoardState(rotationDay(), reshuffle)), 600);
    const sync = () => {
      setBoard((current) => {
        const day = rotationDay();
        return day === current.day && current.queues.departures.length > 0
          ? current
          : initialBoardState(day, reshuffle);
      });
    };
    let interval = 0;
    const align = window.setTimeout(() => {
      sync();
      interval = window.setInterval(sync, ROTATION_PERIOD);
    }, msUntilNextRotation() + 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(align);
      window.clearInterval(interval);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reshuffle]);

  // Ambient flips: every 10 to 15 seconds exactly one row turns over on one of the boards. A tick is
  // never skipped: the row open in the dossier is excluded from the draw rather than ending the
  // tick, and if the chosen board has nothing new to show, the other board flips instead.
  useEffect(() => {
    let timer = 0;
    const flipOnce = (current: BoardState): BoardState => {
      const first: Board = Math.random() < 0.5 ? 'departures' : 'arrivals';
      const sides: Board[] = [first, first === 'departures' ? 'arrivals' : 'departures'];
      for (const side of sides) {
        const rows = Array.from({ length: ROWS_PER_BOARD }, (_, row) => row).filter(
          (row) => !(selection?.board === side && selection.row === row),
        );
        const row = rows[Math.floor(Math.random() * rows.length)];
        const next = ambientFlip(current, side, row);
        if (next !== current) return next;
      }
      return current;
    };
    // Each flip is planned from the previous flip's planned time, not from when its timer happened to
    // run, so a busy main thread can't push the gaps past the ceiling.
    let plannedAt = performance.now();
    const schedule = () => {
      plannedAt += AMBIENT_MIN_MS + Math.random() * (AMBIENT_MAX_MS - AMBIENT_MIN_MS);
      timer = window.setTimeout(() => {
        setBoard(flipOnce);
        // After a long stall (e.g. a hidden tab), restart the rhythm rather than firing a burst.
        if (performance.now() - plannedAt > AMBIENT_MAX_MS) plannedAt = performance.now();
        schedule();
      }, Math.max(0, plannedAt - performance.now()));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [selection]);

  // Sound is on by default; it becomes audible on the first tap, click or key press, as browsers require.
  useEffect(() => {
    const unsubscribe = subscribeSoundState(setSound);
    enableSound();
    return unsubscribe;
  }, []);

  const toggleSound = () => {
    // The label shows the current setting, so a click always flips it, even before audio has started.
    if (sound === 'off') void unmuteSound();
    else muteSound();
  };

  const selectedItem = selection ? board[selection.board][selection.row]?.item ?? null : null;
  const selectedStatus = selection ? board[selection.board][selection.row]?.status.trim() : '';

  return (
    <main className="relative isolate flex h-full flex-col overflow-hidden bg-[#dfe6e8]">
      <header className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 px-4 pt-5 sm:px-10 sm:pt-8 short:pt-3">
        <TitleCard forceOpen={titleOpen} />
        <div className="flex items-center gap-3 sm:gap-4">
          <span className="hidden items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-[#4f5852] sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#709776] shadow-[0_0_10px_#709776]" />
            Rotation {dayStamp(board.day)}
          </span>
          <button
            type="button"
            data-tour="sources"
            onClick={() => setShowSources((open) => !open)}
            aria-expanded={showSources}
            className="pointer-events-auto whitespace-nowrap border border-[#596058]/30 bg-[#eef1ee]/75 px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.18em] text-[#3b433d] backdrop-blur transition hover:border-[#596058]/65 hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#596058]"
          >
            Sources
          </button>
          <button
            type="button"
            onClick={toggleSound}
            aria-label={
              sound === 'on'
                ? 'Mute split-flap sound'
                : sound === 'waiting'
                  ? 'Split-flap sound starts on your first tap or click'
                  : 'Unmute split-flap sound'
            }
            aria-pressed={sound !== 'off'}
            className="pointer-events-auto whitespace-nowrap border border-[#596058]/30 bg-[#eef1ee]/75 px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.18em] text-[#3b433d] backdrop-blur transition hover:border-[#596058]/65 hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#596058]"
          >
            {sound === 'off' ? 'Sound off' : 'Sound on'}
          </button>
        </div>
      </header>

      <section className="relative flex min-h-0 flex-1 items-center justify-center">
        <div className="absolute inset-0">
          <Suspense
            fallback={
              <p className="flex h-full items-center justify-center text-[10px] uppercase tracking-[0.3em] text-[#4f5852]">
                Now boarding…
              </p>
            }
          >
            <TWABoardHousing
              departures={board.departures}
              arrivals={board.arrivals}
              selection={selection}
              onSelect={setSelection}
              focus={compact ? focusBoard : null}
              tour={tour}
            />
          </Suspense>
        </div>
        {compact ? (
          <div
            role="group"
            aria-label="Board"
            className="absolute bottom-6 left-4 z-10 flex border short:bottom-3 border-[#596058]/35 bg-[#eef1ee]/80 backdrop-blur"
          >
            {(['departures', 'arrivals'] as const).map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={focusBoard === side}
                onClick={() => {
                  setSelection(null);
                  setFocusBoard(side);
                }}
                className={`px-3 py-3 text-[9px] font-semibold uppercase tracking-[0.16em] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#596058] ${
                  focusBoard === side ? 'bg-[#2c332e] text-[#f3f1ea]' : 'text-[#2c332e]'
                }`}
              >
                {side === 'departures' ? 'Departures' : 'Arrivals'}
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          aria-label="Reshuffle board"
          onClick={() => {
            setSelection(null);
            setReshuffle((value) => value + 1);
          }}
          className="absolute bottom-6 right-4 z-10 inline-flex items-center gap-3 border border-[#596058]/35 bg-[#eef1ee]/80 px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#2c332e] shadow-[0_8px_24px_rgba(40,50,50,0.14)] backdrop-blur transition duration-200 hover:-translate-y-0.5 hover:border-[#596058]/70 hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#596058] sm:right-10 sm:bottom-9 short:bottom-3 short:py-2"
        >
          <span className="text-sm leading-none" aria-hidden="true">↻</span>
          <span className={compact ? 'sr-only' : undefined}>Reshuffle Board</span>
        </button>
        {showSources ? (
          <SourcesPanel
            onBoard={new Set([...board.departures, ...board.arrivals].map((entry) => entry.id))}
            onOpenEntry={(id) => {
              for (const side of ['departures', 'arrivals'] as const) {
                const row = board[side].findIndex((entry) => entry.id === id);
                if (row >= 0) {
                  setShowSources(false);
                  if (compact) setFocusBoard(side);
                  setSelection({ board: side, row });
                  return;
                }
              }
            }}
            onClose={() => setShowSources(false)}
          />
        ) : null}
        {selection && selectedItem ? (
          <aside
            role="dialog"
            aria-modal="false"
            aria-labelledby="dossier-title"
            className="absolute inset-x-4 bottom-20 z-20 max-h-[50%] overflow-y-auto border border-white/60 bg-[#f6f4ee]/90 p-6 text-[#2c332e] shadow-[0_24px_70px_rgba(30,40,40,0.25)] backdrop-blur-xl sm:inset-x-auto sm:bottom-auto sm:right-10 sm:top-1/2 sm:max-h-[calc(100%-9rem)] sm:w-[380px] sm:-translate-y-1/2 sm:p-7 short:bottom-3 short:top-14 short:max-h-none short:translate-y-0 short:p-5"
          >
            <div className="mb-5 flex items-center justify-between border-b border-[#656b61]/20 pb-3">
              <span className="text-[9px] font-semibold uppercase tracking-[0.24em] text-[#6f6a5d]">
                {selection.board === 'departures' ? 'Departure' : 'Arrival'} / {selectedItem.code}
              </span>
              <span className="text-[9px] font-semibold uppercase tracking-[0.2em] text-[#9b2638]">Satire</span>
            </div>
            <h2 id="dossier-title" className="font-serif text-2xl leading-tight tracking-wide">
              {selectedItem.title}
            </h2>
            <p className="mt-2 text-[11px] uppercase tracking-[0.14em] text-[#6f6a5d]">{selectedItem.body}</p>
            <dl className="my-5 grid grid-cols-2 gap-4 border-y border-[#656b61]/15 py-4">
              <div>
                <dt className="mb-1 text-[9px] uppercase tracking-[0.2em] text-[#77746a]">Target</dt>
                <dd className="text-xs font-medium tracking-[0.12em]">{selectedItem.target}</dd>
              </div>
              <div>
                <dt className="mb-1 text-[9px] uppercase tracking-[0.2em] text-[#77746a]">Status</dt>
                <dd className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9b2638]">{selectedStatus}</dd>
              </div>
              {selectedItem.slipped ? (
                <div className="col-span-2">
                  <dt className="mb-1 text-[9px] uppercase tracking-[0.2em] text-[#77746a]">Schedule history</dt>
                  <dd className="text-xs leading-relaxed tracking-[0.04em]">{selectedItem.slipped}</dd>
                </div>
              ) : null}
            </dl>
            <p className="text-[13px] leading-relaxed text-[#4f554d]">{selectedItem.dossier}</p>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <a
                href={selectedItem.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7e2936] underline decoration-[#9b2638]/35 underline-offset-4 hover:decoration-[#9b2638] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9b2638]"
              >
                {selectedItem.sourceLabel} ↗
              </a>
              <button
                type="button"
                onClick={() => setSelection(null)}
                className="border border-[#596058]/30 px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#3b433d] transition hover:border-[#596058]/70 hover:bg-white/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#596058]"
              >
                Back to Board
              </button>
            </div>
          </aside>
        ) : null}
      </section>
    </main>
  );
}
