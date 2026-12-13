import { useEffect, type Dispatch, type SetStateAction } from "react";

/** Seconds an event takes to travel through the visible stretch. */
const TRAVEL_S = 10;

/** Moves the start of the visible time along while playing. Starts over at the end. */
export function usePlayback(playing: boolean, spanMs: number, latestStart: number, setStartMs: Dispatch<SetStateAction<number>>) {
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    let request = requestAnimationFrame(function advance(now) {
      const movedMs = ((now - previous) / 1000 / TRAVEL_S) * spanMs;
      previous = now;
      setStartMs((current) => (current + movedMs > latestStart ? 0 : current + movedMs));
      request = requestAnimationFrame(advance);
    });
    return () => cancelAnimationFrame(request);
  }, [playing, spanMs, latestStart, setStartMs]);
}
