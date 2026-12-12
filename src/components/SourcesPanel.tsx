import { useEffect, useMemo, useRef } from 'react';
import { GOVERNANCE_POOL, type GovernanceItem } from '../data/governancePool';

interface SourcesPanelProps {
  /** Ids of entries currently on the board, marked in the list. */
  onBoard: Set<string>;
  /** Open an on-board entry's dossier. */
  onOpenEntry: (id: string) => void;
  onClose: () => void;
}

interface SourceGroup {
  site: string;
  links: { url: string; label: string; entries: GovernanceItem[] }[];
  count: number;
}

/** The organisation's website: subdomains (sdgs.un.org, ida.worldbank.org) group under their parent. */
function siteOf(url: string): string {
  try {
    const parts = new URL(url).hostname.replace(/^www\./, '').split('.');
    // Keep three labels for country second-level domains such as isa.org.jm or nationalarchives.gov.uk.
    const countrySecondLevel = parts.length > 2 && parts[parts.length - 1].length === 2 && /^(org|gov|ac|co|com)$/.test(parts[parts.length - 2]);
    return parts.slice(countrySecondLevel ? -3 : -2).join('.');
  } catch {
    return url;
  }
}

/** Every official source cited by the board's database, grouped by website. */
function groupSources(pool: GovernanceItem[]): SourceGroup[] {
  const sites = new Map<string, Map<string, { url: string; label: string; entries: GovernanceItem[] }>>();
  for (const item of pool) {
    const site = siteOf(item.sourceUrl);
    const links = sites.get(site) ?? new Map();
    const link = links.get(item.sourceUrl) ?? { url: item.sourceUrl, label: item.sourceLabel, entries: [] };
    link.entries.push(item);
    links.set(item.sourceUrl, link);
    sites.set(site, links);
  }
  return [...sites.entries()]
    .map(([site, links]) => {
      const list = [...links.values()].sort((a, b) => a.label.localeCompare(b.label));
      return { site, links: list, count: list.reduce((sum, link) => sum + link.entries.length, 0) };
    })
    .sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
}

export default function SourcesPanel({ onBoard, onOpenEntry, onClose }: SourcesPanelProps) {
  const groups = useMemo(() => groupSources(GOVERNANCE_POOL), []);
  const linkCount = groups.reduce((sum, group) => sum + group.links.length, 0);
  const closeButton = useRef<HTMLButtonElement>(null);
  // The board re-renders on every flip; keep the latest callback without re-running the effect,
  // so focus is set once when the panel opens rather than stolen every few seconds.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="sources-title"
      className="absolute inset-x-4 bottom-20 top-20 z-30 flex flex-col border border-white/60 bg-[#f6f4ee]/95 text-[#2c332e] shadow-[0_24px_70px_rgba(30,40,40,0.25)] backdrop-blur-xl sm:inset-x-auto sm:left-10 sm:top-24 sm:bottom-24 sm:w-[440px] short:bottom-3 short:top-14"
    >
      <header className="flex items-start justify-between gap-4 border-b border-[#656b61]/20 px-6 pb-4 pt-5">
        <div>
          <h2 id="sources-title" className="font-serif text-xl tracking-wide">
            Sources
          </h2>
          <p className="mt-1 text-[10px] uppercase tracking-[0.18em] text-[#6f6a5d]">
            {linkCount} official pages on {groups.length} websites, cited by {GOVERNANCE_POOL.length} entries
          </p>
        </div>
        <button
          ref={closeButton}
          type="button"
          data-tour="sources-close"
          onClick={onClose}
          className="border border-[#596058]/30 px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#3b433d] transition hover:border-[#596058]/70 hover:bg-white/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#596058]"
        >
          Close
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <p className="mb-4 text-[12px] leading-relaxed text-[#4f554d]">
          The board is satire; every entry parodies a real initiative and links to its official page. Entries marked
          <span className="mx-1 inline-block h-1.5 w-1.5 rounded-full bg-[#9b2638] align-middle" aria-hidden="true" />
          are on the board now.
        </p>
        <ul className="space-y-5">
          {groups.map((group) => (
            <li key={group.site}>
              <h3 className="mb-2 flex items-baseline justify-between border-b border-[#656b61]/15 pb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#6f6a5d]">
                <a
                  href={`https://${group.site}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#7e2936] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#9b2638]"
                >
                  {group.site} ↗
                </a>
                <span className="font-normal tracking-[0.1em]">{group.count}</span>
              </h3>
              <ul className="space-y-3">
                {group.links.map((link) => (
                  <li key={link.url}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[13px] font-medium text-[#7e2936] underline decoration-[#9b2638]/30 underline-offset-4 hover:decoration-[#9b2638] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9b2638]"
                    >
                      {link.label} ↗
                    </a>
                    <ul className="mt-1 space-y-0.5">
                      {link.entries.map((entry) => {
                        const live = onBoard.has(entry.id);
                        return (
                          <li key={entry.id} className="flex items-center gap-2 text-[11px] text-[#4f554d]">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'bg-[#9b2638]' : 'bg-transparent'}`}
                              aria-hidden="true"
                            />
                            {live ? (
                              <button
                                type="button"
                                onClick={() => onOpenEntry(entry.id)}
                                className="text-left hover:text-[#2c332e] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#596058]"
                              >
                                {entry.title}
                                <span className="sr-only"> (on the board now; open its dossier)</span>
                              </button>
                            ) : (
                              <span>{entry.title}</span>
                            )}
                            <span className="ml-auto shrink-0 text-[9px] uppercase tracking-[0.14em] text-[#8a867a]">
                              {entry.board === 'departures' ? 'Dep' : 'Arr'}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <section aria-labelledby="credits-title" className="mt-8 border-t border-[#656b61]/20 pt-4">
          <h3 id="credits-title" className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#6f6a5d]">
            Credits
          </h3>
          <p className="text-[11px] leading-relaxed text-[#4f554d]">
            Airliner model:{' '}
            <a
              href="https://sketchfab.com/3d-models/airplane-c93fcd7042e3451bb82e03f6cda0ea81"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7e2936] underline decoration-[#9b2638]/30 underline-offset-2 hover:decoration-[#9b2638]"
            >
              “Airplane”
            </a>{' '}
            by{' '}
            <a
              href="https://sketchfab.com/gompirulo"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7e2936] underline decoration-[#9b2638]/30 underline-offset-2 hover:decoration-[#9b2638]"
            >
              gompirulo
            </a>
            , licensed under{' '}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7e2936] underline decoration-[#9b2638]/30 underline-offset-2 hover:decoration-[#9b2638]"
            >
              CC BY 4.0
            </a>
            . Modified: airline marks removed, textures compressed, recoloured.
          </p>
        </section>
      </div>
    </aside>
  );
}
