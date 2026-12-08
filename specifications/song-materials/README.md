# Song Materials

[Implementation record and verification](implementation-record.md) · 6 December 2026

Collect an editable bass groove, drum fill or gated pad from one performance and drop it into another. A material owns a snapshot of the music and the sound dependencies the musician chose to keep. The receiving song owns its tempo, mix and subsequent edits.

| Read | For |
| --- | --- |
| [Feature specification](specification.md) | Collection, placement, rack matching, effect dependencies and reversible edits |
| [Implementation plan](implementation-plan.md) | Data contracts, source locations, work sequence, risks and verification |
| [Acceptance scenarios](acceptance.md) | Worked musical examples and release tests |

## First release

The clip arranger provides a persistent library with named multitrack selections, sections, three sound choices, automatic rack assignment, private inserts, explicit controller selection, conflict review and one-step Undo. The ordinary clipboard keeps its project boundary.

The first release requires a stopped engine and a clean arranger draft for placement. Collection can read an open draft. A musician can try an insertion, play it in the destination and undo it without saving the performance. Play on a library card auditions the frozen sound independently at the original or open performance tempo. Arbitrary shared routing and portable material files are follow-ups.

Automatic reuse requires equivalent sound settings, library patches created during insertion survive arranger Undo, and configured MIDI controls require explicit review when shared. These defaults protect existing music while keeping the common drop short.
