# Singer feature specification

[Overview](README.md) · [Renderer](renderer-service.md) · [Playback and exports](playback-and-exports.md) · [Acceptance](acceptance.md)

**Status — proposed first release.** Fields below define the intended contracts. UI labels are English working names. The first release covers the whole path through save, recovery, portable projects, live playback and offline exports.

## 1. A musician's workflow

1. Add the built-in **Singer** Melody instrument to the rack. The instance shows the selected bank, version, availability and **Number of singers**. Start with CHiAKi and one singer.
2. Add a Score track with that destination or use **Move to…** on an existing track. Open a pattern. A **Vocals** panel appears alongside the ordinary piano roll. Change neither the notes nor the arrangement by opening it.
3. Choose English or German, select notes and paste words. Review the syllables under the notes, extend a vowel across pitches and correct a phone. **Apply lyrics** commits the mapping as one edit in the current draft.
4. Draw a pitch scoop, add vibrato on a held note, audition the phrase and try another take. **Play edit** uses the current scoped draft. The arranger's existing Apply and Cancel govern the entire edit batch.
5. Use the same patch again with a different rack configuration for the chorus. **16 singers · Hybrid · 4 neural takes** explains the work involved. A change to the master reverb needs no vocal render.
6. Save a native performance to retain the music and chosen audio. Export a CSD to share a playable arrangement with someone who only has Csound.

## 2. Interface between Score and the patch

### Ownership

| Owner | Durable data | Derived or temporary data |
| --- | --- | --- |
| Library patch | One `singer` virtual source, suggested defaults, post-processing, graph controllers, ports | Validated capability in patch summaries and compiled manifest |
| Rack binding | Voice references, choir configuration, instance variation and controller overrides | Availability, estimate, preparation status |
| Score pattern or physical pad | Notes, words, syllable links, language, manual phones, timing, expression and musical take revisions | Automatic phones, waveform, highlights, diagnostics |
| Arranger | Direct binding ID, clips, shared definitions, offsets, repetition, transposition, local or linked edit scope | Effective occurrences and playback owners |
| Performance asset store | Selected dry take records and immutable audio | Evictable alternatives, work in progress and live buffer slots |

The patch never owns the song text. The Score never embeds a bank, a path to a model or a renderer job ID. A change in one owner can change the sound without modifying the others.

### Graph contract

- Register `singer` as an Orchestron virtual opcode with two audio-rate outputs, `aLeft` and `aRight`. Present the usual stereo pair in grouped views. A solo source is centered. The starter wires it to the ordinary stereo output path with conservative headroom.
- Provide live `kGainDb` and `kWidth` inputs, default 0 dB and 1. Width scales the side signal from 0 to 1. Gain and width follow normal smoothing and performance-controller rules. The dry asset precedes both. Other patch DSP, strip, sends, inserts, Master and direct output retain their existing behavior.
- Playback uses an internal phrase event carrying the binding, source, take handle, offsets and duration. No lyric cable, per-character MIDI, external path, network opcode or neural code appears in the graph. One event starts one finite instance of the complete patch. Repeated note-ons cannot retrigger it.
- Retain the existing instrument type system. Use Melody by default. Require a non-Continuous instrument with one top-level Singer outside If/Switch cases, audible routing and no Sample Player, MIDI Legato or note-trigger-dependent nodes. Reject graph dependencies requiring a single triggering note, key-down duration, note velocity or note-off. Phrase-latched controls sample at phrase entry, live controls keep updating. Report offending node and port. Downstream audio branching remains valid.
- Compute `has_singer` from the resolved graph on create, save, import, clone and patch refresh, following [patch summaries](../../frontend/src/lib/patchCatalog.ts). A graph containing any Singer requests the capability. Multiple nodes are a clear compile error in v1. A broken draft can show repair guidance. Normal Save compiles without a bank or render, templates stay excluded from Perform. Never trust a client-provided capability to enable synthesis.
- Instrument Design audition uses a short prepared example phrase through an isolated draft. Preserve the existing compile-before-stop and restoration rules. The audition phrase is temporary. Vertical keyboard entry and double-click note creation remain usable. Disable vocal key preview with an explanation and offer **Audition phrase**. Physical keyboards, generic MIDI input, step tracks and arpeggiator output cannot generate lyrics or start a Singer voice.

### When vocal controls appear

Derive the editor state from the displayed Score, its current draft destination and the resolved patch. Use [lane ownership](../../frontend/src/lib/clipArranger/instrumentLanes.ts). Prefer `instrumentId`. For channel-only legacy data and Live pads without an explicit owner, require exactly one direct playable binding and no competing arpeggiator input. An explicit missing ID never falls back to a matching channel. Project the resolved binding into the session and validate it again in the backend.

| Destination or action | Editor | Playback and preservation |
| --- | --- | --- |
| Valid Singer with compatible bank | Show lyrics, phones, expression, status and audition | Prepare the active phrase plan. Existing notes remain intact. |
| Singer with missing bank, unavailable renderer or unsupported language | Keep all vocal controls visible. Identify the missing dependency. | Exact saved audio remains playable. Block only the required new synthesis. Offer install, change voice or explicit playback without the affected part. |
| Piano or other ordinary patch | Hide vocal controls. Show **Vocal data stored** if present. | Ordinary note playback, including polyphony. Keep vocal data through Apply, Save, recovery, import and Undo. |
| Detached, ambiguous or ARP route | Hide vocal controls. Show **Vocal data stored** if present. | Follow existing missing-route or MIDI semantics. Never guess a Singer from channel traffic. |
| Return to same Singer binding | Restore the panel and the binding's sound | Reuse a compatible selected take. Revalidate all intervening edits. |
| Another Singer or changed bank | Open the same words with the new capabilities | Regenerate automatic phonemes, retain scoped overrides. Flag incompatible controls and require resolution before new rendering. |
| Patch loses then regains Singer on the same binding | React to the saved patch revision | Keep dormant rack settings and vocal data. Exclude dormant settings from non-Singer compilation. Recheck compatibility on return. |
| Remove and recreate a rack instance | Orphaned lane keeps its former ID until reassigned | Undo restores the removed binding and settings. A newly created binding starts from its own defaults. No automatic association by name or MIDI channel. |

**Show vocal editor** reopens a collapsed panel only on a Score with a direct Singer destination. An explicit show/collapse choice is temporary editor state. Reset on New, Load and Import. Automatically showing the panel must never generate a dirty document, create a default lyric, reset zoom or start inference. Topology changes follow the stopped-engine rules. An unsupported destination is explained at assignment and import, with a route back to Score.

## 3. Score data and editing

### Additive model

Extend [ScorePadState](../../frontend/src/types/index.ts) with optional `vocals`. In Arrange the authoritative copy is the reusable Score definition's `payload.vocals`. Physical pads use their own copy. Preserve existing legacy shadows and their projection rules. Keep the note shape unchanged. References are scoped to the containing pad or definition, never globally indexed by pitch or array position.

The following example covers two contiguous notes, `n7` and `n8`, on the last word of the German demo. Both pitches share one vowel. The final consonant closes after the second pitch.

```json
{
  "vocals": {
    "version": 1,
    "language": "de",
    "words": [
      {
        "id": "w4",
        "text": "dich",
        "syllables": [
          {
            "id": "s4",
            "text": "dich",
            "noteIds": ["n7", "n8"],
            "overrides": [
              {
                "alphabet": "de-marzipan-v1",
                "phones": ["d", "i", "ch"],
                "onsetMs": -25
              }
            ]
          }
        ]
      }
    ],
    "expression": [
      {
        "noteId": "n8",
        "pitchCents": [[0, -35], [1500, 0], [10000, 0]],
        "vibrato": {"delay": 4000, "rateHz": 5.5, "depthCents": 18}
      }
    ],
    "phraseExpression": [
      {
        "noteIds": ["n7", "n8"],
        "control": "dynamicsDb",
        "points": [[0, -12], [5000, 0], [10000, -12]]
      }
    ],
    "silentNoteIds": [],
    "takeRevision": 0
  }
}
```

| Field | Contract |
| --- | --- |
| `language` | One singing language per pattern, initially `en` or `de`. Independent of the GUI language. Use adjacent patterns for a language change. |
| `words` | Ordered, stable word IDs and original Unicode spelling with punctuation. Preserve case, accents, line breaks and spacing for editing via optional original separator text. Use a normalized copy for pronunciation. |
| `syllables` | Ordered stable IDs, display fragments and an ordered list of existing note IDs. First note attacks, later notes continue. Set `needsAttack` when a deletion or partial paste leaves only continuations. Preserve their links until repaired. Optional `breakBefore` requests a phrase boundary before the first syllable of a word. |
| `overrides` | At most one set per versioned phone alphabet per syllable. Tokens replace automatic pronunciation. Optional `onsetMs` adjusts the consonant start and optional positive `weights` allocate relative phone durations, one value per token. |
| `expression` | Sparse per-note records. Absent controls mean neutral adjustments to the selected voice's predictions. |
| `phraseExpression` | Optional shared splines. Each entry has nonempty `noteIds`, one curve `control` and ordered `points`. Each note belongs to at most one shared curve for a given control. Both layers count towards the pad point budget. |
| `silentNoteIds` | Explicitly skip these notes for Singer only. They continue to play on an ordinary patch. |
| `takeRevision` | Nonnegative revision for the pattern. **New take** advances it deliberately. Allow an optional per-word `takeRevision` to vary one phrase, anchored to its first word. Undo restores the previous choice. |
| `compatibilityChoices` | Optional acknowledgements scoped to the destination profile digest, affected syllable or curve and authored value digest. Permit automatic phones or neutral control values on that profile only. Any edit to the affected value requires a new review. |

**Structural validity.** Reject malformed shapes, duplicate IDs, duplicate links, dangling IDs, nonfinite values, invalid curves, overlapping silent and sung sets or oversize content atomically. Preserve unassigned words as syllables with empty `noteIds`. Missing banks and incomplete music can be saved. Keep unknown future format versions from passing through a lossy writer. Existing [Score limits](../../documentation/performance/score_sequencers.md) and JSON limits still apply, including to hidden content. Proposed additional limits per pad are 10,000 words, 10,000 syllables, 64 KiB total lyric text, 32 phones per override, 8 override sets per syllable, 64 points per curve and 100,000 total points. Check aggregate bounds before allocating arrays or expanding repetitions.

**Musical readiness.** Require one non-overlapping sung line per Score source. Order by effective start with stable ID as tie-breaker. Every audible note must have one syllable or an explicit silent choice. A syllable flagged `needsAttack` requires a new explicit attack. A continuation must follow its attack without intervening notes, overlap, gap or break. Flag reordered words, impossible timings and unresolved phones against the affected notes. Preserve chords and offer **Keep selected notes for singing** to explicitly exclude other tones, or let users write additional parts on separate Scores. Never choose a highest note silently. Unused text in the unassigned list is visible and excluded. **Fill with la** is an explicit action.

### Lyrics and pronunciation editor

- Show aligned syllable labels under the roll, a continuation line, word grouping and phrase breaks. Scroll and zoom with the notes. Use a focused text editor for full lines and a selected-syllable inspector for detail. Keyboard navigation supports previous/next syllable, apply, cancel and accessible error links. Avoid processing global note shortcuts inside text fields.
- Paste into a selection or from the cursor. Preview word splits and counts before committing. Whitespace separates words, user-marked hyphens specify syllables and a separate `+` continues the preceding syllable. Support the prototype's slash-delimited phoneme input as an explicit override. Preserve editable spelling separately. Reject an initial `+` or ambiguous assignment with a highlighted location. Show surplus words or notes without shifting later existing links.
- Use the service's versioned English CMU/ARPAbet mapping and German OpenUtau/Marzipan dictionaries with local fallback for unfamiliar German words. Display the resolved tokens, vowel and proposed timings, distinguish predictions from overrides and offer **Reset to automatic**. A German compound or proper name can be fixed by hand. Require a valid vowel nucleus. Bind timing edits to the actual reviewed token sequence.
- Keep unsupported overrides dormant on voice or language changes. Show the affected syllables and offer an explicit use of automatic pronunciation for the new alphabet, leaving the old set intact. Switching back reactivates the compatible set. An unresolved unsupported expression has a similar explicit bypass or edit. Store these scoped choices with the pattern. A bank lacking the selected language cannot silently substitute another language.
- A pronunciation preview may run without acoustic synthesis. Show which parts are unavailable offline if no compatible installation is present. Manual text, links and curves remain editable. A stale response must never replace newer typing.

### Vocal expression

In **Phrase** mode, normalize positions to the elapsed time of the entire passage, including rests. Suggest the selected range or the phrase delimited by lyric breaks and rests of at least one second. Store the member note IDs on the first edit. Moving or resizing those notes stretches the curve. Copy remaps the included members. Deletion removes the corresponding references and discards an empty group. Hidden or silent members keep their references but do not determine the audible extent.

Sample the shared spline before splitting notes, syllables or render groups. Add it to the note adjustments and clamp the sum to the control bounds. Editing or clearing either layer preserves the other. Vibrato remains note-local.

Store sorted unique `[position, value]` points with integer position 0–10,000 over a note. Interpolate linearly unless the control is listed in the expression row’s optional `splines` array. For those controls, sample the controller Catmull–Rom spline within the control bounds before dividing the note into syllables. Hold the nearest endpoint outside the authored span. Stretch with note duration. Sample on the voice frame grid with a short transition between adjacent targets. All ranges below are proposed editor bounds. Voice adapters must additionally validate their safe physical ranges.

| Control | Range and meaning | Applied at |
| --- | --- | --- |
| `pitchCents` | −200 to +200 cents around the predicted line | After effective note transposition and pitch prediction, before variance and F0-dependent stages |
| `vibrato` | Delay 0–10,000, rate 3–9 Hz, depth 0–100 cents, zero depth off | Add a smoothly introduced pitch modulation. Maintain phase across a continuation. |
| `breathiness`, `tension` | −1 to +1, zero preserves prediction | Adapter maps signed offsets onto calibrated variance controls before acoustic inference |
| `dynamicsDb` | −36 to +12 dB, default 0 | Smooth dry gain with note velocity, before the ensemble sum. Velocity 100 is unity, gain is velocity divided by 100. Zero is silent. |
| Phone onset and weights | −150 to +150 ms relative to predicted start, weights 0.1–10 | Refit within the phrase budget. Preserve vowel targets and minimum phone lengths. Reject infeasible fits. |

Display the predicted curve separately from the user's changes. A pitch edit must affect both the acoustic model and vocoder consistently. These are authored, prepared controls. Arbitrary real-time MIDI CC input cannot change an already generated consonant. Use patch gain, width, normal effects and mixer controls for continuous performance changes.

### Edit invariants

| Operation | Required behavior |
| --- | --- |
| Move, transpose, resize or change velocity | Keep links by ID even on a piano. Recompute readiness, invalidate affected phrases, preserve normalized curves. |
| Insert, draw a chord or generate notes | New IDs are unassigned. Replaced notes release their text for reassignment. Show conflicts before destructive bulk replacement. |
| Delete, shorten, expand or trim | Delete removes the note reference and its curve. Keep displaced text. If the attack disappears, require confirmation of a new attack before rendering remaining continuations. Hidden notes retain all links. Trim uses ordinary deletion rules. One Undo restores everything. |
| Copy and paste | Remap copied IDs, links and curves together. A partial syllable requires a new attack or relink. Never point into the source. Preserve unrelated destination lyrics. |
| Linked or local edits | Linked occurrences share lyrics. A local edit clones only the scoped content under existing arranger rules. Browsing occurrences, moving a clip or changing color never rewrites text. |
| Apply, Cancel and history | One gesture or mapping is one Undo. Respect per-pad Live history and shared Arrange drafts, audition and reversible committed history. Cancel restores the last applied plan and selected audio. |

## 4. Rack voices and choir

Use a versioned optional `singer` object on the rack binding. Initialize from patch defaults when first configured. Store ordered `voices` references with bank ID, version, content digest and adapter revision, `count`, `mode`, `seed`, `timingSpreadMs`, `pitchSpreadCents` and `levelSpreadDb`. The seed belongs to the ensemble. A copied instance gets an independent configuration with the same initial sound. **Reshuffle** changes the seed explicitly. Keep the selected bank pinned through upgrades. List unavailable versions and offer a deliberate replacement with a compatibility preview.

For example, assign one patch twice as **Lead** and **Choir**. Moving a linked Score from Lead to Choir changes the destination for that lane. To keep the verse solo and sing the chorus with a section, place the chorus on a separate Score lane targeting Choir. Moving either lane back to an existing binding restores that binding's settings. The size slider never edits a shared library patch.

**Number of singers** is an integer slider with numeric entry from 1 to 32. Commit the new target on release, show the number of neural performances and estimated preparation work while dragging. Show separate advanced controls for timing (0–40 ms), tuning (0–25 cents), level (0–3 dB) and live stereo width. Use restrained defaults of 12 ms, 6 cents and 1 dB for ensembles. One singer ignores spread and uses the first voice. Count, roster and variation changes require preparation. No CC sweep should enqueue an inference per control block.

| Mode | Neural work for N singers | Intended use |
| --- | --- | --- |
| Solo, N = 1 | One performance | Exposed melody |
| Doubled | One per distinct active bank, remaining members use time and pitch variation of compatible takes | Quick rehearsal |
| Hybrid, default for N > 1 | `min(N, max(4, distinct active banks))` | A large section with bounded neural work |
| Independent | N distinct neural performances | High-detail rendering where longer preparation is acceptable |

Assign member indices to the ordered roster cyclically. Use at most four distinct profiles in v1. Allocate the first neural take for each active bank, then round-robin remaining slots to members of those banks. Additional doubles must use their own bank. List all contributors. Validate common language and manual phone support per bank. Do not claim a CHiAKi ensemble contains different people or fabricate a different identity from a pitch shift.

Derive repeatable per-member deviations from the ensemble seed, musical take, bank and index. Preserve the existing member prefix when increasing count. Vary pitch contour and consonant timing modestly while retaining the shared beat, word order and release. Distinct neural members must receive distinct controllable inputs or verified independent noise. Check for identical outputs after worker restarts. With all variations disabled and exact duplicates, warn and use coherent gain compensation. A summed stack of identical WAV copies is insufficient.

Mix members into a **single dry stereo phrase** with balanced equal-power panning, headroom and count compensation. Use a fixed gain law calibrated across representative phrases, preserve relative dynamics and never peak-normalize each phrase. Verify mono compatibility. Stereo width is applied by the graph after the dry render. Independent takes may be slower than the song. Expose progress and cancellation. Never silently downgrade the requested mode for export.

A section defaults to unison. [Singer Harmony](../singer-harmony/implementation-record.md) can derive up to three additional parallel lines from one melody. For SATB, use separate soprano, alto, tenor and bass Scores, each with its own text alignment and register. Use separate rack instances when voice, section size, position or effects differ. Several direct Score lanes can address one binding with independent playback and mute ownership. The sum of section sizes is the number of singers.
