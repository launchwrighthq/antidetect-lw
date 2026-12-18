// The inner width of a box, kept current by a ResizeObserver. jsdom has no ResizeObserver and no
// layout, so there the width stays null.

import { useLayoutEffect, useState, type RefObject } from "react";

export function useElementWidth(box: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box]);
  return width;
}
