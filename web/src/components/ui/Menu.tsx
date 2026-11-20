import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./Icon";

export interface MenuOption<T extends string> {
  value: T;
  label: string;
  /** A small square of colour before the word (lists). The word is always there too. */
  swatch?: string;
}

/**
 * A button that opens a short list of choices ("All lists", "Sort: my order").
 * Arrow keys move, Enter or Space picks, Escape closes and returns to the button.
 */
export function MenuButton<T extends string>({
  label,
  menuLabel,
  value,
  options,
  onChange,
  className,
}: {
  label: ReactNode;
  menuLabel: string;
  value: T;
  options: MenuOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const items = listRef.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]");
    const current = Array.from(items ?? []).find((el) => el.getAttribute("aria-checked") === "true");
    (current ?? items?.[0])?.focus();
    const away = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function close(focusButton = true) {
    setOpen(false);
    if (focusButton) buttonRef.current?.focus();
  }

  function onKey(e: KeyboardEvent<HTMLUListElement>) {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div className="menu" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={["pill-btn", className].filter(Boolean).join(" ")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label}
      </button>
      {open && (
        <ul id={id} ref={listRef} className="menu__list" role="menu" aria-label={menuLabel} onKeyDown={onKey}>
          {options.map((o) => (
            <li key={o.value} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={o.value === value}
                tabIndex={-1}
                className="menu__item"
                onClick={() => {
                  onChange(o.value);
                  close();
                }}
              >
                {o.swatch && <span className={`swatch swatch--${o.swatch}`} aria-hidden="true" />}
                <span className="menu__text">{o.label}</span>
                {o.value === value && <Icon name="check" size={18} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
