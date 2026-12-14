"use client";

import { ChevronDown } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { Icon } from "./icon";
import { cn } from "@/lib/utils";

const EVENT = "hub-section-change";
const keyOf = (storageKey: string) => `hub-section-${storageKey}`;

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

/** Used when the browser blocks storage, so collapsing still works for this visit. */
const memory = new Map<string, boolean>();

function readOpen(storageKey: string): boolean {
  if (memory.has(storageKey)) return memory.get(storageKey)!;
  try {
    return localStorage.getItem(keyOf(storageKey)) !== "closed";
  } catch {
    return true;
  }
}

/**
 * Whether something collapsible is open, remembered on this device per
 * `storageKey` (starts open), and a function that flips it.
 */
export function useRememberedOpen(storageKey: string): [boolean, () => void] {
  const open = useSyncExternalStore(
    subscribe,
    () => readOpen(storageKey),
    () => true,
  );
  const toggle = () => {
    memory.set(storageKey, !open);
    try {
      localStorage.setItem(keyOf(storageKey), open ? "closed" : "open");
    } catch {
      // Storage blocked: it just won't be remembered.
    }
    window.dispatchEvent(new Event(EVENT));
  };
  return [open, toggle];
}

/**
 * A titled section that can be collapsed. Whether it's open is remembered
 * on this device (per `storageKey`); it starts open.
 */
export function CollapsibleSection({
  title,
  summary,
  storageKey,
  children,
}: {
  title: string;
  /** Short text next to the title, e.g. "5 of 8 done". */
  summary?: React.ReactNode;
  storageKey: string;
  children: React.ReactNode;
}) {
  const contentId = useId();
  const [open, toggle] = useRememberedOpen(storageKey);
  return (
    <section className="flex flex-col gap-3">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={toggle}
          className="flex min-h-11 w-full items-center gap-3 border-b border-border pb-1 text-left"
        >
          <span className="font-serif text-xl tracking-tight">{title}</span>
          {summary ? (
            <span className="text-sm text-foreground-secondary">{summary}</span>
          ) : null}
          <Icon
            icon={ChevronDown}
            className={cn(
              "ml-auto text-foreground-secondary transition-transform",
              open && "rotate-180",
            )}
          />
        </button>
      </h2>
      <div id={contentId} hidden={!open}>
        {children}
      </div>
    </section>
  );
}
