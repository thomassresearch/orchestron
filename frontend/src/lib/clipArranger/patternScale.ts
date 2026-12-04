import type { SequencerPadState } from "../../types";
import type { ClipArrangement } from "./model";
import { reachableDefinitionIds } from "./relationships";

type PatternScale = Pick<SequencerPadState, "scaleRoot" | "scaleType" | "mode">;

function leadingScale(scales: PatternScale[]): PatternScale | undefined {
  const counts = new Map<string, { scale: PatternScale; count: number }>();
  for (const { scaleRoot, scaleType, mode } of scales) {
    const key = [scaleRoot, scaleType, mode].join(":");
    const entry = counts.get(key);
    if (entry) entry.count++;
    else counts.set(key, { scale: { scaleRoot, scaleType, mode }, count: 1 });
  }
  const [first, second] = [...counts.values()].sort((a, b) => b.count - a.count);
  return first && first.count !== second?.count ? first.scale : undefined;
}

export function songPatternScale(song?: ClipArrangement): PatternScale {
  const votes: PatternScale[] = [];
  for (const lane of song?.lanes ?? []) {
    if (lane.source !== "sequencer") continue;
    const used = reachableDefinitionIds(lane);
    const scales: PatternScale[] = [];
    for (const d of lane.definitions) {
      if (d.kind === "pattern" && d.source === "sequencer" && used.has(d.id)) scales.push(d.payload);
    }
    const vote = leadingScale(scales);
    if (vote) votes.push(vote);
  }
  return leadingScale(votes) ?? { scaleRoot: "C", scaleType: "major", mode: "ionian" };
}
