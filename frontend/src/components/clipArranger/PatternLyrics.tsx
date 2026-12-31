import { memo, useMemo } from "react";
import { audibleNotes } from "../../lib/singerLyrics";
import { tickAt } from "../../lib/singerTiming";
import type { ScorePadState } from "../../types";

export const LYRIC_HEIGHT = 14;
// Pixel bounds in the original pattern, even for a trimmed or repeated clip.
export type LyricWindow = { width: number; start: number; end: number };

const font = "500 11px system-ui, sans-serif";
const measure = typeof CanvasRenderingContext2D !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
if (measure) measure.font = font;
const textWidth = (text: string) => measure?.measureText(text).width ?? text.length * 6;
const gap = 4;
const dots = textWidth("...") + gap;

export const PatternLyrics = memo(function PatternLyrics({ pad, duration, width, start, end }: LyricWindow & {
  pad: ScorePadState; duration: number;
}) {
  const words = useMemo(() => {
    const notes = new Map(audibleNotes(pad.notes, duration).map(note => [note.id, note]));
    return (pad.vocals?.words ?? []).flatMap(word => {
      const first = word.syllables[0];
      const note = notes.get(first.noteIds[0]);
      if (!note || first.needsAttack) return [];
      const tick = tickAt({ note, position: first.startPosition ?? 0 });
      return [{ id: word.id, text: word.text, at: tick / duration, size: textWidth(word.text) + gap }];
    }).sort((a, b) => a.at - b.at);
  }, [pad, duration]);

  const labels = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const left = word.at * width;
    // Equivalent tick boundaries can round differently after zoom and clip offsets.
    if (left < start - 0.001) continue;
    if (left >= end - 0.001) break;
    const space = Math.min(end, (words[i + 1]?.at ?? 1) * width) - left;
    const fits = word.size <= space;
    // At low zoom let one ellipsis stand for attacks too close to label separately.
    let title = word.text;
    if (!fits) {
      while (i + 1 < words.length && words[i + 1].at * width < Math.min(end, left + dots)) {
        title += " " + words[++i].text;
      }
    }
    // Keep the dots hoverable where a resize handle covers the first few pixels.
    labels.push(
      <span key={word.id} title={title} className="absolute origin-left whitespace-nowrap pl-px"
        style={{ left, ...(!fits && { zIndex: 21, transform: `scaleX(${Math.min(1, (end - left) / dots)})` }) }}>
        {fits ? word.text : <><span aria-hidden>...</span><span className="sr-only">{title}</span></>}
      </span>
    );
  }
  return <div className="relative select-none overflow-hidden text-left text-amber-100"
    style={{ font, height: LYRIC_HEIGHT, lineHeight: `${LYRIC_HEIGHT}px` }}>{labels}</div>;
});
