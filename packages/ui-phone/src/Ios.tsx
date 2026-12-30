/**
 * Controls modelled each on the iOS one it stands in for: a screen with a
 * large title that folds into the navigation bar as it scrolls, a back
 * chevron, a search bar with Cancel, a segmented control, an inset
 * grouped list, a switch, and a navigation stack that pushes from the
 * right and pops with a swipe from the left edge.
 *
 * igni mobile draws its own screens with them, and an extension's page
 * draws its phone layout with the same ones, so a page reads as part of
 * the app. Styled in `phone.css` under `:root[data-ui="phone"]`: nothing
 * here is drawn as iOS until the page says it is on a phone. The bar
 * behind a title is the system's blur (`backdrop-filter`, which WebKit on
 * iOS hands to the same backdrop layer iOS's own bars use), not a drawn
 * one.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { useInnerBack } from "./innerBack.js";

/** iOS's own curve for a push, a pop and a sheet. */
const IOS_MS = 340;
/** How far in from the left edge a back swipe may start. */
const EDGE_PX = 28;
/** How far the screen under a pushed one sits to the left. */
const UNDER_SHIFT = 0.3;

export function BackChevron() {
  return (
    <svg className="ios-chevron-back" width="12" height="21" viewBox="0 0 12 21" aria-hidden="true">
      <path d="M10.5 1.5 1.5 10.5l9 9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function RowChevron() {
  return (
    <svg className="ios-chevron-row" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true">
      <path d="m1.5 1.5 5 5.5-5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MagnifierGlyph() {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="5.7" fill="none" stroke="currentColor" strokeWidth="1.9" />
      <path d="m11.4 11.4 4.1 4.1" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

function ClearGlyph() {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="8.5" fill="currentColor" />
      <path d="m5.6 5.6 5.8 5.8m0-5.8-5.8 5.8" stroke="var(--ios-clear-x, #fff)" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/** A text button in a navigation bar: Cancel, Done, Mark All Read. */
export function NavButton({
  children,
  onClick,
  strong = false,
  disabled = false,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  strong?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={`ios-nav-btn${strong ? " ios-nav-btn--strong" : ""}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
    >
      {children}
    </button>
  );
}

const BACK = "Back";

/**
 * The back button's label as iOS picks it: the title of the screen below
 * while it fits beside the bar's title, "Back" when that does not, and
 * the chevron alone when neither does, so it never runs into the title.
 */
function useBackFit(back: string | undefined) {
  const button = useRef<HTMLButtonElement>(null);
  const [label, setLabel] = useState(back);
  useLayoutEffect(() => {
    const btn = button.current;
    const slot = btn?.parentElement;
    const measure = btn?.querySelector<HTMLElement>(".ios-nav-back-measure");
    if (!btn || !slot || !measure || !back) {
      setLabel(back);
      return;
    }
    const fit = () => {
      const [full, short] = Array.from(measure.children) as HTMLElement[];
      const cs = getComputedStyle(btn);
      const chevron = btn.querySelector("svg")?.getBoundingClientRect().width ?? 0;
      const chrome = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + (parseFloat(cs.columnGap) || 0) + chevron;
      const room = slot.clientWidth - chrome;
      setLabel(full.offsetWidth <= room ? back : short.offsetWidth <= room ? BACK : undefined);
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(slot);
    return () => seen.disconnect();
  }, [back]);
  return { button, label };
}

/**
 * One screen: a navigation bar over a scrolling body whose first line is
 * the large title. Scrolled past it, the title moves into the bar and the
 * bar takes the system blur, as a UINavigationController's does.
 */
export function IosScreen({
  title,
  back,
  onBack,
  leading,
  trailing,
  large = true,
  children,
  className = "",
  bodyRef,
}: {
  title: string;
  /** The back button's label: the screen below's title. */
  back?: string;
  onBack?: () => void;
  /** In place of a back button (Cancel on a sheet's first screen). */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** A large title, or only the bar's (a file's name). */
  large?: boolean;
  children: ReactNode;
  className?: string;
  bodyRef?: RefObject<HTMLDivElement | null>;
}) {
  const [scrolled, setScrolled] = useState(!large);
  const [edge, setEdge] = useState(false);
  const backFit = useBackFit(back);
  return (
    <section
      className={`ios-screen${className ? ` ${className}` : ""}`}
      data-title-in-bar={scrolled || undefined}
      data-under-bar={edge || undefined}
    >
      <header className="ios-nav">
        <div className="ios-nav-leading">
          {onBack ? (
            <button
              type="button"
              className="ios-nav-back"
              ref={backFit.button}
              onClick={onBack}
              aria-label={`Back to ${back ?? "previous"}`}
            >
              <BackChevron />
              {backFit.label && <span className="ios-nav-back-label">{backFit.label}</span>}
              <span className="ios-nav-back-measure" aria-hidden="true">
                <span>{back}</span>
                <span>{BACK}</span>
              </span>
            </button>
          ) : (
            leading
          )}
        </div>
        <div className="ios-nav-title" aria-hidden={large || undefined}>
          {title}
        </div>
        <div className="ios-nav-trailing">{trailing}</div>
      </header>
      <div
        className="ios-scroll"
        ref={bodyRef}
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          setEdge(top > 1);
          if (large) setScrolled(top > 34);
        }}
      >
        {large && <h1 className="ios-large-title">{title}</h1>}
        {children}
      </div>
    </section>
  );
}

/**
 * The search bar: a rounded field with the magnifier, a clear button
 * while it holds text, and Cancel sliding in beside it while it is in use.
 */
export function IosSearchField({
  value,
  onChange,
  placeholder = "Search",
  label,
  inputRef,
  onSubmit,
  onCancel,
  onKeyDown,
  cancelAlways = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  label?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** The keyboard's Search key. */
  onSubmit?: () => void;
  /** After Cancel has cleared the field and put the keyboard away. */
  onCancel?: () => void;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  /** Cancel shows even while idle: a search that is its own mode. */
  cancelAlways?: boolean;
}) {
  const own = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  const active = cancelAlways || focused || value !== "";
  const setRef = (el: HTMLInputElement | null) => {
    own.current = el;
    if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
  };
  // A press on Clear or Cancel keeps the field's focus, so the keyboard
  // does not drop and bounce back before the tap lands.
  const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();
  return (
    <div className={`ios-search${active ? " is-active" : ""}`} role="search">
      <label className="ios-search-field">
        <MagnifierGlyph />
        <input
          ref={setRef}
          type="search"
          enterKeyHint="search"
          placeholder={placeholder}
          aria-label={label ?? placeholder}
          value={value}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            if (e.defaultPrevented) return;
            if (e.key === "Enter") {
              e.preventDefault();
              onSubmit?.();
              if (!onSubmit) e.currentTarget.blur();
            }
          }}
        />
        {value && (
          <button
            type="button"
            className="ios-search-clear"
            aria-label="Clear text"
            onMouseDown={keepFocus}
            onClick={() => {
              onChange("");
              own.current?.focus();
            }}
          >
            <ClearGlyph />
          </button>
        )}
      </label>
      <button
        type="button"
        className="ios-search-cancel"
        tabIndex={active ? 0 : -1}
        aria-hidden={!active || undefined}
        onMouseDown={keepFocus}
        onClick={() => {
          onChange("");
          own.current?.blur();
          setFocused(false);
          onCancel?.();
        }}
      >
        Cancel
      </button>
    </div>
  );
}

/** The segmented control: two to five choices in one capsule. */
export function IosSegmented<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { key: K; label: string; count?: number }[];
  value: K;
  onChange: (key: K) => void;
  label: string;
}) {
  const at = Math.max(0, options.findIndex((o) => o.key === value));
  return (
    <div
      className="ios-segmented"
      role="tablist"
      aria-label={label}
      style={{ ["--seg-n" as string]: options.length, ["--seg-i" as string]: at }}
    >
      <span className="ios-segmented-thumb" aria-hidden="true" />
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={o.key === value}
          className={`ios-segment${o.key === value ? " is-selected" : ""}`}
          onClick={() => onChange(o.key)}
        >
          {o.label}
          {o.count !== undefined && <span className="ios-segment-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** An inset grouped section: a header, rounded rows, a footer. */
export function IosList({
  header,
  footer,
  icons = false,
  children,
}: {
  header?: ReactNode;
  footer?: ReactNode;
  /** The rows lead with an icon, so their separators start after it. */
  icons?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="ios-section">
      {header && <div className="ios-section-header">{header}</div>}
      <div className={`ios-list${icons ? " ios-list--icons" : ""}`}>{children}</div>
      {footer && <div className="ios-section-footer">{footer}</div>}
    </div>
  );
}

/**
 * A row's icon on igni's neutral tile, as igni mobile's lists draw files
 * and folders: the glyph in the muted text colour, on the page's own
 * colour, in a hairline square. Neutral on purpose: a list of documents
 * is not a row of coloured app icons.
 */
export function IosTile({ children }: { children: ReactNode }) {
  return (
    <span className="ios-tile" aria-hidden="true">
      {children}
    </span>
  );
}

export function IosRow({
  icon,
  title,
  subtitle,
  detail,
  chevron = false,
  selected = false,
  trailing,
  onClick,
  label,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  detail?: ReactNode;
  chevron?: boolean;
  selected?: boolean;
  trailing?: ReactNode;
  onClick?: () => void;
  label?: string;
}) {
  const body = (
    <>
      {icon && <span className="ios-row-icon">{icon}</span>}
      <span className="ios-row-text">
        <span className="ios-row-title">{title}</span>
        {subtitle && <span className="ios-row-subtitle">{subtitle}</span>}
      </span>
      {detail && <span className="ios-row-detail">{detail}</span>}
      {trailing}
      {chevron && <RowChevron />}
    </>
  );
  if (!onClick) return <div className={`ios-row${selected ? " is-selected" : ""}`}>{body}</div>;
  return (
    <button type="button" className={`ios-row${selected ? " is-selected" : ""}`} onClick={onClick} aria-label={label}>
      {body}
    </button>
  );
}

export function IosSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="ios-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="ios-switch-knob" />
    </button>
  );
}

export interface StackPage {
  key: string;
  /** The page, given the animated back to bind to its back button. */
  render: (back: () => void) => ReactNode;
}

/**
 * A navigation stack. A new page slides in from the right over the one
 * below, which drifts left; back slides it out again, from the back
 * button, Android's back button, or a swipe from the left edge that
 * follows the finger and finishes or springs back on release; with
 * `anywhere`, a swipe right from anywhere on the page, as igni's pages go
 * back (unless it starts on something scrolled sideways, which it scrolls).
 * `onPop` is called once the page is off the screen.
 */
export function IosStack({
  pages,
  onPop,
  anywhere = false,
}: {
  pages: StackPage[];
  onPop: () => void;
  anywhere?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const live = useRef({ pages, onPop, leaving });
  useEffect(() => {
    live.current = { pages, onPop, leaving };
  });
  // The first page is there from the start; only later ones slide in.
  const firstKeys = useRef(new Set(pages.slice(0, 1).map((p) => p.key)));

  const back = () => {
    const { pages: now, leaving: going } = live.current;
    if (now.length < 2 || going) return;
    setLeaving(now[now.length - 1].key);
    window.setTimeout(() => {
      flushSync(() => {
        setLeaving(null);
        live.current.onPop();
      });
    }, IOS_MS);
  };

  useInnerBack(() => {
    if (live.current.pages.length < 2) return false;
    back();
    return true;
  });

  // The back swipe from the left edge.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let drag: { x0: number; y0: number; t0: number; sideways: boolean | null; top: HTMLElement; under: HTMLElement } | null = null;
    let lastX = 0;
    let lastT = 0;
    let vx = 0;
    const width = () => el.clientWidth || window.innerWidth;
    const place = (top: HTMLElement, under: HTMLElement, x: number, transition: string) => {
      const p = Math.min(1, Math.max(0, x / width()));
      top.style.transition = transition;
      under.style.transition = transition;
      top.style.transform = `translateX(${x}px)`;
      under.style.transform = `translateX(${-UNDER_SHIFT * 100 * (1 - p)}%)`;
      under.style.visibility = "visible";
    };
    const clear = (...els: HTMLElement[]) => {
      for (const e of els) {
        e.style.transition = "";
        e.style.transform = "";
        e.style.visibility = "";
      }
    };
    const onStart = (e: TouchEvent) => {
      const { pages: now, leaving: going } = live.current;
      if (now.length < 2 || going || e.touches.length !== 1) return;
      const t = e.touches[0];
      const left = el.getBoundingClientRect().left;
      if (anywhere ? scrolledSideways(e.target, el) : t.clientX - left > EDGE_PX) return;
      const kids = el.querySelectorAll<HTMLElement>(":scope > .ios-page");
      const top = kids[kids.length - 1];
      const under = kids[kids.length - 2];
      if (!top || !under) return;
      drag = { x0: t.clientX, y0: t.clientY, t0: e.timeStamp, sideways: null, top, under };
      lastX = t.clientX;
      lastT = e.timeStamp;
      vx = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!drag) return;
      const t = e.touches[0];
      const dx = t.clientX - drag.x0;
      const dy = t.clientY - drag.y0;
      if (drag.sideways === null) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        drag.sideways = dx > 0 && Math.abs(dx) > Math.abs(dy);
        if (!drag.sideways) {
          drag = null;
          return;
        }
      }
      e.preventDefault();
      const dt = e.timeStamp - lastT;
      if (dt > 0) vx = (t.clientX - lastX) / dt;
      lastX = t.clientX;
      lastT = e.timeStamp;
      place(drag.top, drag.under, Math.max(0, dx), "none");
    };
    const onEnd = () => {
      if (!drag || !drag.sideways) {
        drag = null;
        return;
      }
      const { top, under } = drag;
      const dx = Math.max(0, lastX - drag.x0);
      drag = null;
      const finish = dx > width() * 0.35 || vx > 0.45;
      const ease = `transform ${IOS_MS * 0.7}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      if (finish) {
        place(top, under, width(), ease);
        window.setTimeout(() => {
          flushSync(() => live.current.onPop());
          clear(top, under);
        }, IOS_MS * 0.7);
      } else {
        place(top, under, 0, ease);
        window.setTimeout(() => clear(top, under), IOS_MS * 0.7);
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    // (`anywhere` is fixed for a stack's life.)
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const topIndex = pages.length - 1;
  return (
    <div className="ios-stack" ref={root}>
      {pages.map((page, i) => {
        const isTop = i === topIndex;
        const going = isTop && leaving === page.key;
        const revealing = i === topIndex - 1 && leaving !== null;
        const cls = isTop ? (going ? "is-leaving" : "is-top") : revealing ? "is-revealing" : "is-under";
        return (
          <StackLayer key={page.key} className={cls} pushed={!firstKeys.current.has(page.key)}>
            {page.render(back)}
          </StackLayer>
        );
      })}
    </div>
  );
}

/** Whether the touch at `target` is on something that can scroll back
 *  left (a wide table, code): a swipe right there scrolls it instead. */
function scrolledSideways(target: EventTarget | null, root: HTMLElement): boolean {
  for (let n = target instanceof Element ? target : null; n && n !== root; n = n.parentElement) {
    if (n.scrollLeft > 0 && n.scrollWidth > n.clientWidth) return true;
  }
  return false;
}

function StackLayer({ className, pushed, children }: { className: string; pushed: boolean; children: ReactNode }) {
  // Slides in once, as it is pushed; never again when it is uncovered.
  const [entering, setEntering] = useState(pushed);
  return (
    <div
      className={`ios-page ${className}${entering ? " is-entering" : ""}`}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setEntering(false);
      }}
    >
      {children}
    </div>
  );
}
