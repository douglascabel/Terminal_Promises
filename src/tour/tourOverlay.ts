/*
 * The tour's few on-screen elements, kept as plain DOM so they sit above both the canvas and the
 * page chrome: the start prompt, a soft "click" ripple where the tour clicks, and the final black cut.
 */

const LAYER_Z = '2147483000';

function element(style: Partial<CSSStyleDeclaration>, text = ''): HTMLDivElement {
  const node = document.createElement('div');
  Object.assign(node.style, style);
  node.textContent = text;
  return node;
}

/** "Click anywhere to start the tour". The click is a user gesture, so it can also unlock audio. */
export function showStartPrompt(onStart: () => void): () => void {
  const layer = element({
    position: 'fixed',
    inset: '0',
    zIndex: LAYER_Z,
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingBottom: '9vh',
    cursor: 'pointer',
  });
  const label = element(
    {
      padding: '10px 18px',
      background: 'rgba(20, 24, 24, 0.55)',
      color: '#f3f1ea',
      font: '600 10px/1.2 Jost, system-ui, sans-serif',
      letterSpacing: '0.24em',
      textTransform: 'uppercase',
      backdropFilter: 'blur(6px)',
    },
    'Click anywhere to start the tour',
  );
  layer.appendChild(label);
  const start = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    layer.remove();
    onStart();
  };
  layer.addEventListener('click', start, { once: true });
  document.body.appendChild(layer);
  return () => layer.remove();
}

/** A brief ring at (x, y) in viewport pixels, so viewers of the video see where the tour clicked. */
export function showClickRipple(x: number, y: number): void {
  const ring = element({
    position: 'fixed',
    left: `${x - 22}px`,
    top: `${y - 22}px`,
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    border: '2px solid rgba(255, 255, 255, 0.95)',
    background: 'rgba(255, 255, 255, 0.18)',
    boxShadow: '0 0 18px rgba(0, 0, 0, 0.25)',
    pointerEvents: 'none',
    zIndex: LAYER_Z,
  });
  document.body.appendChild(ring);
  const animation = ring.animate(
    [
      { transform: 'scale(0.4)', opacity: 0 },
      { transform: 'scale(0.75)', opacity: 1, offset: 0.25 },
      { transform: 'scale(1.35)', opacity: 0 },
    ],
    { duration: 650, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
  );
  animation.onfinish = () => ring.remove();
}

/** Centre of a page element marked data-tour="name", in viewport pixels. */
export function centreOf(name: string): { x: number; y: number } | null {
  const node = document.querySelector(`[data-tour="${name}"]`);
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** Full-screen black, in a single frame (no fade), for a crisp edit point. */
export function showCut(): () => void {
  const layer = element({ position: 'fixed', inset: '0', background: '#000', zIndex: LAYER_Z, cursor: 'none' });
  document.body.appendChild(layer);
  return () => layer.remove();
}
