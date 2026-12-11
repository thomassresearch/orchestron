# Waveguide String and Instance Noise

**Navigation:** [Up](orchestron_nodes.md) | [Previous](swept_gate.md) | [Next](sample_player_node.md)

Use the Orchestron virtual opcode `waveguide_string` in **physical_modeling** to excite a ringing string. Its two audio outputs let you process the string and bridge separately. The companion `instance_noise` node in **noise** supplies both a noise signal and a seed for per-note variation.

## Excite a string

1. Connect the pitch of the note in Hz to `ifreq`. Choose the string decay and cutoff with `idecay` and `icutoff`.
2. Shape a noise signal with a short envelope and feed the burst into `aexc`. The burst starts the vibration. A sustained input continues to excite the model.
3. Listen to `astring` at low gain. Send `abridge` through resonant filters to add a body sound, then mix it with the string.
4. Adjust `ipluck` and `ipickup` between notes to compare different pluck and pickup positions. Use `kgate` for damping during the note.

The node reads the string settings when a note starts. Only the audio excitation and damping gate change during that note.

## Vary repeated plucks

Connect **White noise** from `instance_noise` to the excitation envelope and **Note seed** to `iseed`. Use `ivariation` to set the amount of variation. Each node and rack assignment has its own sequence. Restarting the engine resets the sequence.

The [Physical Steel-String Guitar](steel_string_waveguide.md) uses the string model. Its **Independent Plucks** variant also uses `instance_noise`.

**Navigation:** [Up](orchestron_nodes.md) | [Previous](swept_gate.md) | [Next](sample_player_node.md)
