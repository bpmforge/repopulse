import { useEffect, useRef, type ReactNode } from 'react';

// A small menu or panel behind one button (W28-04, rules LW-6 and WG-1).
//
// A native <details>, so it opens with no script and Enter/Space work on the
// summary, plus the two things <details> does not do on its own: it closes on
// a click outside and on Escape (focus goes back to the summary). Used where a
// screen had a row of rarely pressed buttons or filters: they move here and
// the screen keeps one or two things up front.

export interface PopoverProps {
  /** The button text. */
  label: ReactNode;
  children: ReactNode;
  testId?: string;
  /**
   * Which edge of the button the panel lines up with. `start-then-end`: the
   * left edge on a phone, where the button starts a row, and the right edge
   * from lg up, where it ends one.
   */
  align?: 'left' | 'right' | 'start-then-end';
  /** Width and layout of the panel; defaults to a 20rem column. */
  panelClassName?: string;
  summaryClassName?: string;
  /** Starts open (for example when one of its filters is on). */
  defaultOpen?: boolean;
}

const SUMMARY =
  'inline-flex h-10 cursor-pointer list-none items-center gap-1 rounded-md border border-border px-3 text-sm hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden';

export function Popover({
  label,
  children,
  testId,
  align = 'right',
  panelClassName = 'flex w-80 flex-col gap-2',
  summaryClassName = SUMMARY,
  defaultOpen = false,
}: PopoverProps) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const d = ref.current;
      if (d?.open && e.target instanceof Node && !d.contains(e.target)) d.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      const d = ref.current;
      if (!d?.open || e.key !== 'Escape') return;
      d.open = false;
      d.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <details ref={ref} className="relative" data-testid={testId} open={defaultOpen || undefined}>
      <summary className={summaryClassName} data-testid={testId ? `${testId}-button` : undefined}>
        {label}
        <span aria-hidden="true" className="text-fg-muted">
          ▾
        </span>
      </summary>
      <div
        className={`panel absolute z-20 mt-2 max-w-[calc(100vw-2rem)] p-4 ${
          align === 'right'
            ? 'right-0'
            : align === 'left'
              ? 'left-0'
              : 'left-0 lg:right-0 lg:left-auto'
        } ${panelClassName}`}
      >
        {children}
      </div>
    </details>
  );
}
