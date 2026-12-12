import type { Board } from '../data/governanceService';

/*
 * Cinematic tour for recording a promotional video. It is active only with ?tour=1 in the URL;
 * without it, none of the tour code runs and the page behaves exactly as for every visitor.
 *
 *   ?tour=1               show "Click anywhere to start the tour"; the click also unlocks audio.
 *   ?tour=1&autostart=1   start by itself after the scene settles (for headless recording).
 */
const params = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search);

export const TOUR_ENABLED = params.get('tour') === '1';
export const TOUR_AUTOSTART = TOUR_ENABLED && params.get('autostart') === '1';

/** Everything the tour does to the page, wired to the same state the visitor's clicks change. */
export interface TourActions {
  /** Reshuffle the board, so the tour opens on a full split-flap cascade (with its sound). */
  reshuffle: () => void;
  /**
   * Click a row: highlight it and open its dossier, as a visitor's click does. With flip, the row
   * also turns over to its next entry first, so the click is seen and heard on camera.
   */
  clickRow: (board: Board, row: number, flip: boolean) => void;
  /** "Back to board": close the dossier and clear the highlight. */
  clearSelection: () => void;
  setSourcesOpen: (open: boolean) => void;
  /** Open or close the title's "About the installation" card. */
  setTitleOpen: (open: boolean) => void;
  /** Start audio from a user gesture (or straight away where autoplay is allowed). */
  startSound: () => void;
  /** Silence the board at the final cut. */
  stopSound: () => void;
}
