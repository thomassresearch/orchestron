import type { SequencerTimingConfig } from "../types";

export const SCORE_TICKS_PER_QUARTER = 20160;
export const SCORE_MAX_BEATS = 8192;
export const SCORE_MAX_PAD_NOTES = 10000;
export const SCORE_MAX_TOTAL_NOTES = 50000;
export const scoreBeatTicks = (timing: SequencerTimingConfig) => SCORE_TICKS_PER_QUARTER * 4 / timing.meterDenominator;
