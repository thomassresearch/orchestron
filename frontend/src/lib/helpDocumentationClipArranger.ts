import type { GuiLanguage } from "../types";

export const songMaterialsHelp = {
  english: `**Song Materials** keeps ideas across projects. Right-click selected clips or a ruler range and choose **Add to Song Materials**. Include related controls for gated sounds.

Stop the engine and finish edits before dragging a card into another arrangement. Review the instruments and tracks. Check shared MIDI controls before inserting a part that could change mixer gain, pan or sends, including Master. Undo reverses one insertion. Press Play on a card to listen independently. Choose the original or performance tempo, loop the passage or adjust its volume. Close the library to stop.`,
  german: `**Songmaterial** bleibt beim Projektwechsel erhalten. Wähle per Rechtsklick auf Clips oder einen Zeitbereich **Zum Songmaterial hinzufügen**. Nimm für Gate-Effekte auch die Steuerspuren mit.

Stoppe die Engine und schließe Änderungen ab, bevor du eine Karte ins Arrangement ziehst. Prüfe Instrumente und Spuren. Achte vor dem Einfügen auf gemeinsame MIDI-Steuerungen für Pegel, Panorama und Sends, auch am Master. Rückgängig nimmt die gesamte Einfügung zurück. Mit Abspielen auf der Karte hörst du das Material unabhängig an. Wähle Original- oder Performance-Tempo, Schleife und Lautstärke. Schließen beendet das Vorhören.`,
  french: `**Matériaux musicaux** conserve vos idées entre projets. Faites un clic droit sur des clips ou une plage et choisissez **Ajouter aux matériaux musicaux**. Incluez les pistes de contrôle du gate.

Arrêtez le moteur et terminez les modifications avant de faire glisser une carte. Vérifiez les instruments et les pistes. Avant l’insertion, vérifiez les commandes MIDI partagées qui peuvent modifier le gain, le panoramique ou les départs, y compris sur le Master. Annuler inverse toute l’insertion. Utilisez Écouter sur une carte pour une écoute indépendante. Choisissez le tempo original ou celui de la performance, la boucle et le volume. Fermez la bibliothèque pour arrêter.`,
  spanish: `**Materiales musicales** conserva ideas entre proyectos. Haz clic derecho en clips o en un intervalo y elige **Añadir a materiales musicales**. Incluye las pistas de control del gate.

Detén el motor y termina las ediciones antes de arrastrar una tarjeta. Revisa los instrumentos y las pistas. Antes de insertar, comprueba si los controles MIDI compartidos afectan a la ganancia, el panorama o los envíos, incluido el Máster. Deshacer revierte toda la inserción. Pulsa Reproducir en una tarjeta para escucharla de forma independiente. Elige el tempo original o el de la interpretación, el bucle y el volumen. Cierra la biblioteca para detener la escucha.`,
};

/** The clip workflow has its own entry point; legacy pad arrangements keep their help. */
export const clipArrangerHelp: Record<GuiLanguage, string> = {
  english: `## Create a track and clip

A clip sets where a phrase plays on the timeline. Its patterns hold the music. You can reuse a pattern in several clips.

1. Choose **Add track…** below the timeline. Choose the track type and destination, then **Add track** for a first clip. In an instrument group, **Add track** creates an empty track for that instrument.
2. Click the track name to expand it. Use the pencil beside the track name to rename it. A faint cyan band marks the expanded track across the timeline.
3. Double-click empty timeline space or use the track **+** to create an empty four-beat clip; its inline **+** adds patterns, groups, supergroups or rests.

## Tracks and instruments

With the engine stopped, use **Add track** on an instrument to layer Melodic, Score, Drummer and Controller clips. Set **CC** on a Controller track to match the insert. It sends only on the instrument’s MIDI channel and follows channel changes. Each lane has its own editor, Mute and Solo. Drag clips to a compatible lane on either instrument. Undo restores a deleted child lane. Right-click the instrument header and choose **Delete instrument group** to remove its tracks, clips and automation. If an ARP or another track uses the instrument, it stays in the rack. Assign a track to it to show the row again. Only rows with tracks require confirmation. With the engine stopped, **Undo** restores a deleted instrument row or standalone track with all its clips. Removing the instrument from the rack instead keeps its lanes for reassignment.

The instrument header shows its name, shared MIDI channel and **Controllers**. A divider marks each instrument. Each sequencer’s clips line up with its name on the row below the header.

Click the instrument name or arrow to hide its tracks. The cyan line shows musical clips and the thinner violet line shows automation. Click the overview to reopen the instrument. **Collapse all** and **Expand all** affect instrument groups. Alt/Option-click a name to expand only that instrument. Hold a dragged clip over a closed group to open it.

### Channels and assignments

Stop the engine. Choose **Move to…** (⇄) beside Solo to move a track and its clips to another instrument. **Unassign instrument** keeps the track silent until you choose **Assign instrument…**. In the instrument group, **⋮ → Change MIDI channel…** changes the MIDI input channel for all its tracks.

In Arrange, set IN once for the whole ARP and choose a rack instrument under OUT. Choose **Controllers** beside OUT to adjust the sound shared by all chord lanes. Use **Add chord lane** for a Melodic or Score part, or send notes from a keyboard or external MIDI to IN. **ARP · Rising · CH05** feeds the ARP. Removing the ARP sends the chords directly to its instrument. If the target is missing, the lanes stay silent until reassigned.

Standalone controllers retain their target channels and arpeggiators show input → output. Use **Assign instrument** to reconnect an unassigned group. Its menu can also add a playable instrument. On standalone tracks, the channel badge still lets you choose a sound by category.

### Automation, mute and solo

Choose **Add controller lanes** in the instrument header or standalone track Inspector. Select mapped controls or fixed midictrl CCs. Start with empty lanes, four beats or a selected clip. For midictrl alone, set the initial MIDI value (0–127). Automation shows or hides existing lanes. Solo keeps that instrument’s curves playing unless you mute them.

Lane Mute/Solo is temporary, independent of Mixer Mute/Solo, and excluded from saved performances.

## Move and trim clips

Drag a clip header to move its window and its edges to trim it. Hold the right trim handle near the right edge of the timeline to extend the song. When moving a whole clip, hold it near either timeline edge to scroll in that direction. Drag farther past either edge to accelerate from one to ten measures per second.

When a clip looks narrow, drag anywhere on it to move the whole window. Zoom in to show its trim handles and the **+** and **↕** buttons. You can also press Tab to reach a hidden control.

Trimming hides content. Extending a clip reveals retained placements, then silence. **Fit clip to content** fits its window.

### Zoom and grid

Turn the wheel over tracks or instrument headers to scroll vertically. Over the ruler, roll up to zoom in or down to zoom out. Pinch or hold **Ctrl** and turn the wheel to zoom anywhere in the track window. These gestures also work with **Follow playhead** on. The beat under the pointer stays in place. Over the fixed name column, the leftmost visible beat stays in place. The **Zoom** slider keeps the middle of the visible timeline centered.

The ruler and tracks share subdivisions, beats, bars and four-bar accents. Zoom out for longer intervals. Expand a track to see its own meter and speed when its timing differs.

On a Score track connected to **Singer**, each word appears below the notes where its first syllable starts. Zoom in to read words marked with **...**, or hover over the dots to see the text.

## Select, copy and split clips

Click the clip header to select the whole window. Right-click anywhere inside it for **Duplicate clip** or **Delete clip**. Duplicate uses the next gap that fits on the same track. Click a pattern or group to select its contents. Right-click within a selected range to keep the range.

Right-click a clip header, pick a **Clip colour** and choose **Apply colour**. The clip background takes a light tint. Patterns and groups keep their own colours.

### Copy between tracks

Drag a single clip header onto free space on another track of the same sequencer type. Drag straight up or down to keep the start beat. The destination outline turns red if the drop is blocked. One Undo returns the clip to its original track. Hold **Option** (Mac) or **Alt** (Windows/Linux) before dragging a header to copy the clip into free space. Copies on the same track share patterns. Copies on another compatible track have independent patterns and use its instrument.

### Work with a selection

Drag on the arranger background to select clips across tracks. You can start in an instrument header row or below the last track. Hold the pointer near the bottom or top edge to scroll while selecting. Drag a selected header to move all selected clips on their tracks, or drag an outer edge to resize them by the same amount. Press Delete or Backspace and confirm to remove the selected clips and leave gaps. Undo reverses the whole gesture. Hold Option (Mac) or Alt (Windows/Linux) before dragging a selected header to copy the selection on its tracks. Right-click the highlighted playhead to insert time at that beat.

Shift-click another clip header on the same track, then right-click a selected header and choose **Merge clips**. Gaps become rests. For one clip, choose **Split clip…**, drag the scissors or press Left/Right, then choose **Cut** or **Cancel**. Each confirmed edit supports Undo.

Right-click two or more selected windows and choose **Group clips**. Drag the **Clip Group** label to move the group in time. Option/Alt-drag copies it. Drag an individual clip name to move just that member. Use the pencil to rename the group. Right-click its label for **Ungroup clips** or **Copy clips**. Whole-clip pastes preserve complete groups, including between versions. A clip can belong to several named groups. Hover or focus a label to highlight its members. Each outline follows its shared clips. Collapsed automation uses its instrument row. Ruler copies also preserve each group fully inside the selected tracks and time span.

If a group copy is blocked by an overlap, check the named clip and the overlap in master beats. Show hidden **Automation** if needed. Select the clip header to adjust **Length** in the Inspector.

## Copy and paste sections

${songMaterialsHelp.english}

Right-click selected clip headers and choose **Copy clips**, or choose **Browse clips** beside a checkpoint in Project history. Check a name under **Clip groups** to select all its members. To copy a time range, drag across the ruler and right-click the highlight. Choose **Copy section** or **Close time** for all tracks or one track.

Set the playhead at the destination and right-click its line or click its handle to paste. **Paste clips** uses free space. Insert and overwrite affect the whole copied span. Copies on the original track can stay linked. Checkpoint copies share patterns within the pasted material. Use **Destination track** to choose a compatible track, then arranger **Apply** to keep the edit.

Section operations join the pending arrangement edits. The last 25 saved edits are available after reloading.

## Apply and undo edits

Pending edits give the arranger’s edit controls an amber border. **Apply** fills with amber when you can commit the edits. A plus marks a new clip and hatching marks a former position. Open the change count to see affected clips, including linked uses. Arrange Play previews the batch across tracks. Close the editor to continue elsewhere.

**Undo** and **Redo** step through gestures. **Apply** commits them together, so one Undo restores the previous arrangement. **Cancel** restores it at the current playhead. Save Performance, autosave and export use the committed arrangement.

New, Load and Import ask before replacing pending work.

## Patterns and variations

Open **⋮ → Manage patterns** beside the track name. **Uses** includes repeats. Trimmed clips, saved groups and pending edits can protect a pattern even at zero uses. Choose **Unused only**, then **Delete selected** or **Delete all unused**. Confirm and choose **Apply**. **Undo** restores the batch.

Each melodic sequencer gets one vote for the scale and mode of a new pattern. Its vote comes from the most common combination among its distinct patterns used in clips. A sequencer with a tie or no placed patterns skips the vote. If the song has no clear winner, the new pattern starts in C major (Ionian).

Right-click a pattern, group or supergroup and choose **Mute**. Grey stripes mark the silent span. Timing stays unchanged. Expand the track and choose **Unmute** on the same item to restore it. Individually muted children stay silent. Use **Apply** to keep the change.

Drag the repeat handle or choose **Repeat…** and enter the total number of placements. **Fill to clip end** crops the last placement if needed. Shift-select several placements and choose **Create variation for selection** to give them a shared variation. **Group** combines adjacent patterns or groups.

↔ marks shared content. Selecting one occurrence highlights its linked uses without selecting them for moving or deleting. Counts include arranged repetitions and off-screen clips; unused references and repeating lane cycles are shown separately. The selection toolbar and context menu offer the same editing actions.

### Edit linked occurrences

Double-click a pattern to edit its linked uses. Their count appears in the editor. Choose **Create variation here** for one placement. To detach a copied section, choose **Make selected clips independent** on its clip headers or named clip group.

You can apply it immediately with identical content. Undo restores the linked occurrence. Open **Shared content** in the pattern toolbar to see both choices. Switching scope keeps your edits. **Play edit** auditions the draft. Apply uses the chosen scope without asking again. A local loop variation splits the clip into before, edited and after windows.

The first direct structural action waits for a scope choice when it changes shared definitions.

### Rename and reorder

Right-click a pattern and choose **Rename pattern**, edit **Pattern name** and save. Select the clip header to rename the clip in the Inspector. Select a pattern, group or supergroup and click its pencil to rename all linked uses. To give one occurrence its own name, create a variation first. Use the move controls to shift the selection one place earlier or later or to the end of a destination. **Move track up** and **Move track down** reorder whole tracks. To remove a track and its clips, choose the removal button below the divider and confirm the track name.

### Transpose and replace

Click a transposition badge to edit only that occurrence. Switching between semitones and diatonic steps keeps the number. **Reset** clears this level. A pattern shows its total at the scale root in steps when in scale, otherwise in semitones. **Σ** includes enclosing groups. Playback keeps the entered intervals.

Right-click the transposition badge on a melodic or Score pattern and choose **Apply transposition** to write its sounding pitches into an independent pattern with a signed trans suffix. Right-click a pattern, group or supergroup and choose **Replace with…** to use compatible content of the same length from that track.`,
  german: `## Spur und Clip anlegen

Ein Clip legt fest, wo eine Phrase auf der Zeitleiste erklingt. Seine Patterns enthalten die Musik. Dasselbe Pattern kann in mehreren Clips vorkommen.

1. Unter der Zeitleiste **Spur hinzufügen…** wählen. Spurtyp und Ziel wählen und mit **Spur hinzufügen** den ersten Clip erstellen. In einer Instrumentengruppe entsteht eine leere Spur für dieses Instrument.
2. Klicke auf den Spurnamen, um die Spur aufzuklappen. Mit dem Stift neben dem Spurnamen kannst du die Spur umbenennen. Ein dezenter türkisfarbener Streifen markiert die aufgeklappte Spur über die gesamte Zeitleiste.
3. Ein Doppelklick auf freie Zeitleistenfläche oder das **+** der Spur erstellt einen leeren Clip mit vier Schlägen; sein internes **+** fügt Patterns, Gruppen, Supergruppen oder Pausen hinzu.

## Spuren und Instrumente

Bei gestoppter Audio-Engine kannst du über **Spur hinzufügen** am Instrument Melodie-, Score-, Schlagzeug- und Controller-Spuren übereinanderlegen. Stelle **CC** auf der Controller-Spur passend zum Insert ein. Die Spur sendet nur auf dem MIDI-Kanal des Instruments und folgt Kanalwechseln. Jede Spur hat einen eigenen Editor, Mute und Solo. Ziehe Clips auf eine passende Spur desselben oder eines anderen Instruments. Rückgängig stellt gelöschte Unterspuren wieder her. Rechtsklick auf den Instrumentenkopf und **Instrumentengruppe löschen** entfernt Spuren, Clips und Automation. Nutzt ein ARP oder eine andere Spur das Instrument, bleibt es im Rack. Weise ihm eine Spur zu, um die Zeile wieder einzublenden. Nur bei vorhandenen Spuren ist eine Bestätigung nötig. Bei gestoppter Audio-Engine stellt **Rückgängig** eine gelöschte Instrumentenzeile oder einzelne Spur mit allen Clips wieder her. Beim Entfernen über das Rack bleiben die Spuren erhalten.

Der Instrumentenkopf zeigt Namen, gemeinsamen MIDI-Kanal und **Regler**. Eine Trennlinie markiert jedes Instrument. Darunter stehen die Clips jedes Sequenzers in der Zeile seines Namens.

Klicke auf den Instrumentennamen oder den Pfeil, um die Spuren einzuklappen. Die türkise Linie zeigt Musikclips, die dünnere violette Linie die Automation. Klicke auf die Übersicht, um das Instrument wieder zu öffnen. **Alle einklappen** und **Alle ausklappen** gelten für Instrumentengruppen. Mit Alt-/Wahltaste und Klick öffnest du nur dieses Instrument. Halte einen Clip beim Ziehen über eine eingeklappte Gruppe, um sie zu öffnen.

### Kanäle und Zuweisungen

Engine stoppen. Mit **Verschieben nach…** (⇄) neben Solo die Spur mit allen Clips einem anderen Instrument zuweisen. **Instrumentenzuweisung aufheben** schaltet sie bis **Instrument zuweisen…** stumm. **⋮ → MIDI-Kanal ändern…** ändert den MIDI-Eingangskanal der ganzen Instrumentengruppe.

Im Arranger gilt IN für alle Patterns des Arpeggiators. Unter OUT das Rack-Instrument wählen. Mit **Regler** neben OUT den gemeinsamen Klang aller Akkordspuren einstellen. Über **Akkordspur hinzufügen** eine Melodie- oder Score-Spur anlegen oder Noten per Tastatur oder externem MIDI an IN senden. **ARP · Rising · CH05** steuert den Arpeggiator an. Nach dem Entfernen spielen die Akkordspuren das Zielinstrument direkt. Fehlt das Ziel, bleiben sie bis zur Zuweisung stumm.

Eigenständige Controller behalten ihre Zielkanäle, Arpeggiatoren zeigen Eingang → Ausgang. Mit **Instrument zuweisen** lässt sich die ganze Gruppe erneut verbinden oder ein spielbares Instrument hinzufügen. Auf eigenständigen Spuren lässt sich über das Kanalfeld weiterhin ein Klang nach Kategorie auswählen.

### Automation, Mute und Solo

Wähle **Controller-Spuren hinzufügen** im Instrumentenkopf oder im Inspektor einer Einzelspur. Wähle zugeordnete Regler oder feste midictrl-CCs. Beginne mit leeren Spuren, vier Schlägen oder einem gewählten Clip. Für reine midictrl-Spuren ist der MIDI-Startwert einstellbar (0–127). Automation zeigt oder verbirgt die Spuren. Solo lässt die Automation des Instruments mitlaufen, solange sie nicht stummgeschaltet ist.

Spur-Stumm/Solo ist temporär, unabhängig vom Mischpult und wird nicht mit der Performance gespeichert.

## Clips verschieben und kürzen

Den Clip-Kopf ziehen, um sein Fenster zu verschieben; die Ränder ziehen, um es zu beschneiden. Halte den rechten Griff nahe am rechten Rand der Zeitleiste, um den Song zu verlängern. Beim Verschieben eines ganzen Clips kannst du ihn nahe am linken oder rechten Rand der Zeitleiste halten, um in diese Richtung zu scrollen. Ziehe den Zeiger weiter über den jeweiligen Rand hinaus, um von einem auf bis zu zehn Takte pro Sekunde zu beschleunigen.

Schmale Clips lassen sich an jeder Stelle als Ganzes verschieben. Zoome hinein, um die Griffe an den Rändern und die Schaltflächen **+** und **↕** einzublenden. Mit der Tabulatortaste erreichst du auch ausgeblendete Bedienelemente.

Kürzen blendet Inhalte aus. Beim Verlängern werden vorhandene Platzierungen wieder hörbar, danach folgt Stille.

### Zoom und Raster

Über Spuren und Instrumentenköpfen scrollst du mit dem Mausrad nach oben oder unten. Über dem Zeitlineal zoomst du mit dem Mausrad hinein oder heraus. Im gesamten Spurfenster kannst du mit zwei Fingern auf dem Trackpad oder mit **Strg** und Mausrad zoomen. Das gilt auch bei aktivierter Option **Abspielposition folgen**. Der Schlag unter dem Mauszeiger bleibt an seiner Position, über der Namensspalte der erste sichtbare Schlag. Der Zoomregler zoomt um die Mitte des sichtbaren Zeitbereichs.

Lineal und Spuren teilen Unterteilungen, Schläge, Takte und Viertaktmarken. Beim Herauszoomen werden größere Abstände sichtbar. Eine aufgeklappte Spur mit anderem Takt oder Tempoverhältnis zeigt zusätzlich ihr eigenes Raster.

Auf einer Score-Spur mit **Singer** steht jedes Wort unter den Noten am Einsatz seiner ersten Silbe. Zoome hinein oder bewege den Mauszeiger über **...**, um den Text zu lesen.

## Clips auswählen, kopieren und teilen

Klicke auf den Clip-Kopf, um das ganze Fenster auszuwählen. Ein Rechtsklick im Fenster öffnet **Clip duplizieren** und **Clip löschen**. Die Kopie kommt in die nächste passende Lücke derselben Spur. Klicke auf ein Pattern oder eine Gruppe, um den Inhalt auszuwählen. Ein Rechtsklick im markierten Bereich behält die Auswahl bei.

Wähle per Rechtsklick auf den Clip-Kopf eine **Clip-Farbe** und dann **Farbe anwenden**. Der Clip-Hintergrund wird leicht getönt. Pattern und Gruppen behalten ihre Farben.

### Spurübergreifend kopieren

Ziehe einen einzelnen Clip am Kopf auf eine freie Stelle einer anderen Spur desselben Sequenzertyps. Wenn du senkrecht ziehst, bleibt der Startschlag erhalten. Ein roter Rahmen zeigt ein gesperrtes Ziel. Einmal Rückgängig bringt den Clip auf seine ursprüngliche Spur zurück. Halte vor dem Ziehen des Clip-Kopfs die **Wahltaste** (Mac) oder **Alt** (Windows/Linux) gedrückt, um den Clip an eine freie Stelle zu kopieren. Auf derselben Spur bleiben die Pattern verknüpft. Auf einer anderen kompatiblen Spur sind die Pattern unabhängig und erklingen mit deren Instrument.

### Eine Auswahl bearbeiten

Ziehe auf dem Hintergrund des Arrangers ein Auswahlrechteck über mehrere Spuren. Du kannst in der Kopfzeile eines Instruments oder unter der letzten Spur beginnen. Halte den Mauszeiger beim Auswählen am unteren oder oberen Rand, um zu scrollen. Ziehe einen ausgewählten Clip-Kopf, um alle ausgewählten Clips auf ihren Spuren zu verschieben. Ziehe einen Außenrand, um alle um denselben Betrag zu verlängern oder zu kürzen. Entf oder Rückschritt löscht die Auswahl nach Bestätigung und lässt Lücken. Rückgängig nimmt den gesamten Schritt zurück. Halte beim Ziehen eines ausgewählten Clip-Kopfs die Wahltaste (Mac) oder Alt (Windows/Linux) gedrückt, um die Auswahl auf ihren Spuren zu kopieren. Klicke mit der rechten Maustaste auf die hervorgehobene Abspiellinie, um dort Zeit einzufügen.

Klicke mit Umschalt auf einen weiteren Clip-Kopf derselben Spur. Wähle per Rechtsklick **Clips zusammenführen**. Lücken werden zu Pausen. Wähle für einen einzelnen Clip **Clip teilen…**, ziehe die Schere oder verwende die Pfeiltasten und wähle **Teilen** oder **Abbrechen**. Jeder bestätigte Schritt lässt sich rückgängig machen.

Klicke mit der rechten Maustaste auf zwei oder mehr ausgewählte Clips und wähle **Clips gruppieren**. Ziehe die Beschriftung **Clip Group**, um die Gruppe zeitlich zu verschieben. Ziehe sie mit gedrückter Wahl-/Alt-Taste, um die Gruppe zu kopieren. Am eigenen Namen lässt sich ein Clip einzeln verschieben. Der Stift benennt die Gruppe um. Ihr Kontextmenü bietet **Clipgruppe auflösen** und **Clips kopieren**. Vollständig kopierte Gruppen bleiben auch beim Einfügen in andere Versionen erhalten. Ein Clip kann mehreren benannten Gruppen angehören. Zeige auf eine Beschriftung oder fokussiere sie per Tastatur, um die Mitglieder hervorzuheben. Jeder Rahmen folgt den gemeinsam genutzten Clips. Eingeklappte Automationsspuren erscheinen in der Instrumentenzeile. Beim Kopieren eines Zeitbereichs bleiben alle Gruppen erhalten, deren Clips vollständig in den gewählten Spuren und im Zeitbereich liegen.

Falls sich die Gruppe wegen einer Überlappung nicht kopieren lässt, zeigt die Meldung den betroffenen Clip und die Überlappung in Master-Schlägen an. Blende bei Bedarf die **Automation** ein. Wähle den Clipkopf, um die **Länge** im Inspektor anzupassen.

## Abschnitte kopieren und einfügen

${songMaterialsHelp.german}

Wähle per Rechtsklick auf die markierten Clip-Köpfe **Clips kopieren** oder im Versionsverlauf **Clips durchsuchen**. Markiere unter **Clip-Gruppen** einen Namen, um alle zugehörigen Clips auszuwählen. Ziehe einen Bereich auf dem Zeitlineal auf und klicke mit der rechten Maustaste in die Markierung. Wähle **Abschnitt kopieren** oder **Zeit schließen** für alle Spuren oder eine Spur.

Setze den Abspielkopf an die Zielposition. Zum Einfügen öffnest du sein Menü per Rechtsklick auf die Linie oder per Klick auf den Griff. **Clips einfügen** nutzt freien Platz. Verschieben und Überschreiben betreffen die gesamte kopierte Zeitspanne. Auf der ursprünglichen Spur können Pattern verknüpft bleiben. Kopien aus einer Version teilen Pattern innerhalb des eingefügten Materials. Wähle bei **Zielspur** eine kompatible Spur und bestätige die Änderung mit **Anwenden** im Arranger.

Abschnittsänderungen gehören zum aktuellen Entwurf. Die letzten 25 gespeicherten Bearbeitungen bleiben nach dem Laden verfügbar.

## Anwenden und rückgängig machen

Bei ausstehenden Änderungen erhält die Bearbeitungsleiste im Arranger einen bernsteinfarbenen Rahmen. Sobald du die Änderungen anwenden kannst, leuchtet **Anwenden** in derselben Farbe. Ein Plus kennzeichnet neue Clips, eine Schraffur die frühere Position. Die Änderungsübersicht nennt auch verknüpfte Verwendungen außerhalb des sichtbaren Bereichs. Die Wiedergabe berücksichtigt alle Spuren. Beim Schließen des Editors bleiben die Änderungen erhalten.

**Rückgängig** und **Wiederholen** gelten für einzelne Bearbeitungsschritte. **Anwenden** übernimmt sie gemeinsam als einen Schritt. **Abbrechen** stellt das gespeicherte Arrangement an der aktuellen Abspielposition wieder her. Performance-Speicherung, Autosave und Export verwenden das übernommene Arrangement.

Neu, Laden und Importieren fragen vor dem Ersetzen eines Entwurfs nach.

## Patterns und Variationen

Öffne neben dem Spurnamen **⋮ → Patterns verwalten**. **Einsätze** zählt auch Wiederholungen. Gekürzte Clips, gespeicherte Gruppen und offene Änderungen können ein Pattern selbst bei null Einsätzen schützen. Wähle **Nur ungenutzte**, dann **Auswahl löschen** oder **Alle ungenutzten löschen**. Bestätige und wähle **Anwenden**. **Rückgängig** stellt alle gelöschten Patterns zusammen wieder her.

Jeder melodische Sequencer hat eine Stimme für Tonleiter und Modus eines neuen Patterns. Dafür zählt die häufigste Kombination seiner in Clips verwendeten Patterns. Jedes Pattern zählt dabei nur einmal. Bei Gleichstand oder ohne platzierte Patterns enthält sich der Sequencer. Gibt es im Song keinen eindeutigen Sieger, gilt C-Dur (Ionisch).

Klicke mit der rechten Maustaste auf ein Pattern, eine Gruppe oder eine Supergruppe und wähle **Stummschalten**. Graue Streifen markieren den stummen Abschnitt. Der Zeitablauf bleibt gleich. Klappe die Spur auf und wähle am selben Element **Stummschaltung aufheben**. Einzeln stummgeschaltete Elemente bleiben stumm. Mit **Anwenden** übernimmst du die Änderung.

Ziehe den Wiederholungsgriff oder gib unter **Wiederholen…** die Gesamtzahl der Platzierungen ein. **Bis zum Clipende füllen** schneidet die letzte Platzierung bei Bedarf ab. Wähle mehrere Platzierungen mit Umschalt und erstelle mit **Variation für Auswahl erstellen** eine gemeinsame Variation. **Gruppe** fasst benachbarte Patterns oder Gruppen zusammen.

↔ kennzeichnet verknüpften Inhalt. Ein ausgewähltes Vorkommen hebt seine Verknüpfungen hervor, ohne sie zum Verschieben oder Löschen auszuwählen. Zähler enthalten angeordnete Wiederholungen und nicht sichtbare Clips; ungenutzte Verweise und Spurzyklen werden separat angezeigt. Auswahlleiste und Kontextmenü bieten dieselben Bearbeitungsaktionen.

### Verknüpfte Vorkommen bearbeiten

Ein Doppelklick auf ein Pattern bearbeitet seine verknüpften Vorkommen. Die Anzahl steht im Editor. Erstelle für eine einzelne Platzierung eine lokale Variation. Für einen kopierten Abschnitt wähle im Menü der Clipköpfe oder der benannten Clipgruppe **Ausgewählte Clips unabhängig machen**.

**Hier eine Variante erstellen** gibt diesem Vorkommen eine eigene Definition. Du kannst sie mit identischem Inhalt sofort speichern. Rückgängig stellt die Verknüpfung wieder her. Das gilt auch für Gruppen und Supergruppen. Öffne **Verknüpfter Inhalt** in der Musterleiste, um beide Optionen zu sehen. Beim Wechsel bleiben deine Änderungen erhalten. **Entwurf abspielen** hört vor. Anwenden verwendet den gewählten Umfang ohne erneute Abfrage. Eine lokale Schleifenvariante teilt den Clip in Fenster davor, bearbeitet und danach.

Die erste direkte Strukturaktion wartet bei gemeinsam genutzten Definitionen auf die Umfangswahl.

### Umbenennen und umsortieren

Klicke mit der rechten Maustaste auf ein Pattern, wähle **Pattern umbenennen**, ändere den **Patternnamen** und speichere. Wähle den Clipkopf, um den Clip im Inspektor umzubenennen. Wähle ein Pattern, eine Gruppe oder eine Supergruppe und klicke auf den Stift, um alle verknüpften Vorkommen umzubenennen. Für einen eigenen Namen an einer Stelle erstelle zuerst eine Variation. Mit den Verschiebebefehlen bewegst du die Auswahl um eine Position oder ans Ende eines Ziels. **Spur nach oben** und **Spur nach unten** ändern die Reihenfolge der Spuren. Um eine Spur mit ihren Clips zu entfernen, klicke unter der Trennlinie auf die Schaltfläche zum Entfernen und bestätige den Spurnamen.

### Transponieren und ersetzen

Klicke auf die Transpositionsschaltfläche, um nur dieses Vorkommen zu ändern. Beim Wechsel zwischen Halbtönen und diatonischen Schritten bleibt die Zahl erhalten. **Zurücksetzen** löscht den Versatz dieser Ebene. Das Pattern zeigt die Summe am Grundton in Stufen, bei skalenfremdem Ziel in Halbtönen. **Σ** schließt übergeordnete Gruppen ein. Die Wiedergabe behält die eingegebenen Intervalle bei.

Klicke mit der rechten Maustaste auf die Transpositionsschaltfläche bei einem Melodie- oder Score-Pattern. **Transposition anwenden** schreibt die klingenden Tonhöhen in ein eigenständiges Pattern mit einem trans-Zusatz im Namen. Über **Ersetzen durch…** im Kontextmenü eines Patterns, einer Gruppe oder einer Supergruppe kannst du einen passenden Inhalt derselben Spur und Länge wählen.`,
  french: `## Créer une piste et un clip

Un clip détermine où une phrase est jouée sur la ligne de temps. Ses motifs contiennent la musique. Un même motif peut servir dans plusieurs clips.

1. Sous la timeline, choisissez **Ajouter une piste…**, le type et la destination. Confirmez avec **Ajouter une piste** pour créer le premier clip. Dans un groupe d’instruments, cette commande crée une piste vide pour cet instrument.
2. Cliquez sur le nom de la piste pour la déplier. Cliquez sur le crayon à côté du nom pour renommer la piste. Une discrète bande cyan marque la piste dépliée sur toute la chronologie.
3. Double-cliquez dans une zone vide de la chronologie ou utilisez le **+** de la piste pour créer un clip vide de quatre temps ; son **+** interne ajoute motifs, groupes, supergroupes ou silences.

## Pistes et instruments

Moteur arrêté, choisissez **Ajouter une piste** sur un instrument pour superposer des clips mélodiques, de partition, de batterie ou de contrôleur. Réglez le **CC** de la piste Contrôleur selon l’effet inséré. La piste suit les changements de canal MIDI de l’instrument et émet uniquement sur ce canal. Chaque piste possède son éditeur et ses commandes Muet et Solo. Glissez un clip vers une piste compatible de cet instrument ou d’un autre. Annuler restaure une piste supprimée. Faites un clic droit sur l’en-tête et choisissez **Supprimer le groupe d’instruments** pour supprimer ses pistes, clips et automatisations. Si un arpégiateur ou une autre piste utilise l’instrument, il reste dans le rack. Affectez-lui une piste pour réafficher la ligne. Seules les lignes avec des pistes demandent confirmation. Moteur arrêté, **Annuler** restaure la ligne d’instrument ou la piste indépendante supprimée avec tous ses clips. Le retrait depuis le rack conserve les pistes.

L’en-tête de l’instrument affiche son nom, le canal MIDI commun et **Contrôleurs**. Une ligne sépare les instruments. Sous l’en-tête, les clips de chaque séquenceur figurent sur la même ligne que son nom.

Cliquez sur le nom de l’instrument ou la flèche pour masquer ses pistes. Le trait cyan indique les clips musicaux et le trait violet plus fin indique l’automation. Cliquez sur l’aperçu pour rouvrir l’instrument. **Tout réduire** et **Tout développer** s’appliquent aux groupes d’instruments. Alt/Option + clic sur un nom développe uniquement cet instrument. Pendant un déplacement, maintenez le clip sur un groupe réduit pour l’ouvrir.

### Canaux et affectations

Arrêtez le moteur. **Déplacer vers…** (⇄) à côté de Solo déplace la piste et ses clips vers un autre instrument. **Dissocier l’instrument** rend la piste silencieuse jusqu’à **Assigner un instrument…**. **⋮ → Changer le canal MIDI…** modifie le canal d’entrée MIDI du groupe entier.

Dans l’arrangeur, IN est commun à tous les motifs de l’arpégiateur. Sélectionnez un instrument du rack sous OUT. Cliquez sur **Contrôleurs** à côté de OUT pour régler le son commun à toutes les pistes d’accords. Utilisez **Ajouter une piste d’accords** pour une piste mélodique ou de partition, ou envoyez des notes à IN depuis le clavier ou une source MIDI externe. **ARP · Rising · CH05** alimente l’arpégiateur. Si vous le supprimez, les pistes jouent directement sur l’instrument cible. Sans cible, elles restent silencieuses jusqu’à leur réaffectation.

Les contrôleurs indépendants conservent leurs canaux cibles et les arpégiateurs affichent entrée → sortie. Utilisez **Assigner un instrument** pour reconnecter tout le groupe ou ajouter un instrument jouable. Sur une piste indépendante, le sélecteur de canal permet aussi de choisir un son par catégorie.

### Automation, muet et solo

Choisissez **Ajouter des pistes de contrôleur** dans l’en-tête ou dans l’inspecteur d’une piste indépendante. Sélectionnez les commandes assignées ou les CC fixes de midictrl. Créez des pistes vides, des courbes de quatre temps ou adaptées au clip sélectionné. Pour midictrl seul, réglez la valeur MIDI initiale (0–127). Automation affiche ou masque les pistes. Le solo conserve les courbes de cet instrument sauf si elles sont en sourdine.

Muet/Solo de piste est temporaire, indépendant du mixeur et exclu des performances enregistrées.

## Déplacer et rogner les clips

Glissez l’en-tête d’un clip pour déplacer sa fenêtre et ses bords pour la rogner. Maintenez la poignée droite près du bord droit de la chronologie pour prolonger le morceau. Pour déplacer un clip entier, maintenez-le près du bord gauche ou droit de la chronologie pour la faire défiler dans cette direction. Éloignez le pointeur au-delà du bord pour passer d’une à dix mesures par seconde.

Quand un clip est étroit, saisissez-le à un endroit quelconque pour le déplacer en entier. Zoomez pour afficher les poignées et les boutons **+** et **↕**. La touche Tab permet aussi d’atteindre une commande masquée.

Raccourcir un clip masque son contenu. Le prolonger révèle les placements conservés, puis du silence.

### Zoom et grille

Sur les pistes et les en-têtes des instruments, la molette fait défiler les pistes verticalement. Sur la règle, tournez-la vers le haut pour agrandir ou vers le bas pour réduire. Pour zoomer partout dans la zone des pistes, écartez ou rapprochez deux doigts sur le pavé tactile ou tournez la molette en maintenant **Ctrl**. Ces gestes fonctionnent aussi avec **Suivre la tête de lecture**. Le temps sous le pointeur reste en place. Dans la colonne des noms, le premier temps visible reste fixe. Le curseur de zoom garde le milieu de la zone visible au centre.

La règle et les pistes partagent subdivisions, temps, mesures et accents toutes les quatre mesures. Un zoom arrière espace les repères. Dépliez une piste dont la mesure ou la vitesse diffère pour voir sa grille locale.

Sur une piste de partition reliée à **Singer**, chaque mot apparaît sous les notes au début de sa première syllabe. Zoomez ou survolez les **...** pour lire les mots masqués.

## Sélectionner, copier et scinder les clips

Cliquez sur l’en-tête du clip pour sélectionner toute la fenêtre. Un clic droit dans celle-ci propose **Dupliquer le clip** et **Supprimer le clip**. La copie occupe le prochain espace libre assez grand sur la piste. Cliquez sur un motif ou un groupe pour sélectionner son contenu. Un clic droit dans une plage sélectionnée conserve cette plage.

Faites un clic droit sur l’en-tête du clip, choisissez une **Couleur du clip**, puis **Appliquer**. Le fond du clip prend une teinte légère. Les motifs et les groupes conservent leurs couleurs.

### Copier entre pistes

Faites glisser un seul clip par son en-tête vers un espace libre sur une piste du même type de séquenceur. Un déplacement vertical conserve le temps de départ. Un cadre rouge signale une destination impossible. Annuler ramène le clip sur sa piste d’origine en une seule fois. Maintenez **Option** (Mac) ou **Alt** (Windows/Linux) avant de faire glisser l’en-tête pour copier le clip vers un espace libre. Sur la même piste, les motifs restent liés. Sur une autre piste compatible, la copie possède ses propres motifs et utilise l’instrument de destination.

### Modifier une sélection

Tracez un rectangle sur le fond de l’arrangeur pour sélectionner des clips sur plusieurs pistes. Vous pouvez commencer dans l’en-tête d’un instrument ou sous la dernière piste. Gardez le pointeur près du bord inférieur ou supérieur pour faire défiler les pistes pendant la sélection. Faites glisser un en-tête sélectionné pour déplacer tous les clips sélectionnés sur leurs pistes, ou un bord extérieur pour ajuster leur durée de la même valeur. Suppr ou Retour arrière efface la sélection après confirmation et laisse des silences. Annuler rétablit tous les clips en une fois. Maintenez Option (Mac) ou Alt (Windows/Linux) avant de faire glisser un en-tête sélectionné pour copier la sélection sur ses pistes. Faites un clic droit sur la tête de lecture en surbrillance pour insérer du temps à cet endroit.

Avec Maj, cliquez sur un autre en-tête de la même piste. Faites un clic droit sur la sélection et choisissez **Fusionner les clips**. Les intervalles deviennent des silences. Pour un clip, choisissez **Scinder le clip…**, déplacez les ciseaux à la souris ou avec les flèches, puis choisissez **Couper** ou **Annuler**. Chaque modification confirmée peut être annulée.

Sélectionnez au moins deux clips, puis choisissez **Grouper les clips** dans leur menu contextuel. Faites glisser le libellé **Clip Group** pour déplacer le groupe dans le temps. Maintenez Option/Alt pour le copier. Faites glisser le nom d’un clip pour déplacer ce seul membre. Le crayon permet de renommer le groupe. Le menu du libellé propose **Dissocier les clips** et **Copier les clips**. Le collage conserve les groupes entièrement copiés, y compris entre versions. Un clip peut appartenir à plusieurs groupes nommés. Survolez un libellé ou donnez-lui le focus au clavier pour repérer ses membres. Chaque cadre suit les clips partagés. Les pistes d’automation repliées apparaissent sur la ligne de leur instrument. Une copie depuis la règle conserve tout groupe entièrement inclus dans les pistes et la durée sélectionnées.

Si un chevauchement bloque la copie du groupe, le message indique le clip concerné et la durée du chevauchement en temps maîtres. Affichez l’automation si nécessaire. Sélectionnez l’en-tête du clip pour ajuster la **Durée** dans l’inspecteur.

## Copier et coller des sections

${songMaterialsHelp.french}

Ouvrez le menu contextuel des en-têtes sélectionnés et choisissez **Copier les clips**, ou utilisez **Parcourir les clips** dans l’historique du projet. Cochez un nom sous **Groupes de clips** pour sélectionner tous ses clips. Faites glisser le pointeur sur la règle puis faites un clic droit sur la plage sélectionnée. Choisissez **Copier la section** ou **Fermer le temps** pour toutes les pistes ou une seule.

Placez la tête de lecture à destination, puis faites un clic droit sur sa ligne ou cliquez sur sa poignée pour coller. **Coller les clips** utilise l’espace libre. Insérer ou remplacer affecte toute la durée copiée. Les motifs peuvent rester liés sur la piste d’origine. Les clips d’une version partagent leurs motifs entre les copies collées ensemble. Choisissez une **Piste de destination** compatible puis enregistrez dans l’arrangeur.

Les opérations sur les sections rejoignent les modifications en cours. Les 25 dernières opérations enregistrées restent disponibles après rechargement.

## Appliquer et annuler

Un cadre ambré entoure les commandes d’édition de l’arrangeur en cas de modifications en attente. Le bouton **Appliquer** prend un fond ambré dès que vous pouvez appliquer ces modifications. Un plus signale un nouveau clip, les hachures son ancienne position. Ouvrez le récapitulatif pour voir les utilisations liées hors écran. La lecture tient compte de toutes les pistes. Fermer l’éditeur conserve les modifications.

Avant de les appliquer, vous pouvez annuler ou rétablir chaque geste. **Appliquer** valide tout le lot en une seule opération réversible. **Annuler** restaure l’arrangement enregistré à la position de lecture actuelle. La bibliothèque, la sauvegarde automatique et l’export utilisent la version validée.

Nouveau, Charger et Importer demandent confirmation avant de remplacer les modifications en cours.

## Motifs et variations

À côté du nom de la piste, ouvrez **⋮ → Gérer les motifs**. Les **Utilisations** incluent les répétitions. Les clips raccourcis, les groupes enregistrés et les modifications en attente peuvent protéger un motif même à zéro utilisation. Cochez **Inutilisés uniquement**, puis choisissez **Supprimer la sélection** ou **Supprimer tous les inutilisés**. Confirmez et choisissez **Appliquer**. **Annuler** restaure le lot.

Chaque séquenceur mélodique a une voix pour choisir la gamme et le mode du nouveau motif. Il vote pour la combinaison la plus fréquente parmi ses motifs distincts utilisés dans des clips. Il s’abstient en cas d’égalité ou sans motif placé. Si aucune combinaison ne l’emporte dans le morceau, le motif commence en do majeur (ionien).

Faites un clic droit sur un motif, un groupe ou un supergroupe et choisissez **Couper le son**. Des hachures grises indiquent le passage silencieux. Le rythme reste inchangé. Dépliez la piste et choisissez **Rétablir le son** sur le même élément. Les éléments coupés séparément restent muets. Choisissez **Appliquer** pour garder la modification.

Faites glisser la poignée de répétition ou saisissez le nombre total de placements dans **Répéter…**. **Remplir jusqu’à la fin du clip** coupe le dernier placement si nécessaire. Sélectionnez plusieurs placements avec Maj et choisissez **Créer une variation pour la sélection**. Groupez des motifs ou des groupes adjacents avec la même commande.

↔ indique le contenu partagé. Sélectionner une occurrence met ses utilisations liées en évidence sans les sélectionner pour un déplacement ou une suppression. Les compteurs incluent les répétitions placées et les clips hors écran ; les références inutilisées et cycles de piste sont indiqués séparément. La barre de sélection et le menu contextuel proposent les mêmes actions.

### Modifier les occurrences liées

Double-cliquez sur un motif pour modifier ses utilisations liées. Leur nombre figure dans l’éditeur. Créez une variation locale pour un seul placement. Pour détacher une section copiée, choisissez **Rendre les clips sélectionnés indépendants** dans le menu de leurs en-têtes ou du groupe de clips.

Vous pouvez l’enregistrer immédiatement avec un contenu identique. Annuler la modification rétablit le lien. Ce choix vaut aussi pour les groupes et supergroupes. Ouvrez **Contenu partagé** dans la barre du motif pour afficher les deux options. Vos modifications sont conservées quand vous changez de portée. **Écouter le brouillon** permet de l’auditionner. L’enregistrement utilise la portée choisie sans nouvelle question. Une variante locale de boucle sépare le clip en fenêtres avant, modifiée et après.

La première action structurelle directe attend un choix de portée si elle modifie des définitions partagées.

### Renommer et réordonner

Faites un clic droit sur un motif, choisissez **Renommer le motif**, modifiez le **Nom du motif** et enregistrez. Sélectionnez l’en-tête du clip pour le renommer dans l’inspecteur. Sélectionnez un motif, un groupe ou un supergroupe et cliquez sur son crayon pour renommer toutes les occurrences liées. Pour nommer une seule occurrence, créez d’abord une variation. Les commandes de déplacement décalent la sélection d’une place ou la placent à la fin de la destination choisie. **Monter la piste** et **Descendre la piste** changent l’ordre des pistes. Pour retirer une piste et ses clips, utilisez la commande de suppression sous le séparateur et confirmez le nom de la piste.

### Transposer et remplacer

Cliquez sur le bouton de transposition pour modifier uniquement cette occurrence. Le nombre reste le même en passant des demi-tons aux degrés diatoniques. **Réinitialiser** remet ce niveau à zéro. Le motif affiche le total depuis la tonique en degrés si la note appartient à la gamme, sinon en demi-tons. **Σ** inclut les groupes parents. La lecture conserve les intervalles saisis.

Faites un clic droit sur le bouton de transposition dans un motif mélodique ou de partition. **Appliquer la transposition** inscrit les hauteurs entendues dans un motif indépendant dont le nom porte le suffixe trans et le décalage signé. Dans le menu d’un motif, d’un groupe ou d’un supergroupe, **Remplacer par…** propose les contenus compatibles de même durée sur cette piste.`,
  spanish: `## Crear una pista y un clip

Un clip determina dónde suena una frase en la línea de tiempo. Sus patrones contienen la música. Puedes usar el mismo patrón en varios clips.

1. Elige **Añadir pista…** debajo de la línea de tiempo. Elige el tipo y el destino y pulsa **Añadir pista** para crear el primer clip. En un grupo de instrumentos, esta acción crea una pista vacía para ese instrumento.
2. Haz clic en el nombre de la pista para expandirla. Usa el lápiz junto al nombre para cambiarlo. Una tenue franja cian marca la pista expandida a lo largo de toda la línea temporal.
3. Haz doble clic en un espacio vacío de la línea temporal o usa el **+** de la pista para crear un clip vacío de cuatro pulsos; su **+** interno añade patrones, grupos, supergrupos o silencios.

## Pistas e instrumentos

Con el motor detenido, usa **Añadir pista** en el instrumento para superponer clips melódicos, de partitura, de batería y de controlador. Ajusta el **CC** de la pista Controlador para que coincida con el efecto insertado. La pista solo envía mensajes por el canal MIDI del instrumento y sigue sus cambios de canal. Cada pista tiene su propio editor y controles de silencio y solo. Arrastra clips a una pista compatible del mismo instrumento o de otro. Deshacer recupera una pista eliminada. Haz clic derecho en la cabecera y elige **Eliminar grupo de instrumentos** para eliminar sus pistas, clips y automatizaciones. Si un arpegiador u otra pista usa el instrumento, se mantiene en el rack. Asígnale una pista para volver a mostrar la fila. Solo se pide confirmación si hay pistas. Con el motor detenido, **Deshacer** recupera la fila de instrumento o la pista independiente eliminada con todos sus clips. Al retirar el instrumento desde el rack se conservan las pistas.

La cabecera del instrumento muestra su nombre, el canal MIDI compartido y **Controladores**. Una línea separa los instrumentos. Bajo la cabecera, los clips de cada secuenciador aparecen en la misma fila que su nombre.

Haz clic en el nombre del instrumento o en la flecha para ocultar sus pistas. La línea cian muestra los clips musicales y la línea violeta más fina, la automatización. Haz clic en el resumen para volver a abrir el instrumento. **Contraer todo** y **Expandir todo** afectan a los grupos de instrumentos. Usa Alt/Opción + clic en un nombre para expandir solo ese instrumento. Al arrastrar un clip, mantenlo sobre un grupo contraído para abrirlo.

### Canales y asignaciones

Detén el motor. Usa **Mover a…** (⇄) junto a Solo para mover la pista y sus clips a otro instrumento. **Desasignar instrumento** deja la pista en silencio hasta que elijas **Asignar instrumento…**. **⋮ → Cambiar canal MIDI…** cambia el canal de entrada MIDI de todo el grupo.

En el arreglador, IN se aplica a todos los patrones del arpegiador. Elige un instrumento del rack en OUT. Pulsa **Controladores** junto a OUT para ajustar el sonido compartido por todas las pistas de acordes. Usa **Añadir pista de acordes** para crear una pista melódica o de partitura, o envía notas a IN desde el teclado o MIDI externo. **ARP · Rising · CH05** alimenta el arpegiador. Al eliminarlo, las pistas tocan directamente el instrumento de destino. Si falta el destino, permanecen en silencio hasta que se reasignen.

Los controladores independientes conservan sus canales de destino y los arpegiadores muestran entrada → salida. Usa **Asignar instrumento** para volver a conectar todo el grupo o añadir un instrumento. En las pistas independientes puedes elegir un sonido por categoría desde el selector de canal.

### Automatización, silencio y solo

Elige **Añadir pistas de controlador** en la cabecera o el inspector de una pista independiente. Selecciona controles asignados o CC fijos de midictrl. Crea pistas vacías, curvas de cuatro pulsos o ajustadas al clip seleccionado. Para midictrl solo, indica el valor MIDI inicial (0–127). Automatización muestra u oculta las pistas. Solo mantiene activas las curvas del instrumento salvo que las silencies.

Silencio/Solo de pista es temporal, independiente del mezclador y no se guarda con la interpretación.

## Mover y recortar clips

Arrastra la cabecera de un clip para mover su ventana y sus bordes para recortarla. Mantén el tirador derecho cerca del borde derecho de la línea de tiempo para prolongar la canción. Al mover un clip entero, mantenlo cerca del borde izquierdo o derecho de la línea de tiempo para desplazarte en esa dirección. Aleja el puntero más allá del borde para acelerar de uno a diez compases por segundo.

Cuando un clip se ve estrecho, arrástralo desde cualquier punto para moverlo entero. Acerca el zoom para mostrar los tiradores y los botones **+** y **↕**. También puedes pulsar Tab para acceder a un control oculto.

Acortar el clip oculta su contenido. Ampliarlo revela las colocaciones conservadas y después deja silencio.

### Zoom y cuadrícula

Sobre las pistas o las cabeceras de instrumentos, la rueda desplaza las pistas en vertical. Sobre la regla, gírala hacia arriba para acercar o hacia abajo para alejar. Para cambiar el zoom en toda el área de pistas, separa o junta dos dedos sobre el panel táctil o mantén pulsada la tecla **Ctrl** y gira la rueda. También funciona con **Seguir el cabezal de reproducción** activado. El pulso permanece bajo el puntero. En la columna de nombres, el primer pulso visible permanece en su sitio. El control de zoom mantiene centrado el punto medio de la zona visible.

La regla y las pistas comparten subdivisiones, pulsos, compases y acentos cada cuatro compases. Al alejar la vista, aumenta la distancia musical entre las marcas. Expande una pista con otro compás o velocidad para ver su cuadrícula local.

En una pista de partitura conectada a **Singer**, cada palabra aparece bajo las notas donde empieza su primera sílaba. Acerca el zoom o coloca el puntero sobre **...** para leer las palabras ocultas.

## Seleccionar, copiar y dividir clips

Haz clic en la cabecera del clip para seleccionar toda la ventana. Un clic derecho dentro de ella ofrece **Duplicar clip** y **Eliminar clip**. La copia ocupa el siguiente hueco suficiente en la misma pista. Haz clic en un patrón o grupo para seleccionar su contenido. Un clic derecho dentro de un rango seleccionado conserva el rango.

Haz clic derecho en la cabecera, elige un **Color del clip** y pulsa **Aplicar color**. El fondo del clip toma un tono suave. Los patrones y grupos conservan sus colores.

### Copiar entre pistas

Arrastra un solo clip por su cabecera a un espacio libre en otra pista del mismo tipo de secuenciador. Un arrastre vertical conserva el pulso inicial. Un contorno rojo indica que no se puede soltar el clip ahí. Deshacer lo devuelve a su pista original en un solo paso. Mantén pulsada **Opción** (Mac) o **Alt** (Windows/Linux) antes de arrastrar la cabecera para copiar el clip a un espacio libre. En la misma pista, los patrones siguen vinculados. En otra pista compatible, la copia tiene patrones independientes y usa el instrumento de destino.

### Editar una selección

Arrastra sobre el fondo del arreglador para seleccionar clips en varias pistas. Puedes empezar en la cabecera de un instrumento o debajo de la última pista. Mantén el puntero junto al borde inferior o superior para desplazarte mientras seleccionas. Arrastra una cabecera seleccionada para mover todos los clips seleccionados en sus pistas, o un borde exterior para ajustar sus duraciones por igual. Supr o Retroceso elimina la selección tras confirmarla y deja huecos. Deshacer revierte toda la operación. Mantén pulsada Opción (Mac) o Alt (Windows/Linux) antes de arrastrar una cabecera seleccionada para copiar la selección en sus pistas. Haz clic derecho en el cursor de reproducción resaltado para insertar tiempo en ese punto.

Con Mayús, haz clic en otra cabecera de la misma pista. Haz clic derecho en la selección y elige **Fusionar clips**. Los huecos se convierten en silencios. Para un clip, elige **Dividir clip…**, mueve las tijeras con el ratón o las flechas y elige **Cortar** o **Cancelar**. Puedes deshacer cada edición confirmada.

Selecciona al menos dos clips y elige **Agrupar clips** en su menú contextual. Arrastra la etiqueta **Clip Group** para mover el grupo en el tiempo. Mantén Opción/Alt al arrastrar para copiarlo. Arrastra el nombre de un clip para mover solo ese miembro. Usa el lápiz para cambiar el nombre del grupo. El menú de la etiqueta ofrece **Desagrupar clips** y **Copiar clips**. Al pegar se conservan los grupos copiados completos, incluso entre versiones. Un clip puede pertenecer a varios grupos con nombre. Sitúa el puntero sobre una etiqueta o dale el foco con el teclado para resaltar sus miembros. Cada contorno sigue los clips compartidos. Las pistas de automatización plegadas se representan en la fila de su instrumento. Al copiar desde la regla se conserva cada grupo incluido por completo en las pistas y el intervalo seleccionados.

Si un solapamiento impide copiar el grupo, el mensaje indica el clip afectado y la duración del solapamiento en pulsos maestros. Muestra la automatización si es necesario. Selecciona la cabecera del clip para ajustar la **Duración** en el Inspector.

## Copiar y pegar secciones

${songMaterialsHelp.spanish}

Haz clic derecho en las cabeceras seleccionadas y elige **Copiar clips**, o abre **Explorar clips** en el historial del proyecto. Marca un nombre en **Grupos de clips** para seleccionar todos sus clips. Arrastra sobre la regla y haz clic derecho en el intervalo resaltado. Elige **Copiar sección** o **Cerrar tiempo** para todas las pistas o una sola.

Sitúa el cursor de reproducción en el destino y haz clic derecho en su línea o pulsa su tirador para pegar. **Pegar clips** usa el espacio libre. Insertar o sobrescribir afecta a todo el intervalo copiado. Los patrones pueden seguir vinculados en la pista original. Los clips de una versión comparten patrones entre las copias pegadas juntas. Elige una **Pista de destino** compatible y guarda el cambio en el arreglador.

Las operaciones con secciones se incorporan a los cambios pendientes. Las últimas 25 operaciones guardadas siguen disponibles al volver a cargar.

## Aplicar y deshacer

Un borde ámbar rodea los controles de edición del arreglador cuando hay cambios pendientes. El botón **Aplicar** adquiere un fondo ámbar cuando puedes aplicar los cambios. Un signo más indica un clip nuevo y el rayado muestra la posición anterior. Abre el resumen para ver los usos vinculados fuera de pantalla. La reproducción incluye los cambios de todas las pistas. Cerrar el editor conserva los cambios.

**Deshacer** y **Rehacer** recorren los gestos individuales. **Aplicar** confirma el conjunto como una sola operación reversible. **Cancelar** restaura el arreglo guardado en la posición de reproducción actual. La biblioteca, el autoguardado y la exportación utilizan el arreglo confirmado.

Nuevo, Cargar e Importar piden confirmación antes de sustituir los cambios pendientes.

## Patrones y variaciones

Junto al nombre de la pista, abre **⋮ → Gestionar patrones**. Los **Usos** incluyen repeticiones. Los clips recortados, los grupos guardados y las ediciones pendientes pueden proteger un patrón incluso con cero usos. Marca **Solo sin usar** y elige **Eliminar selección** o **Eliminar todos los no usados**. Confirma y pulsa **Aplicar**. **Deshacer** restaura el lote completo.

Cada secuenciador melódico tiene un voto para elegir la escala y el modo del nuevo patrón. Vota por la combinación más frecuente entre sus patrones distintos usados en clips. Si hay empate o no tiene patrones colocados, se abstiene. Si no hay un ganador claro en la canción, se usa do mayor (jónico).

Haz clic derecho en un patrón, grupo o supergrupo y elige **Silenciar**. Las franjas grises indican el pasaje silenciado. El resto de la música sigue en su sitio. Despliega la pista y elige **Activar sonido** en el mismo elemento. Los elementos silenciados por separado siguen en silencio. Pulsa **Aplicar** para conservar el cambio.

Arrastra el control de repetición o introduce el número total de colocaciones en **Repetir…**. **Rellenar hasta el final del clip** recorta la última colocación si es necesario. Selecciona varias con Mayús y elige **Crear variación de la selección**. La misma acción de agrupación combina patrones o grupos adyacentes.

↔ indica contenido compartido. Seleccionar una aparición resalta sus usos vinculados sin seleccionarlos para moverlos o eliminarlos. Los contadores incluyen repeticiones colocadas y clips fuera de pantalla; las referencias sin usar y los ciclos de pista aparecen por separado. La barra de selección y el menú contextual ofrecen las mismas acciones.

### Editar apariciones vinculadas

Haz doble clic en un patrón para editar sus usos vinculados. El editor muestra cuántos hay. Crea una variación local para una sola colocación. Para independizar una sección copiada, elige **Independizar los clips seleccionados** en el menú de las cabeceras o del grupo de clips.

Puedes guardarla de inmediato con el mismo contenido. Deshacer restablece el vínculo. Lo mismo se aplica a los grupos y supergrupos. Abre **Contenido compartido** en la barra del patrón para ver ambas opciones. Al cambiar el alcance se conservan tus cambios. **Reproducir edición** permite escuchar el borrador. Aplicar utiliza el alcance elegido sin volver a preguntar. Una variación local de bucle separa el clip en ventanas anterior, editada y posterior.

La primera acción estructural directa espera un alcance si modifica definiciones compartidas.

### Renombrar y reordenar

Haz clic derecho en un patrón, elige **Renombrar patrón**, edita el **Nombre del patrón** y guarda. Selecciona la cabecera del clip para renombrarlo en el Inspector. Selecciona un patrón, grupo o supergrupo y pulsa su lápiz para renombrar todas las apariciones vinculadas. Para dar un nombre propio a una sola aparición, crea primero una variación. Usa los controles de movimiento para adelantar o retrasar la selección un puesto o moverla al final del destino elegido. **Subir pista** y **Bajar pista** cambian el orden de las pistas. Para quitar una pista y sus clips, usa el botón de eliminación bajo la línea divisoria y confirma el nombre de la pista.

### Transportar y reemplazar

Pulsa el botón de transposición para cambiar solo esa aparición. Cambiar entre semitonos y pasos diatónicos conserva el número. **Restablecer** pone este nivel a cero. El patrón muestra el total desde la tónica en grados si la nota pertenece a la escala y en semitonos si queda fuera. **Σ** incluye los grupos superiores. La reproducción conserva los intervalos introducidos.

Haz clic derecho en el botón de transposición en un patrón melódico o de partitura. **Aplicar transposición** escribe las alturas que suenan en un patrón independiente con el sufijo trans y el desplazamiento con signo. En el menú de un patrón, grupo o supergrupo, **Reemplazar por…** muestra contenido compatible de la misma duración en esa pista.`
};
