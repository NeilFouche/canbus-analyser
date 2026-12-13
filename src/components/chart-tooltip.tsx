import type { ReactNode } from "react";

/** Where on the screen the tooltip belongs, in pixels. */
export type Point = { x: number; y: number };

/** Follows a chart mark. Stays inside the window by moving to the other side. */
export function ChartTooltip({ at, children }: { at: Point; children: ReactNode }) {
  return (
    <div
      className="chart-tooltip"
      role="status"
      style={{
        left: Math.min(at.x + 12, window.innerWidth - 270),
        ...(at.y > window.innerHeight - 170 ? { bottom: window.innerHeight - at.y + 12 } : { top: at.y + 12 }),
      }}
    >
      {children}
    </div>
  );
}

/** The bottom right corner of a mark, for a tooltip opened with the keyboard. */
export function cornerOf(element: Element): Point {
  const { right, bottom } = element.getBoundingClientRect();
  return { x: right, y: bottom };
}
