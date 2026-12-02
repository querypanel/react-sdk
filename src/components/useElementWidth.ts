import { useLayoutEffect, useState, type RefObject } from "react";

const self = (el: HTMLElement) => el;

/**
 * Content width of the referenced element, tracked with a ResizeObserver; null until measured.
 * `select` measures a related element instead, e.g. the card around it (keep it stable).
 */
export function useElementWidth(
  ref: RefObject<HTMLElement | null>,
  select: (el: HTMLElement) => HTMLElement | null = self,
): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current ? select(ref.current) : null;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, select]);
  return width;
}
