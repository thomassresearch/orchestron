// Fixed JSON adapter to the same bounded solver and pattern writer used in Perform.
import { readFileSync } from "node:fs";
import { generateMarkov } from "./markov.mts";
import { writeMarkovPattern } from "./markovWrite.mts";
import { SCORE_MAX_PAD_NOTES, scoreBeatTicks } from "./scoreTiming.mts";

try {
  const { pattern, timing, durations, pitches, hits, recipe, id } = JSON.parse(readFileSync(0, "utf8"));
  const steps = pattern.payload.lengthBeats * timing.stepsPerBeat;
  const scale = pattern.source === "score" ? scoreBeatTicks(timing) / timing.stepsPerBeat : 1;
  const generated = generateMarkov(steps * scale, durations, {
    ...recipe,
    pitchLength: (recipe.pitchLength ?? steps) * scale,
    rhythmLength: (recipe.rhythmLength ?? steps) * scale,
    maxNotes: pattern.source === "score" ? SCORE_MAX_PAD_NOTES : undefined
  });
  const events = generated.map(e => ({ ...e, start: e.start / scale, length: e.length / scale }));
  let count = 0;
  const take = writeMarkovPattern(pattern, timing, events, pitches, hits, () => id + "-" + count++);
  process.stdout.write(JSON.stringify({ payload: take.payload, events: events.length }));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
}
