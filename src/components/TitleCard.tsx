import { useEffect, useId, useRef, useState } from 'react';

/** The artist's links, shown at the foot of the statement. */
const ARTIST_LINKS = [
  {
    label: 'Douglas Cabel on Instagram',
    href: 'https://www.instagram.com/douglascabel/',
    icon: (
      <g fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4.2" />
        <circle cx="17.4" cy="6.6" r="0.9" fill="currentColor" stroke="none" />
      </g>
    ),
  },
  {
    label: 'Douglas Cabel on LinkedIn',
    href: 'https://www.linkedin.com/in/douglascabel/',
    icon: (
      <path
        fill="currentColor"
        d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4V21H3V9.75Zm6.5 0h3.8v1.6h.06c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.77 2.65 4.77 6.1V21h-4v-4.95c0-1.18-.02-2.7-1.65-2.7-1.65 0-1.9 1.29-1.9 2.62V21h-4V9.75Z"
      />
    ),
  },
  {
    label: 'Email Douglas Cabel',
    href: 'mailto:douglascabel@me.com',
    icon: (
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3.5 6 8.5 7 8.5-7" />
      </g>
    ),
  },
];

/*
 * The title, with the work's statement in a card that eases in beneath it. It opens on hover and
 * on keyboard focus, and on tap for touch screens (which have no hover); Escape, a tap elsewhere
 * or moving away closes it.
 */
interface TitleCardProps {
  /** Hold the card open from outside (the ?tour=1 camera tour); visitors never set it. */
  forceOpen?: boolean;
}

export default function TitleCard({ forceOpen = false }: TitleCardProps) {
  const [openState, setOpen] = useState(false);
  const open = openState || forceOpen;
  const cardId = useId();
  const root = useRef<HTMLDivElement>(null);
  const closeTimer = useRef(0);
  // Touch screens emulate hover and focus before a tap's click; remember how the tap started so
  // the click toggles from the state the card was in before the finger came down.
  const pointer = useRef<{ type: string; wasOpen: boolean }>({ type: '', wasOpen: false });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  // A short delay before closing lets the pointer travel from the title into the card.
  const show = () => {
    window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 160);
  };

  return (
    <div
      ref={root}
      className="pointer-events-auto relative"
      onPointerEnter={(event) => event.pointerType === 'mouse' && show()}
      onPointerLeave={(event) => event.pointerType === 'mouse' && hide()}
    >
      <button
        type="button"
        data-tour="title"
        aria-expanded={open}
        aria-controls={cardId}
        onPointerDown={(event) => {
          pointer.current = { type: event.pointerType, wasOpen: open };
        }}
        onFocus={() => pointer.current.type === '' && show()}
        onBlur={hide}
        onClick={(event) => {
          const { type, wasOpen } = pointer.current;
          pointer.current = { type: '', wasOpen: false };
          window.clearTimeout(closeTimer.current);
          if (event.detail === 0) setOpen((value) => !value); // keyboard: Enter / Space
          else if (type === 'mouse') setOpen(true); // hover already opened it; a click keeps it open
          else setOpen(!wasOpen); // touch or pen: toggle
        }}
        className="group text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/80"
      >
        <span className="block text-[11px] font-semibold uppercase tracking-[0.3em] text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.55)]">
          Terminal Promises
          <span
            aria-hidden="true"
            className={`ml-2 inline-block text-[#ff8a97] transition-transform duration-300 ${open ? 'translate-y-0.5 rotate-90' : 'group-hover:translate-x-0.5'}`}
          >
            ›
          </span>
        </span>
        <span className="mt-1 hidden text-[10px] uppercase tracking-[0.22em] text-white/80 [text-shadow:0_1px_6px_rgba(0,0,0,0.55)] sm:block">
          A departure board for the future
        </span>
        {/* Underline that draws itself while the card is open. */}
        <span
          aria-hidden="true"
          className={`mt-2 block h-px origin-left bg-[#ff8a97] transition-transform duration-500 ease-out ${open ? 'scale-x-100' : 'scale-x-0'}`}
        />
      </button>

      <div
        id={cardId}
        role="region"
        aria-label="About Terminal Promises"
        className={`absolute left-0 top-full z-30 mt-3 w-[min(420px,calc(100vw-2rem))] max-h-[calc(100vh-6rem)] origin-top-left overflow-y-auto short:mt-2 short:max-h-[calc(100vh-4.5rem)] short:p-4 border border-white/60 bg-[#f6f4ee]/[0.97] p-5 text-[#2c332e] shadow-[0_24px_70px_rgba(30,40,40,0.22)] backdrop-blur-xl transition duration-300 ease-out sm:p-6 ${
          open ? 'visible translate-y-0 scale-100 opacity-100' : 'invisible -translate-y-2 scale-[0.98] opacity-0'
        }`}
      >
        <p className="mb-3 border-b border-[#656b61]/20 pb-3 text-[9px] font-semibold uppercase tracking-[0.24em] text-[#9b2638]">
          About the installation
        </p>
        <p className="font-serif text-[15px] leading-relaxed">
          In this interactive installation, the terminal’s iconic split-flap departure board returns not to announce
          flights to Paris or Rome, but to broadcast the real-time status of our collective global commitments.
          Relentlessly, our public promises are quietly delayed, urgent targets are rerouted, and grand ambitions are
          cancelled.
        </p>
        <p className="mt-3 font-serif text-[15px] leading-relaxed">
          Terminal Promises turns the screen into an endless layover. This work invites visitors to see our near future
          getting pushed to a later date.
        </p>
        <div className="mt-4 flex items-center justify-between gap-4 border-t border-[#656b61]/20 pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#2c332e]">Douglas Cabel</p>
          <ul className="flex items-center gap-1">
            {ARTIST_LINKS.map(({ label, href, icon }) => (
              <li key={label}>
                <a
                  href={href}
                  {...(href.startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                  aria-label={label}
                  title={label}
                  className="flex h-9 w-9 items-center justify-center text-[#4f554d] transition hover:text-[#9b2638] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9b2638]"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[18px] w-[18px]">
                    {icon}
                  </svg>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
