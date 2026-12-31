# Singer acceptance scenarios

[Overview](README.md) · [Harmony extension and qualification](../singer-harmony/implementation-record.md) · [Implementation phases](implementation-plan.md)

**Release criteria.** See the [phase 7 implementation record](phase-7.md) for the current decision and remaining gates. The [phase 0 record](implementation-record.md) covers only the feasibility portions of D1, D3, D4 and P1. The [phase 1 record](phase-1.md) covers deterministic contract checks within S1–S6 and N1. The [phase 2 record](phase-2.md) covers the solo renderer portions of D1–D6 and S3. See [phase 3](phase-3.md) for Csound playback and [phase 4](phase-4.md) for browser editing, reassignment and offline replay of selected local takes. A release record must distinguish deterministic automated coverage, listening tests, real-bank measurements and any platforms still untested.

## Fixtures and evidence

Use versioned, independent fixtures under the repository's [fixture rules](../../backend/tests/fixtures/README.md). No tests may read developer examples or depend on the standalone prototype folder. Build the following inputs during implementation.

| Fixture | Content and purpose |
| --- | --- |
| English | “When the sun goes down, we can sail across the sky +” on 13 notes. Twelve syllables and a two-note melisma. |
| German | “Über den Dächern steht der Mond, und ich denk an dich +” on 14 notes. Thirteen syllables, printed umlauts, one long rest and `/d.i.ch/`. |
| Clock | A 120 BPM deterministic stereo signal with identifiable impulses, different channels, long silence, repeated pitch, a 100 ms pre-beat onset and a held vowel. Include rational speed, a crop, linked repeats, transposition and a finite tail. |
| Rack | A piano and two instances of one Singer patch, one routed through an insert and Master, one direct. Include a muted ancestor, empty assigned device, unused Singer, Sample Player and a changing CC. |
| Service | A fake adapter with selectable timestamped audio, missing-language and incompatible-alphabet profiles, slow completion, cancellation, crash, queue pressure and invalid audio. Real-bank tests use separate locally provisioned CHiAKi. |

Record fixture digest, selected take digest, effective timeline and configuration. Compare like-for-like selected audio. Independent neural renders are judged by alignment, pitch, words and listening, never by a requirement that random samples match.

## S. Score and instrument

| ID | Exercise | Pass condition |
| --- | --- | --- |
| S1 | Open an ordinary Score, explicitly show Vocals, add a Singer target and then remove the node. Try two nodes, a nested node and a note-dependent patch. | No data created by viewing. Controls follow the resolved capability. Invalid graphs fail with locations. Removing the node preserves data. |
| S2 | Singer A → piano → Apply → Save → reload → Singer A. Repeat with a velocity edit on the piano, then with Singer B. | Piano plays notes normally. Unchanged return reuses the exact take with zero synthesis. Edited return recomputes only affected phrases. B uses its own settings. |
| S3 | Enter both lyric fixtures. Inspect automatic phones, enter an override, change language and return. Try a compound, missing English word, excess text, initial `+` and continuation after a gap. | Correct counts, nuclei and final consonants. Clear errors and manual fixes. No dropped text, automatic cross-alphabet reinterpretation or extra vowel attack. |
| S4 | Move and resize notes, insert a chord, delete an attack, trim hidden notes, copy a partial melisma and undo. Repeat on an ordinary instrument. | Links follow IDs, curves stretch, incomplete assignments stay visible, hidden material returns on expansion, Undo restores original IDs and no orphan links survive. |
| S5 | Edit a linked phrase locally, then across linked occurrences. Cancel, Apply, Undo, Redo, copy pads and generate a replacement melody. | Draft, committed history and clipboard scopes follow existing behavior. New IDs cannot link to a different pattern. |
| S6 | Remove the rack binding, reuse its MIDI channel, detach, reconnect, Undo, recreate and try an ARP or ambiguous legacy route. | No erroneous Singer trigger. Restoration by original identity recovers the settings. A new binding starts independently. |
| S7 | Draw a +100 cent plateau, late vibrato, −6 dB dynamics, breathiness and tension. Move an onset and adjust weights. | Inspect control arrays and audibly compare. Pitch rises by one semitone relative to the same predicted baseline. Gain is about 0.501 on an isolated plateau. Vowel timing and endpoints stay fixed. Unsupported or impossible controls are reported. |
| S8 | Use keyboard-only editing, narrow desktop and phone-width layouts, EN/DE/FR/ES interfaces and the maximum supported Score size. | Labels, focus, error targets, horizontal scroll, collapse and editor reset work. Note entry remains available. Ordinary key presses never enqueue inference. |

## P. Playback

| ID | Exercise | Pass condition |
| --- | --- | --- |
| P1 | Compare the Clock fixture at 44.1/48 kHz, `ksmps` 1/32, single and parallel engines, Python and Cython. | At k=1 timing error ≤1 output sample. Otherwise ≤1 control period. No cumulative drift after 100 repeats. Stereo order and gain survive. |
| P2 | Seek to 0.75 s in the [worked example](playback-and-exports.md#preparation), pause, resume, seek into a gap and cross a joined cut. | The reader enters at frame 16,800 at 48 kHz. Silence in gaps. No repeated onset, audible gap at a continuous join or leaked cut tail. |
| P3 | Two lanes share a take. Mute one, Solo, unmute, audition a draft and hold a speaker while changing Manual pad. | Only affected owners cut, others keep phase. Restore at elapsed phase. Missed preparation uses the next eligible launch and never starts late in the middle of a bar. |
| P4 | Rapid lyric edits, old response last, eligible swap, failed replacement, Stop while waiting and shortening past cursor. | Latest eligible revision wins as a unit. Old coherent playback survives failure. No ghost start, clock reset, stale completion or repeated preparation from polling. |
| P5 | Repeat, transpose locally, change tempo, edit a neighboring word, move a clip, adjust width or reverb and choose New take then Undo. | Reuse repeated identical phrases. Invalidate affected variants and their context. Pure scheduling and mix changes cost zero neural passes. Undo restores the selected digest. |
| P6 | Play a passage longer than the residency pool, force page loss, then restore. Inspect render and worklet traces. | Normal run has zero missed pages. Fault affects only the selected source and increments the counter. Bounded memory, correct resumed offset and no callback I/O. |

## C. Choir

See [phase 5](phase-5.md) for the CHiAKi Docker measurements, synthetic profile coverage and the remaining listening checks.

| ID | Exercise | Pass condition |
| --- | --- | --- |
| C1 | One bank at 1, 4, 16 and 32 singers, cold cache. | Solo uses one take. Hybrid uses 1, 4, 4, 4 neural takes respectively. Independent uses 1, 4, 16, 32. Doubled uses one. One final stereo file per phrase. |
| C2 | Two compatible banks, 16 Hybrid singers. Remove one bank, then restore it. | Eight members per bank for a two-entry roster. Four neural performances total. Missing profile prevents new synthesis without substitution. An existing mix remains usable. |
| C3 | Compare independent members with a duplicate control across worker restarts. Increase count and reshuffle. | Distinct member contours or independent noise are demonstrable. Stable prefix before pan and gain rebalance. No silent count reduction. Reselection restores exact saved audio. |
| C4 | Play four independent SATB lines and mute each in turn. Compare solo, ensemble, stereo and mono. | Four distinct melodies and source owners, intelligible consonants, balanced stereo, finite audio, stable dynamics and no severe cancellation. Record peaks and loudness by count. |
| C5 | Drag count 1→32→8, interrupt a running render and cancel an unrelated export. | Only committed targets start jobs. No partial choir becomes active. Shared work survives while another owner still needs it. |

## N. Native data

| ID | Exercise | Pass condition |
| --- | --- | --- |
| N1 | Round-trip legacy and Singer fixtures through frontend, API, recovery, CLI and history-only feature cases. Try duplicate IDs, dangling references and over-limit payloads. | Legacy versions unchanged. New writers select sufficient versions. Invalid changes are atomic. No silently stripped vocals. |
| N2 | Save, Save As, checkpoint, collect a material, remove a binding, Undo, load and restore an earlier branch. Evict all unpinned results. | Required audio remains reachable and exact. Music-only placement keeps words. A different destination tempo cannot reuse stale audio. |
| N3 | Import a full ZIP on a machine with no model, resolve a patch conflict and stop Singer. Edit one phrase and save. | Compatible selected audio still plays. Only changed music needs a bank. New draft is retained. Rack, inactive data and history survive. |
| N4 | Corrupt WAV/digest, inject a path reference, exceed archive budget and request an editable-only transfer. | Invalid imports leave no visible mutations. Full export reports limits before staging. Editable-only omission requires explicit choice and lists dependencies. |

## E. Exports

| ID | Exercise | Pass condition |
| --- | --- | --- |
| E1 | Export both modes with both folder layouts. Move each extracted package, stop the app and render using only Csound and normal patch dependencies. | Four independent successful renders at 48 kHz, `ksmps=1` and float32. Relative aliases resolve. No hidden cache references or models. |
| E2 | Inspect and edit the companion MIDI melody, then render the same package. | Melody retained for exchange, no duplicate attacks. MIDI note edits alone do not change the vocal PCM. Normal MIDI instruments still work. |
| E3 | Export with transposed repeats, mid-vowel range start, muted child, stopped and unused bindings and end-of-range cut. Inspect every audio asset. | Exact permitted slices and timing, no outside words, deduplication, no unused assets. Assigned empty instrument retained with no vocal WAV. |
| E4 | Use gain and width automation, manual CC initialization, inserts, direct output, Master, Sample Player tails and SCORE optimization. | All paths run exactly once. No alias collision or dropped events. Correct final tail. Compare both CSD modes and audio jobs at equal settings. |
| E5 | Export while editing. Cancel one job, simulate missing take, crash and constrained disk. | Snapshot remains immutable. Missing work blocks only its export. Cleanup releases temporary files and reservations. No truncated download or previous-take substitution. |
| E6 | Inspect README, warnings, supplied artifacts and native bundle. | Reproduction instructions, attribution, profile version and explanation of baked vocals present. CSD contains no raw lyric text, credentials or machine paths. |

For the deterministic dry, unity-gain graph at 48 kHz and `ksmps=1`, require onset agreement within one sample and maximum absolute aligned sample error ≤0.00001 outside intentional edge ramps. Compare the ramps separately. Test controller quantization and MIDI rounding against their documented tolerances on a separate mix. Do not normalize reference files independently.

## D. Docker and performance

| ID | Setup | Required evidence |
| --- | --- | --- |
| D1 | Fresh Compose volumes on Apple Silicon Docker Desktop and native Linux amd64. Local builds and paired release images. | Ordinary app starts without banks. Install once, disconnect internet, restart stack, render both demos. CPU provider only, no GPU, host Python, audio hardware or host MIDI helper required. |
| D2 | Inspect stack, socket permissions and mounts. Probe from browser and unrelated container. Restart with stale socket, missing bank, corrupt archive and incompatible protocol. | Only the app exposes its existing port. No renderer network, project mount, external fetch, arbitrary proxy or leaked credentials. Actionable status and unaffected non-Singer playback. |
| D3 | Measure each language, duration and ensemble size under 4 and 8 VM CPUs where available, both idle and with a representative Csound mix. | Report cold start, first audio ready, warm median and p95, time to first playable phrase, full preparation, cache reuse, stage times, CPU, peak RSS and staging bytes. Record actual VM and service limits. |
| D4 | Match baseline, idle service, prepared playback and concurrent background inference for ten minutes per supported engine configuration. | Zero new underruns, missed vocal frames or duplicated events on the reference workload. Report refill p50/p95/p99/max and worklet counters. If necessary pause inference during transport and repeat. |
| D5 | Full queue, expired lease, forced worker exit, slow result transfer, cancelled 32-member job and duplicate submit during reconnect. | Bounded pressure response, no orphan process, stable app clock, no stale result adoption and recovery without restarting Orchestron. |
| D6 | Check minimum and maximum request, body size, phrase length, scratch, RSS and retained cache. Repeat install and rollback while projects reference an older bank. | Limits enforced before expansion. No partial published installation or audio. Old selections remain usable. Logs exclude private text and audio. |

Record at least three cold starts and 20 warm passes for the solo baseline. For expensive choir runs report the exact run count, median and range. Report cold process versus warm filesystem separately. Warm means resident models with fresh inference, distinct from a cache hit. Real-time factor is elapsed synthesis divided by audio duration. Report both full timeline and voiced duration to expose the effect of rests. Include queueing, transfer and staging in end-to-end timings. A 16-singer independent render of the English prototype would take roughly 72 s if all 16 passes cost 4.484 s serially. Measure Docker throughput separately.

**Release decision.** Prepared playback must meet the transport criteria on both target architectures. Publish the measured CPU and memory envelope and any restrictions on concurrent inference. Do not advertise faster-than-real-time generation based on the native Mac prototype or on cache hits.
