# Edit Returning Tide

Apply the [128-bar song](../assets/complete-song.json) to a fresh clip session. The Bass and Rhythm section lanes use three patterns, one groove-and-fill group and one drum supergroup. The verse keeps the backbeat steady. Both choruses bring in the fill, and the returning chorus moves the linked bass up three scale steps. The coda leaves a fourteen-bar drum break before the final fill. The bass coda repeats the D Dorian motif sixteen times in a Once window. Its last iteration rises twelve semitones.

Run `edit inspect --view clip-groups` for section IDs, labels and member windows. Use `edit inspect --view review` to find clips by track, section and time. Inspect the last two bars with the following command.

```sh
orchestron_cli --json edit inspect --view review --lane bass --clip section-3 --start 504b --end 512b
```

Expect loop iteration 15 and MIDI range 57–65. The previous pass spans 45–53. Review reports pitches for visible pattern material after transposition, MIDI-range omissions and same-lane payload matches. Melodic timing uses the step and HOLD grid. Arpeggiator input, instrument tuning and live controls determine the final audio. Inspect candidates before linking them.

**Change only the last bass repeat.** Copy the returned target into a file. For pitch alone, use `edit transpose put --file OP.json` with that target, `"scope":"loop"` and the desired offset. The pattern count stays at three. For a different rhythm use `edit patterns cells --lane bass` with the target and local scope. One independent bass pattern raises the count to four. Check the preceding repeat after either edit.

**Move the chorus with its automation.** Include the intended automation windows in the named group after generating them. Use `edit clip-groups move --file move.json` with `{"id":"chorus","at":"512b"}`. Use `copy` with an additional `newId` and optional `label` for another named placement sharing the same music. Check the pattern count and the spacing between members after either operation.

Each group operation takes a JSON/YAML file. Use `create` with `{id,label,memberIds}`, `put` to revise membership, `rename` with `{id,label}` and `ungroup` with `{id}`. Each supports dry run, batch and undo. Move and copy position the earliest member at the absolute destination.

Use `edit structure replace --file OP.json` with `{target,definitionId}` to swap in an existing same-duration definition. Use `edit transpose apply --file OP.json` with `{target}` to write the selected sounding pitches into independently editable notes. Keep a pitch-only variation linked whenever the player wants to keep editing the shared motif.
