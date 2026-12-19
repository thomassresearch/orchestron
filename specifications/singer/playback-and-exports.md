# Phrase playback, storage and exports

[Overview](README.md) · [Feature specification](specification.md) · [Renderer](renderer-service.md) · [Acceptance](acceptance.md)

**Proposed contract.** The central unit is a performed phrase. One lyric may span several notes, a consonant may precede a beat, and a seek may begin in a sustained vowel. A list of note-on messages cannot recover that information. Prepare one musical plan and consume it through the live and offline paths.

## 1. From the Score to audio

### Preparation

1. Resolve the authored or explicitly auditioned snapshot, binding, Score pad or definition, clip schedule and effective transposition. Use the existing [Score preparation](../../backend/app/services/score_sequencer.py), [clip playback](../../backend/app/services/clip_playback.py) and [transposition rules](../clip-transposition/implementation-record.md). Validate note overlaps before ordinary MIDI retrigger suppression can hide them. Exclude velocity-zero, explicitly silent and hidden attacks. Keep the original note IDs for error display.
2. Use the shared 20,160 ticks per quarter, local meter, rational beat rate, global tempo and existing boundary rounding. Resolve nested plans, occurrence latches and out-of-range pitches before singing. An omitted note gives a rest. Flag any resulting broken continuation. Do not shift following lyrics to fill holes. Keep the ordinary note stream available for MIDI exchange.
3. Build one ordered line per Score source. Default phrase boundaries are a pattern end, explicit word break or rest of at least one second. Treat an uninterrupted window cut with the existing continuity identity as a view into the same performance. Different occurrences may reuse a phrase. Do not join unrelated patterns across a pad launch or loop seam.
4. Reserve up to 400 ms of available leading rest for consonants. Inside a phrase, allow consonants to borrow from the preceding vowel. Respect rests, minimum phone durations and the next vowel anchor. Never leak across an unrelated clip, audible range or mute. At a true start with no lead space, synthesize with hidden context and trim to the permitted interval. Mark a clipped onset in the editor with a suggestion to leave space. Do not shift the song.
5. Split overlong phrases at the last legal word boundary within the [renderer limits](renderer-service.md#initial-budgets-to-qualify), preferring gaps. Include bounded neighboring context within the limits and a short, deterministic overlap blend if cutting voiced audio. Never split a continuation or repeat an attack. Fail an unsplittable passage with the word and needed change. Make boundaries deterministic from the complete pattern, independent of zoom, seek point, current playhead and export range.
6. Convert cumulative musical boundaries to seconds and then sample positions using exact rational arithmetic until rounding. Round each cumulative endpoint once on its target grid. Subtract endpoints for lengths. Fit phoneme durations on the bank's frame grid and return exact canonical audio length. Convert absolute playback endpoints directly to the target engine rate. Reconcile any one-frame rounding residue at the edge. Never accumulate rounded note lengths across a loop.

An effective note at quarter tick 20,160 at 120 BPM starts at 0.5 s, or frame 24,000 at 48 kHz. A 100 ms consonant starts at frame 19,200. A seek to 0.75 s reads frame 16,800 relative to that consonant start. Starting the WAV at the seek would repeat the consonant.

### Three different identities

| Identity | Includes | Purpose |
| --- | --- | --- |
| Musical input key | Canonical phrase-local notes and context, timing, phonetic intent, expression, take revisions, pinned voice and ensemble recipes | Find compatible saved audio before contacting a renderer |
| Audio digest | Verified exact bytes for one completed dry stereo take | Play, share and preserve that performance, including nondeterministic details |
| Occurrence and owner | Session generation, binding, track, layer, pad or definition, clip path, pass, launch epoch and phrase index | Decide when to read a range of the take and which playback to stop |

Compute the key in the backend with a versioned canonical encoding and digest. Include effective pitches, relative tick and time boundaries, tempo and speed, velocities, normalized words, syllable links by local ordinal, language, applicable manual phones and timing, neighboring context, explicit breaks, curves, roster, seed, member settings, recipes for the dictionary, model, vocoder, resampler, DSP and quality. Save the resolved recipe versions so a reader can verify compatibility without rediscovering a bank. A freshly generated take records the actual service build and profile fingerprints.

Exclude absolute song placement, UI IDs, display colors, controller settings applied after the source, mixer and effects. Identical linked repetitions reuse audio. A tempo or pitch change requires a new plan. Moving an unchanged phrase with the same context only reschedules it. A word edit invalidates the affected phrase and any overlapping context. Changing width, mute or pan performs no synthesis. Never use a single patch ID, MIDI note or phrase position as a cache key.

**Take selection.** A generation seed alone cannot promise identical ONNX output across sessions. Keep an immutable selected digest per input key in each project snapshot. Prefer an explicit snapshot selection, then a matching project take, then a validated cache hit, then a new job. Verify all metadata before adoption. Concurrent callers for a key share a result. **New take** changes the musical key, retains the old choice for Undo and keeps the old audible version until a replacement is ready. A background result never writes directly to a saved project.

### Handoff between components

| Boundary | Proposed data and checks |
| --- | --- |
| Editor → session | Project the optional pad `vocals` into `score_tracks[].pads[].vocals` in snake case. Carry `singer_binding_id` on a resolved direct Score track and `singer` on its rack target. Verify the target graph and route. Regular MIDI consumers ignore vocal metadata. |
| Compiler → coordinator | Emit a list of unique input keys and a bounded occurrence index mapping source ranges to those keys. Carry the immutable configuration revision outside the keys. The compiler returns without waiting for synthesis. |
| Coordinator → playback | Publish a complete revision of the occurrence index with read-only handles for verified audio. Pass only prepared frame ranges to audio workers. An old result can populate its own cache entry but cannot activate or mutate a newer revision. |
| Playback → patch | A finite event specifies instrument number, target start and length, reader slot and generation, source frame offset, valid frame count and cut ramp. The scheduler retains source ownership. Lower the same logical event to a package-local alias for CSD. |

The editor, compiler and audio renderer must agree on a single binding. A route to a piano can still carry the same `vocals` in the authoring snapshot. It produces no Singer events and requires no voice lookup.

## 2. Scheduling and transport

### Preparation states

Expose per-phrase and aggregate state as **Incomplete**, **Waiting**, **Preparing**, **Ready**, **Playing previous take**, **Unavailable**, **Failed** or **Cancelled**. Show completed and total phrases, members and expected remaining time when enough measurements exist. Offer **Prepare vocals**, **Retry** and **Cancel**. Use a phrase audition for low waiting time on a long arrangement. Cancellation is scoped to the owner.

- **While editing**, coalesce live edits on the existing 80 ms path. Compute an immutable plan in the persistent preparation process. Hand off asynchronous synthesis to an app coordinator outside both the compiler and render callbacks. Only commit text edits and completed gestures enqueue expensive work. Prioritize next playback, selected phrase and then remaining reachable material. Never enqueue every pass of a loop.
- **Before first Play**, the safe default is to prepare all distinct reachable takes for the requested finite arrangement, active loop cycle or pad. Confirm initial reader buffers are ready. For repeating structures enumerate bounded variants and reuse them. Do not unroll infinite songs. If a plan exceeds the configured bounds, identify the limiting section. Keep unrelated engine activity running while preparing. Permit an explicit **Play without unavailable vocals** for rehearsal, never for an export. No silent omission.
- **While playing**, prepare new work ahead of its next usable boundary. Keep enough resident PCM for upcoming phrases using the backend sample cursor, pending render horizon and measured loading headroom. This lookahead moves ready audio into memory. Continuous inference faster than playback is unnecessary. A future early-start mode needs its own measured deadline and underrun policy. If measured CPU pressure suspends new inference, show **Waiting for playback to stop**. Allow cancellation or an explicit stop and prepare action.
- **On successful edit**, verify session, source and configuration revisions. Swap the affected musical configuration atomically at an eligible k-block before its next changed phrase starts. Keep a sounding phrase coherent through its end. A mid-phrase change waits for the next safe occurrence. If the boundary passes during preparation, retain the earlier configuration and report when the change can be heard. A transposition-only change keeps its leaf occurrence latch. Tempo and shared timing changes affecting several lanes must switch together.
- **On failure or cancellation**, retain the working configuration and edited draft. Never retry on an unrelated status update. Stop cancels pending application, advances the generation and prevents late auto-start. A fresh Play or seek uses the requested configuration after preparation. A shorter finite arrangement ending before the cursor stops there. An explicit restart may reuse completed compatible audio.

### Source ownership

Follow [the existing clock owners](../../CLOCK_OWNERS.md) and [transport contract](../../MIDI_SEQUENCER.md). The browser consumes queued PCM. The backend advances the score at render boundaries. The service has no transport clock. A prepared event names an owner, binding, asset handle, target start, source frame offset, playable frame count and optional cut or edge ramp.

| Action | Required behavior |
| --- | --- |
| Start, seek, resume or enter a crop | Intersect the active phrase with the destination, chase the exact remaining audio offset and apply a short entrance ramp at a discontinuity. A seek into a gap is silent. |
| Pause, Stop, panic or remove a source | End or suspend the right owners, discard their pending events and ramp cuts over at most 5 ms within the allowed region. Never kill another lane using the same take. |
| Loop, split, join and finite repeat | Respect occurrence boundaries and offset, including silence after finite content. Continue contiguous source frames without a fresh attack. Do not send audio across a muted ancestor. |
| Lane Mute/Solo | Gate only the corresponding owners, leave time running and chase on return. These temporary controls never change authored export selection. |
| Play edit, Stop edit, speaker and composer | Use distinct temporary layers and the actual displayed draft. Restore underlying song or manual phase at elapsed time, preserving pre-existing engine ownership. Release previews on view changes. |
| Manual pad launch | Prepare the requested pad before committing the existing bar or Score deadline. If it misses, keep playing the old pad and show the next eligible boundary. A newer launch supersedes the request. Preserve independent Manual phase through song operations. |

### Csound playback contract

Use the [Sample Player](../sample-player/implementation-record.md) as a precedent for finite routed patch events and source cancellation. Singer events have explicit audio offsets, no MIDI attack dependency and separate resource accounting.

- Use a bounded pool of prepared PCM regions or pages in each owning renderer. A non-audio worker reads, resamples for the engine rate and stages upcoming frames. Allocate before publication. Pin regions until all live and in-flight batches finish. Preload short sources and page long arrangements. Count actual resident copies, including overlapping old/new configurations and parallel workers. Do not preload the whole choir or a long song as unbounded GEN01 tables.
- The live compiler lowers `singer` to a reader for preallocated engine-owned buffers. Benchmark the reader and prove safe publication before committing to the bridge. Use generation-checked numeric handles. No HTTP, disk reads, model calls, allocation proportional to song length, JSON parsing or blocking locks in a refill, Csound callback or worklet.
- Dispatch through the existing Python/Cython scheduling path before DSP. Single and parallel playback must agree on boundary and event order. Keep the complete instance on one owner, respect ordered cuts before same-time starts, include reader and event costs in admission and update native worker protocols together. No private wall clock. An underrun produces bounded silence on just the affected source, increments a counter and warns. Resume at the correct offset once ready. A reproducible miss under a supported load blocks qualification.
- One phrase produces one stereo signal before live gain and width. The rest of the graph executes normally. Start with the engine's configured sample rate and k-period. At larger `ksmps`, track a source offset within the first block or bound error to one control period. Do not change performance settings to accommodate Singer.

## 3. Persistence, portability and recovery

Extend authored, session and export models independently. Use `vocals` on Score payloads, `singer` on rack bindings and a versioned `singerTakes` manifest in the performance. Each selection maps a musical input key to an asset digest, recipe descriptor, anchor, frames, format, size and credit. Reuse the managed asset storage pattern with a distinct Singer type and lifetime. Server-resolved assets only. No arbitrary backend paths, inline PCM or user-provided Csound statements.

1. Write performance v41 and recovery v23 when Singer state is reachable, including dormant data and reversible history. Reusable Score definitions with vocals require clip v13. See the [version table](../../BACKEND.md#snapshot-formats) and [phase 1 contract](phase-1.md). Change clip, runtime schedule, history, project archive and native envelope versions independently when their actual schema requires it. Reject incompatible writes before data loss. Legacy projects without Singer retain their existing format and behavior.
2. Save and recovery capture the selected compatible audio already available at snapshot time. Pin exact selected takes across instrument switches, bank upgrades, linked edits and retained Undo/Redo versions. Keep references to the last compatible Singer selection with dormant vocal data. For each retained source variant keep the current selection and its last dormant Singer selection. Older choices survive only when another snapshot, history entry or active lease references them. A new input key cannot sound an old selection. Unfinished music may be saved without audio. Show which parts will need synthesis on another machine. **Prepare vocals** before Save or portable transfer fills these gaps.
3. Keep a separate bounded, evictable cache for unselected work. Saved takes, project checkpoints, histories, app-state recovery, staged imports, material snapshots, active playback, exports and drafts have explicit references or leases. Garbage collection must respect all owners. Reclaim cancelled drafts after the grace period. Never make project playback depend on eviction order.
4. Native performance ZIP includes the full rack, unused definitions, dormant settings, history dependencies, all selected audio and a deduplicated digest manifest. Patch-only bundles contain defaults and wiring. Project archives include every referenced checkpoint take. A native import validates size, type, duration, checksums, identities and references before committing atomically. Preserve binding IDs through patch conflict remaps. A corrupt declared asset fails import. A missing installed bank permits editing and playback of verified matching takes.
5. Respect configured JSON, ZIP member, unpacked byte and storage quotas. For scale, ten minutes of distinct stereo dry audio is about 220 MiB before other assets. Preflight both writer and reader budgets. Show the estimate before staging. Never silently drop selected audio. Offer an explicit editable transfer without rendered vocals with a dependency warning, or a shorter selection where supported. Do not increase global limits implicitly.
6. Preserve across Save As, project history, instance cloning and the standalone Performance Creator. A Song Material carrying sound captures its voice settings and referenced takes. Music-only capture carries the words and expression. Recheck tempo and destination when placing. If a consumer cannot represent the data, stop before overwriting the destination.

## 4. CSD and audio file delivery

### Shared preparation

Use [export selection](../../backend/app/services/performance_export_selection.py) and the existing [offline sequencer](../../backend/app/services/performance_export_service.py). Use the same immutable authored input for eligibility, note capture, transposition, vocal planning, controller streams and routing. Exclude unsaved audition state, temporary gates and stale jobs. Preserve assigned stopped or empty instruments, routed Continuous instances, Master, insert and direct-output rules. Only actually sounding Singer spans require PCM. Omit assets exclusive to unused, silent or bypassed paths.

Preflight the finite range, note/event budgets, additional phrase starts and cuts, unique variants, requested neural work, package sizes, temporary space and deadlines before inference. Snapshot the selected digests or prepare missing ones through the coordinator. For CSD, provide a cancellable preparation step with a short-lived owner-scoped handle bound to the exact export request. The existing synchronous CSD download consumes that verified plan. A direct request with all assets ready remains supported. Otherwise return an actionable preparation-required response. Do not hold a synchronous HTTP request open for a choir render. Audio file jobs perform the same preparation under their existing lease, cancellation and cleanup lifecycle.

Recheck the snapshot digest and file leases before packaging. Missing, mismatched, failed or preview-only takes block the affected export with the track, phrase and remedy. Never export an earlier edit, silently substitute a different voice, or include a partial ensemble. An export can finish from verified selected audio with the Singer container stopped.

### Portable packages

| Property | SCORE | MIDI |
| --- | --- | --- |
| Vocal sound | Finite phrase events in `<CsScore>` | Same finite phrase events in `<CsScore>` |
| Exchange notes | No ordinary second note trigger for Singer | Preserve the effective melody in the companion MIDI file for exchange. Disable MIDI activation of the Singer instrument. |
| Other instruments | Existing embedded events, supported opcode rewrites and safe compaction | Existing MIDI routing and file playback |
| Controllers | Existing static folding, shared streams, curve tolerance and initial values | Existing CC delivery, routing and initial values |

Export only the **dry** selected stereo phrases as 48 kHz float WAVs. Keep gain, width, patch DSP, CC, routing, mixer and effects in generated Csound. Use a finite ordinary Csound file reader with a numeric asset alias, unit speed, correct source offset and no looping. Allocate collision-free `soundin.N` aliases jointly with Sample Player and other assets. Preserve the `samplesInSubfolder` choice and relative `SSDIR` for `assets/` or the extracted root, including Singer-only packages. No absolute paths, runtime sockets, Python, ONNX, bank, custom Singer plugin or raw lyric text are required.

Intersect each half-open event interval with the export window and authored cuts. Rebase starts to zero, preserve the proper source offset and use exact output duration. Exclude audio outside permitted slices from shipped files, including hidden context and muted lyrics. Deduplicate identical permitted slices by digest and rebase file offsets after trimming. Apply edge ramps exactly once. Ordinary Score note-off does not cut a sustained syllable. Keep the existing sample and effect tail calculations after the latest permitted source end or authored range, whichever is later.

Follow [performance export settings](../../documentation/performance/performance_import_export.md) at 48 kHz, `ksmps=1` and 32-bit float WAV. Keep time precision through formatting and ordering. Prevent branch pruning, score compaction or channel remapping from dropping or duplicating phrase events. Reserve the original Singer channel for exchange only when it cannot trigger an unrelated patch. If a channel is shared, isolate exchange notes on an unused, unmapped channel and document the mapping. If no safe channel exists, fail MIDI export with routing guidance and offer SCORE. Preserve controller routing independently of any exchange remap. Both modes include a README with the relocated render command, bank attribution, asset mapping, and a warning that editing only MIDI notes cannot resynthesize baked words. Include actionable warnings for clipped consonants. Keep the editable native project for later vocal changes.

For [audio file exports](../../backend/app/services/render_jobs.py), consume identical selected takes through the offline path at the user's 44.1 or 48 kHz output rate. Resample once from canonical audio when necessary. Preserve the requested format, normalization and mix headroom. Verify dry timing and rendered output against both relocated CSD packages with a deterministic graph.
