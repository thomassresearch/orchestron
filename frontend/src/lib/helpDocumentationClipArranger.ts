import type { GuiLanguage } from "../types";

/** The clip workflow has its own entry point; legacy pad arrangements keep their help. */
export const clipArrangerHelp: Record<GuiLanguage, string> = {
  english: `## Create a track and clip

A clip sets where a phrase plays on the timeline. Its patterns hold the music. You can reuse a pattern in several clips.

1. Choose **Add track** for a Melodic, Score, Drummer, Controller or Arpeggiator lane. The **Add track** control sits below the lanes. The new track focuses its channel and its editor stays closed.
2. Click the track name to expand it. Use the pencil beside the track name to rename it. A faint cyan band marks the expanded track across the timeline.
3. Double-click empty timeline space or use the track **+** to create an empty four-beat clip; its inline **+** adds patterns, groups, supergroups or rests.

## Tracks and instruments

With the engine stopped, use **Add lane** on an instrument to layer Melodic, Score and Drummer clips. Each lane has its own editor, Mute and Solo. Drag clips to a compatible lane on either instrument. Undo restores a deleted child lane. Removing the instrument keeps its lanes silent until you reassign them.

The instrument header shows its name, shared MIDI channel and **Controllers**. A divider marks each instrument. Each sequencer’s clips line up with its name on the row below the header.

### Channels and assignments

The channel menu shows the instrument name beside each occupied channel. Stop the engine to choose a free channel for all its lanes.

Standalone controllers retain their target channels and arpeggiators show input → output. Use **Assign instrument** to reconnect an unassigned group. Its menu can also add a playable instrument. On standalone tracks, the channel badge still lets you choose a sound by category.

### Automation, mute and solo

Open **Automation** to see one timeline per mapped CC. Double-click to create a four-beat curve, or select a musical clip and choose **Generate for selected clip**. Solo keeps that instrument’s curves playing unless you mute them.

Lane Mute/Solo is temporary, independent of Mixer Mute/Solo, and excluded from saved performances.

## Move and trim clips

Drag a clip header to move its window and its edges to trim it. Hold the right trim handle near the right edge of the timeline to extend the song. When moving a whole clip, hold it near either timeline edge to scroll in that direction. Scrolling speeds up toward the edge, up to one measure per second.

When a clip looks narrow, drag anywhere on it to move the whole window. Zoom in to show its trim handles and the **+** and **↕** buttons. You can also press Tab to reach a hidden control.

Start, length and source offset use master beats. **Once** plays content once, then leaves silence; **Loop** repeats it inside the fixed window. Trimming retains hidden content. **Fit clip to content** explicitly changes the window. Moving or deleting a clip leaves other clips in place; clips on the same lane cannot overlap.

### Zoom and grid

Zoom anywhere in the track window, including instrument headers. Over the fixed name column, the leftmost visible beat stays in place. Pinch the trackpad on Mac or turn the mouse wheel on Windows or Linux to zoom around that beat. The **Zoom** slider keeps the middle of the visible timeline centered.

The ruler and tracks share subdivisions, beats, bars and four-bar accents. Zoom out for longer intervals. Expand a track to see its own meter and speed when its timing differs.

## Select, copy and split clips

Click the clip header to select the whole window. Right-click anywhere inside it for **Duplicate clip** or **Delete clip**. Duplicate uses the next gap that fits on the same track. Click a pattern or group to select its contents. Right-click within a selected range to keep the range.

Right-click a clip header, pick a **Clip colour** and choose **Apply colour**. The clip background takes a light tint. Patterns and groups keep their own colours.

### Copy between tracks

Drag a single clip header onto free space on another track of the same sequencer type. Drag straight up or down to keep the start beat. The destination outline turns red if the drop is blocked. One Undo returns the clip to its original track. Hold **Option** (Mac) or **Alt** (Windows/Linux) before dragging a header to copy the clip into free space. Copies on the same track share patterns. Copies on another compatible track have independent patterns and use its instrument.

### Work with a selection

Drag on the arranger background to select clips across tracks. You can start in an instrument header row or below the last track. Hold the pointer near the bottom or top edge to scroll while selecting. Drag a selected header to move all selected clips on their tracks, or drag an outer edge to resize them by the same amount. Press Delete or Backspace and confirm to remove the selected clips and leave gaps. Undo reverses the whole gesture. Hold Option (Mac) or Alt (Windows/Linux) before dragging a selected header to copy the selection on its tracks. Right-click the highlighted playhead to insert time at that beat.

Shift-click another clip header on the same track, then right-click a selected header and choose **Merge clips**. Gaps become rests. For one clip, choose **Split clip…**, drag the scissors or press Left/Right, then choose **Cut** or **Cancel**. Each confirmed edit supports Undo.

Right-click two or more selected windows and choose **Group clips**. Drag the **Clip Group** label to move the group in time. Option/Alt-drag copies it. Drag an individual clip name to move just that member. Use the pencil to rename the group. Right-click its label for **Ungroup clips** or **Copy clips**. Whole-clip pastes preserve complete groups, including between versions. A clip can belong to several named groups. Hover or focus a label to highlight its members. Each outline follows its shared clips. Collapsed automation uses its instrument row. Ruler copies also preserve each group fully inside the selected tracks and time span.

## Copy and paste sections

Right-click selected clip headers and choose **Copy clips**, or choose **Browse clips** beside a checkpoint in Project history. Check a name under **Clip groups** to select all its members. To copy a time range, drag across the ruler and right-click the highlight. Choose **Copy section** or **Close time** for all tracks or one track.

Set the playhead at the destination and right-click its line or click its handle to paste. **Paste clips** uses free space. Insert and overwrite affect the whole copied span. Copies on the original track can stay linked. Checkpoint copies share patterns within the pasted material. Use **Destination track** to choose a compatible track, then arranger **Save** to keep the edit.

Section operations join the pending arrangement edits. The last 25 saved edits are available after reloading.

## Save and undo edits

Pending edits give the arranger’s edit controls an amber border. **Save** fills with amber when you can commit the edits. A plus marks a new clip and hatching marks a former position. Open the change count to see affected clips, including linked uses. Arrange Play previews the batch across tracks. Close the editor to continue elsewhere.

**Undo** and **Redo** step through gestures. **Save** commits them together, so one Undo restores the previous arrangement. **Cancel** restores it at the current playhead. Save Performance, autosave and export use the committed arrangement.

New, Load and Import ask before replacing pending work.

## Patterns and variations

Select a pattern, group or supergroup and choose **Once** or **Loop** under its name in the Inspector. A looped final item fills the remaining time in its clip part. A following item or explicit rest keeps its start beat. Only generated repeats show ↻. Click ↕ on the original or a repeat to transpose that occurrence.

Loop repetitions use a lighter fill and ↻; ↔ marks shared content. Selecting one occurrence highlights its linked uses without selecting them for moving or deleting. Counts include arranged repetitions and off-screen clips; unused references and repeating lane cycles are shown separately. The selection toolbar and context menu offer the same editing actions.

### Edit linked occurrences

Double-click a pattern, group or supergroup, or focus its name and press Enter. The original loop pass opens its linked definition directly. On a later pass, choose **Edit linked** to update every use or **Create variation here** to give this occurrence its own definition.

You can save it immediately with identical content. Undo restores the linked occurrence. The editor keeps the scope visible; **Change scope** preserves your edits. **Play edit** auditions the draft. Save uses the chosen scope without asking again. A local loop variation splits the clip into before, edited and after windows.

The first direct structural action waits for a scope choice when it changes shared definitions.

### Rename and reorder

Right-click a pattern and choose **Rename pattern**, edit **Pattern name** and save. Select the clip header to rename the clip in the Inspector. Select content to rename it, move it one place earlier or later, or move it to the end of a destination. **Move track up** and **Move track down** reorder whole tracks. To remove a track and its clips, choose the removal button below the divider and confirm the track name.

### Transpose and replace

Use **↕** to transpose patterns, groups or supergroups without changing their notes. Shared repetition settings and local placement offsets can combine; review the scope before saving. Ungrouping one repetition keeps each child’s sounding pitch. The ↕ badge shows the inspector’s effective offset.

Right-click **↕** on a melodic or Score pattern and choose **Apply transposition** to write its sounding pitches into an independent pattern with a signed trans suffix. Right-click a pattern, group or supergroup and choose **Replace with…** to use compatible content of the same length from that track.`,
  german: `## Spur und Clip anlegen

Ein Clip legt fest, wo eine Phrase auf der Zeitleiste erklingt. Seine Patterns enthalten die Musik. Dasselbe Pattern kann in mehreren Clips vorkommen.

1. Mit **Spur hinzufügen** eine Melodie-, Score-, Drummer-, Controller- oder Arpeggiator-Spur erstellen. Das **+** unter den Spuren setzt den Fokus auf den Kanal der neuen Spur. Der Editor bleibt geschlossen.
2. Klicke auf den Spurnamen, um die Spur aufzuklappen. Mit dem Stift neben dem Spurnamen kannst du die Spur umbenennen. Ein dezenter türkisfarbener Streifen markiert die aufgeklappte Spur über die gesamte Zeitleiste.
3. Ein Doppelklick auf freie Zeitleistenfläche oder das **+** der Spur erstellt einen leeren Clip mit vier Schlägen; sein internes **+** fügt Patterns, Gruppen, Supergruppen oder Pausen hinzu.

## Spuren und Instrumente

Bei gestoppter Audio-Engine kannst du über **Spur hinzufügen** am Instrument Melodie-, Score- und Schlagzeugspuren übereinanderlegen. Jede Spur hat einen eigenen Editor, Mute und Solo. Ziehe Clips auf eine passende Spur desselben oder eines anderen Instruments. Rückgängig stellt gelöschte Unterspuren wieder her. Nach Entfernen des Instruments bleiben sie bis zur Neuzuweisung stumm.

Der Instrumentenkopf zeigt Namen, gemeinsamen MIDI-Kanal und **Regler**. Eine Trennlinie markiert jedes Instrument. Darunter stehen die Clips jedes Sequenzers in der Zeile seines Namens.

### Kanäle und Zuweisungen

Im Kanalmenü steht neben jedem belegten Kanal der Instrumentenname. Bei gestoppter Engine lässt sich ein freier Kanal für alle Spuren wählen.

Eigenständige Controller behalten ihre Zielkanäle, Arpeggiatoren zeigen Eingang → Ausgang. Mit **Instrument zuweisen** lässt sich die ganze Gruppe erneut verbinden oder ein spielbares Instrument hinzufügen. Auf eigenständigen Spuren lässt sich über das Kanalfeld weiterhin ein Klang nach Kategorie auswählen.

### Automation, Mute und Solo

**Automation** öffnet eine Zeitleiste pro zugeordneter CC. Ein Doppelklick erzeugt eine Kurve über vier Schläge. Für die Länge eines Musikclips wähle den Clip und **Für gewählten Clip erzeugen**. Solo lässt die Automation des Instruments mitlaufen, solange sie nicht stummgeschaltet ist.

Spur-Stumm/Solo ist temporär, unabhängig vom Mischpult und wird nicht mit der Performance gespeichert.

## Clips verschieben und kürzen

Den Clip-Kopf ziehen, um sein Fenster zu verschieben; die Ränder ziehen, um es zu beschneiden. Halte den rechten Griff nahe am rechten Rand der Zeitleiste, um den Song zu verlängern. Beim Verschieben eines ganzen Clips kannst du ihn nahe am linken oder rechten Rand der Zeitleiste halten, um in diese Richtung zu scrollen. Je näher der Zeiger am Rand ist, desto schneller scrollt die Zeitleiste, bis zu einem Takt pro Sekunde.

Schmale Clips lassen sich an jeder Stelle als Ganzes verschieben. Zoome hinein, um die Griffe an den Rändern und die Schaltflächen **+** und **↕** einzublenden. Mit der Tabulatortaste erreichst du auch ausgeblendete Bedienelemente.

Start, Länge und Quellversatz verwenden Master-Schläge. **Einmal** spielt den Inhalt einmal und lässt danach Stille; **Schleife** wiederholt ihn im festen Fenster. Beschneiden erhält verborgene Inhalte. **Clip an Inhalt anpassen** ändert das Fenster ausdrücklich. Verschieben oder Löschen lässt andere Clips an ihrer Position; Clips derselben Spur dürfen sich nicht überlappen.

### Zoom und Raster

Du kannst im gesamten Spurfenster zoomen, auch über Instrumentenköpfen. Über der Namensspalte bleibt der erste sichtbare Schlag an seiner Position. Ziehe auf dem Mac zwei Finger auf dem Trackpad auseinander oder zusammen. Unter Windows oder Linux drehe das Mausrad. Der Schlag bleibt beim Zoomen unter dem Mauszeiger. Der Zoomregler zoomt um die Mitte des sichtbaren Zeitbereichs.

Lineal und Spuren teilen Unterteilungen, Schläge, Takte und Viertaktmarken. Beim Herauszoomen werden größere Abstände sichtbar. Eine aufgeklappte Spur mit anderem Takt oder Tempoverhältnis zeigt zusätzlich ihr eigenes Raster.

## Clips auswählen, kopieren und teilen

Klicke auf den Clip-Kopf, um das ganze Fenster auszuwählen. Ein Rechtsklick im Fenster öffnet **Clip duplizieren** und **Clip löschen**. Die Kopie kommt in die nächste passende Lücke derselben Spur. Klicke auf ein Pattern oder eine Gruppe, um den Inhalt auszuwählen. Ein Rechtsklick im markierten Bereich behält die Auswahl bei.

Wähle per Rechtsklick auf den Clip-Kopf eine **Clip-Farbe** und dann **Farbe anwenden**. Der Clip-Hintergrund wird leicht getönt. Pattern und Gruppen behalten ihre Farben.

### Spurübergreifend kopieren

Ziehe einen einzelnen Clip am Kopf auf eine freie Stelle einer anderen Spur desselben Sequenzertyps. Wenn du senkrecht ziehst, bleibt der Startschlag erhalten. Ein roter Rahmen zeigt ein gesperrtes Ziel. Einmal Rückgängig bringt den Clip auf seine ursprüngliche Spur zurück. Halte vor dem Ziehen des Clip-Kopfs die **Wahltaste** (Mac) oder **Alt** (Windows/Linux) gedrückt, um den Clip an eine freie Stelle zu kopieren. Auf derselben Spur bleiben die Pattern verknüpft. Auf einer anderen kompatiblen Spur sind die Pattern unabhängig und erklingen mit deren Instrument.

### Eine Auswahl bearbeiten

Ziehe auf dem Hintergrund des Arrangers ein Auswahlrechteck über mehrere Spuren. Du kannst in der Kopfzeile eines Instruments oder unter der letzten Spur beginnen. Halte den Mauszeiger beim Auswählen am unteren oder oberen Rand, um zu scrollen. Ziehe einen ausgewählten Clip-Kopf, um alle ausgewählten Clips auf ihren Spuren zu verschieben. Ziehe einen Außenrand, um alle um denselben Betrag zu verlängern oder zu kürzen. Entf oder Rückschritt löscht die Auswahl nach Bestätigung und lässt Lücken. Rückgängig nimmt den gesamten Schritt zurück. Halte beim Ziehen eines ausgewählten Clip-Kopfs die Wahltaste (Mac) oder Alt (Windows/Linux) gedrückt, um die Auswahl auf ihren Spuren zu kopieren. Klicke mit der rechten Maustaste auf die hervorgehobene Abspiellinie, um dort Zeit einzufügen.

Klicke mit Umschalt auf einen weiteren Clip-Kopf derselben Spur. Wähle per Rechtsklick **Clips zusammenführen**. Lücken werden zu Pausen. Wähle für einen einzelnen Clip **Clip teilen…**, ziehe die Schere oder verwende die Pfeiltasten und wähle **Teilen** oder **Abbrechen**. Jeder bestätigte Schritt lässt sich rückgängig machen.

Klicke mit der rechten Maustaste auf zwei oder mehr ausgewählte Clips und wähle **Clips gruppieren**. Ziehe die Beschriftung **Clip Group**, um die Gruppe zeitlich zu verschieben. Ziehe sie mit gedrückter Wahl-/Alt-Taste, um die Gruppe zu kopieren. Am eigenen Namen lässt sich ein Clip einzeln verschieben. Der Stift benennt die Gruppe um. Ihr Kontextmenü bietet **Clipgruppe auflösen** und **Clips kopieren**. Vollständig kopierte Gruppen bleiben auch beim Einfügen in andere Versionen erhalten. Ein Clip kann mehreren benannten Gruppen angehören. Zeige auf eine Beschriftung oder fokussiere sie per Tastatur, um die Mitglieder hervorzuheben. Jeder Rahmen folgt den gemeinsam genutzten Clips. Eingeklappte Automationsspuren erscheinen in der Instrumentenzeile. Beim Kopieren eines Zeitbereichs bleiben alle Gruppen erhalten, deren Clips vollständig in den gewählten Spuren und im Zeitbereich liegen.

## Abschnitte kopieren und einfügen

Wähle per Rechtsklick auf die markierten Clip-Köpfe **Clips kopieren** oder im Versionsverlauf **Clips durchsuchen**. Markiere unter **Clip-Gruppen** einen Namen, um alle zugehörigen Clips auszuwählen. Ziehe einen Bereich auf dem Zeitlineal auf und klicke mit der rechten Maustaste in die Markierung. Wähle **Abschnitt kopieren** oder **Zeit schließen** für alle Spuren oder eine Spur.

Setze den Abspielkopf an die Zielposition. Zum Einfügen öffnest du sein Menü per Rechtsklick auf die Linie oder per Klick auf den Griff. **Clips einfügen** nutzt freien Platz. Verschieben und Überschreiben betreffen die gesamte kopierte Zeitspanne. Auf der ursprünglichen Spur können Pattern verknüpft bleiben. Kopien aus einer Version teilen Pattern innerhalb des eingefügten Materials. Wähle bei **Zielspur** eine kompatible Spur und bestätige die Änderung mit **Speichern** im Arranger.

Abschnittsänderungen gehören zum aktuellen Entwurf. Die letzten 25 gespeicherten Bearbeitungen bleiben nach dem Laden verfügbar.

## Speichern und rückgängig machen

Bei ausstehenden Änderungen erhält die Bearbeitungsleiste im Arranger einen bernsteinfarbenen Rahmen. Sobald du die Änderungen speichern kannst, leuchtet **Speichern** in derselben Farbe. Ein Plus kennzeichnet neue Clips, eine Schraffur die frühere Position. Die Änderungsübersicht nennt auch verknüpfte Verwendungen außerhalb des sichtbaren Bereichs. Die Wiedergabe berücksichtigt alle Spuren. Beim Schließen des Editors bleiben die Änderungen erhalten.

**Rückgängig** und **Wiederholen** gelten für einzelne Bearbeitungsschritte. **Speichern** übernimmt sie gemeinsam als einen Schritt. **Abbrechen** stellt das gespeicherte Arrangement an der aktuellen Abspielposition wieder her. Performance-Speicherung, Autosave und Export verwenden das übernommene Arrangement.

Neu, Laden und Importieren fragen vor dem Ersetzen eines Entwurfs nach.

## Patterns und Variationen

Wähle ein Pattern, eine Gruppe oder eine Supergruppe. Unter dem Namen im Inspektor stellst du **Einmal** oder **Wiederholen** für dieses Vorkommen ein. Das letzte Element kann sich bis zum Ende des Clip-Teils wiederholen. Nachfolgende Elemente und Pausen behalten ihre Startposition. Nur erzeugte Wiederholungen zeigen ↻. Klicke beim Original oder einer Wiederholung auf ↕, um dieses Vorkommen zu transponieren.

Wiederholungen erscheinen heller mit ↻; ↔ kennzeichnet verknüpften Inhalt. Ein ausgewähltes Vorkommen hebt seine Verknüpfungen hervor, ohne sie zum Verschieben oder Löschen auszuwählen. Zähler enthalten angeordnete Wiederholungen und nicht sichtbare Clips; ungenutzte Verweise und Spurzyklen werden separat angezeigt. Auswahlleiste und Kontextmenü bieten dieselben Bearbeitungsaktionen.

### Verknüpfte Vorkommen bearbeiten

Ein Pattern, eine Gruppe oder Supergruppe doppelklicken oder den Namen fokussieren und Enter drücken. Im ersten Schleifendurchlauf öffnet sich die verknüpfte Definition direkt. Bei einer Wiederholung ändert **Verknüpftes Pattern bearbeiten** alle Vorkommen.

**Hier eine Variante erstellen** gibt diesem Vorkommen eine eigene Definition. Du kannst sie mit identischem Inhalt sofort speichern. Rückgängig stellt die Verknüpfung wieder her. Das gilt auch für Gruppen und Supergruppen. Der Umfang bleibt sichtbar; **Umfang ändern** erhält die Bearbeitung. **Entwurf abspielen** hört vor. Speichern verwendet den gewählten Umfang ohne erneute Abfrage. Eine lokale Schleifenvariante teilt den Clip in Fenster davor, bearbeitet und danach.

Die erste direkte Strukturaktion wartet bei gemeinsam genutzten Definitionen auf die Umfangswahl.

### Umbenennen und umsortieren

Klicke mit der rechten Maustaste auf ein Pattern, wähle **Pattern umbenennen**, ändere den **Patternnamen** und speichere. Wähle den Clipkopf, um den Clip im Inspektor umzubenennen. Wähle einen Inhalt, um ihn umzubenennen, um eine Position zu verschieben oder ans Ende eines Ziels zu setzen. **Spur nach oben** und **Spur nach unten** ändern die Reihenfolge der Spuren. Um eine Spur mit ihren Clips zu entfernen, klicke unter der Trennlinie auf die Schaltfläche zum Entfernen und bestätige den Spurnamen.

### Transponieren und ersetzen

Mit **↕** Patterns, Gruppen oder Supergruppen transponieren, ohne ihre Noten zu ändern. Gemeinsame Wiederholungseinstellungen und lokale Platzierungsversätze können sich addieren; vor dem Speichern den Geltungsbereich prüfen. Beim Auflösen einer einzelnen Wiederholung behält jedes enthaltene Pattern seine klingende Tonhöhe. Die Anzeige ↕ zeigt den effektiven Versatz aus dem Inspektor.

Klicke mit der rechten Maustaste auf **↕** bei einem Melodie- oder Score-Pattern. **Transposition anwenden** schreibt die klingenden Tonhöhen in ein eigenständiges Pattern mit einem trans-Zusatz im Namen. Über **Ersetzen durch…** im Kontextmenü eines Patterns, einer Gruppe oder einer Supergruppe kannst du einen passenden Inhalt derselben Spur und Länge wählen.`,
  french: `## Créer une piste et un clip

Un clip détermine où une phrase est jouée sur la ligne de temps. Ses motifs contiennent la musique. Un même motif peut servir dans plusieurs clips.

1. Choisissez **Ajouter une piste** mélodique, de partition, de batterie, de contrôleur ou d’arpégiateur. Le **+** sous les pistes place le focus sur le canal de la nouvelle piste. L’éditeur reste fermé.
2. Cliquez sur le nom de la piste pour la déplier. Cliquez sur le crayon à côté du nom pour renommer la piste. Une discrète bande cyan marque la piste dépliée sur toute la chronologie.
3. Double-cliquez dans une zone vide de la chronologie ou utilisez le **+** de la piste pour créer un clip vide de quatre temps ; son **+** interne ajoute motifs, groupes, supergroupes ou silences.

## Pistes et instruments

Moteur arrêté, choisissez **Ajouter une piste** sur un instrument pour superposer des clips mélodiques, de partition ou de batterie. Chaque piste possède son éditeur et ses commandes Muet et Solo. Glissez un clip vers une piste compatible de cet instrument ou d’un autre. Annuler restaure une piste supprimée. Si vous retirez l’instrument, ses pistes restent silencieuses jusqu’à leur réaffectation.

L’en-tête de l’instrument affiche son nom, le canal MIDI commun et **Contrôleurs**. Une ligne sépare les instruments. Sous l’en-tête, les clips de chaque séquenceur figurent sur la même ligne que son nom.

### Canaux et affectations

Le menu affiche le nom de l’instrument à côté de chaque canal occupé. Arrêtez le moteur pour choisir un canal libre pour toutes ses pistes.

Les contrôleurs indépendants conservent leurs canaux cibles et les arpégiateurs affichent entrée → sortie. Utilisez **Assigner un instrument** pour reconnecter tout le groupe ou ajouter un instrument jouable. Sur une piste indépendante, le sélecteur de canal permet aussi de choisir un son par catégorie.

### Automation, muet et solo

**Automation** ouvre une chronologie par CC assigné. Double-cliquez pour créer une courbe de quatre temps, ou sélectionnez un clip musical puis **Générer pour le clip sélectionné**. Le solo conserve les courbes de cet instrument sauf si elles sont en sourdine.

Muet/Solo de piste est temporaire, indépendant du mixeur et exclu des performances enregistrées.

## Déplacer et rogner les clips

Glissez l’en-tête d’un clip pour déplacer sa fenêtre et ses bords pour la rogner. Maintenez la poignée droite près du bord droit de la chronologie pour prolonger le morceau. Pour déplacer un clip entier, maintenez-le près du bord gauche ou droit de la chronologie pour la faire défiler dans cette direction. Le défilement accélère à l’approche du bord, jusqu’à une mesure par seconde.

Quand un clip est étroit, saisissez-le à un endroit quelconque pour le déplacer en entier. Zoomez pour afficher les poignées et les boutons **+** et **↕**. La touche Tab permet aussi d’atteindre une commande masquée.

Début, durée et décalage de source utilisent les temps maîtres. **Une fois** joue le contenu une fois, puis laisse du silence ; **Boucle** le répète dans la fenêtre fixe. Rogner conserve le contenu masqué. **Ajuster le clip au contenu** modifie explicitement la fenêtre. Déplacer ou supprimer un clip laisse les autres en place ; les clips d’une même piste ne peuvent pas se chevaucher.

### Zoom et grille

Zoomez partout dans la zone des pistes, y compris sur les en-têtes des instruments. Dans la colonne des noms, le premier temps visible reste en place. Sur Mac, écartez ou rapprochez deux doigts sur le pavé tactile. Sous Windows ou Linux, tournez la molette. Le temps reste sous le pointeur pendant le zoom. Le curseur de zoom garde le milieu de la zone visible au centre.

La règle et les pistes partagent subdivisions, temps, mesures et accents toutes les quatre mesures. Un zoom arrière espace les repères. Dépliez une piste dont la mesure ou la vitesse diffère pour voir sa grille locale.

## Sélectionner, copier et scinder les clips

Cliquez sur l’en-tête du clip pour sélectionner toute la fenêtre. Un clic droit dans celle-ci propose **Dupliquer le clip** et **Supprimer le clip**. La copie occupe le prochain espace libre assez grand sur la piste. Cliquez sur un motif ou un groupe pour sélectionner son contenu. Un clic droit dans une plage sélectionnée conserve cette plage.

Faites un clic droit sur l’en-tête du clip, choisissez une **Couleur du clip**, puis **Appliquer**. Le fond du clip prend une teinte légère. Les motifs et les groupes conservent leurs couleurs.

### Copier entre pistes

Faites glisser un seul clip par son en-tête vers un espace libre sur une piste du même type de séquenceur. Un déplacement vertical conserve le temps de départ. Un cadre rouge signale une destination impossible. Annuler ramène le clip sur sa piste d’origine en une seule fois. Maintenez **Option** (Mac) ou **Alt** (Windows/Linux) avant de faire glisser l’en-tête pour copier le clip vers un espace libre. Sur la même piste, les motifs restent liés. Sur une autre piste compatible, la copie possède ses propres motifs et utilise l’instrument de destination.

### Modifier une sélection

Tracez un rectangle sur le fond de l’arrangeur pour sélectionner des clips sur plusieurs pistes. Vous pouvez commencer dans l’en-tête d’un instrument ou sous la dernière piste. Gardez le pointeur près du bord inférieur ou supérieur pour faire défiler les pistes pendant la sélection. Faites glisser un en-tête sélectionné pour déplacer tous les clips sélectionnés sur leurs pistes, ou un bord extérieur pour ajuster leur durée de la même valeur. Suppr ou Retour arrière efface la sélection après confirmation et laisse des silences. Annuler rétablit tous les clips en une fois. Maintenez Option (Mac) ou Alt (Windows/Linux) avant de faire glisser un en-tête sélectionné pour copier la sélection sur ses pistes. Faites un clic droit sur la tête de lecture en surbrillance pour insérer du temps à cet endroit.

Avec Maj, cliquez sur un autre en-tête de la même piste. Faites un clic droit sur la sélection et choisissez **Fusionner les clips**. Les intervalles deviennent des silences. Pour un clip, choisissez **Scinder le clip…**, déplacez les ciseaux à la souris ou avec les flèches, puis choisissez **Couper** ou **Annuler**. Chaque modification confirmée peut être annulée.

Sélectionnez au moins deux clips, puis choisissez **Grouper les clips** dans leur menu contextuel. Faites glisser le libellé **Clip Group** pour déplacer le groupe dans le temps. Maintenez Option/Alt pour le copier. Faites glisser le nom d’un clip pour déplacer ce seul membre. Le crayon permet de renommer le groupe. Le menu du libellé propose **Dissocier les clips** et **Copier les clips**. Le collage conserve les groupes entièrement copiés, y compris entre versions. Un clip peut appartenir à plusieurs groupes nommés. Survolez un libellé ou donnez-lui le focus au clavier pour repérer ses membres. Chaque cadre suit les clips partagés. Les pistes d’automation repliées apparaissent sur la ligne de leur instrument. Une copie depuis la règle conserve tout groupe entièrement inclus dans les pistes et la durée sélectionnées.

## Copier et coller des sections

Ouvrez le menu contextuel des en-têtes sélectionnés et choisissez **Copier les clips**, ou utilisez **Parcourir les clips** dans l’historique du projet. Cochez un nom sous **Groupes de clips** pour sélectionner tous ses clips. Faites glisser le pointeur sur la règle puis faites un clic droit sur la plage sélectionnée. Choisissez **Copier la section** ou **Fermer le temps** pour toutes les pistes ou une seule.

Placez la tête de lecture à destination, puis faites un clic droit sur sa ligne ou cliquez sur sa poignée pour coller. **Coller les clips** utilise l’espace libre. Insérer ou remplacer affecte toute la durée copiée. Les motifs peuvent rester liés sur la piste d’origine. Les clips d’une version partagent leurs motifs entre les copies collées ensemble. Choisissez une **Piste de destination** compatible puis enregistrez dans l’arrangeur.

Les opérations sur les sections rejoignent les modifications en cours. Les 25 dernières opérations enregistrées restent disponibles après rechargement.

## Enregistrer et annuler

Un cadre ambré entoure les commandes d’édition de l’arrangeur en cas de modifications en attente. Le bouton **Enregistrer** prend un fond ambré dès que vous pouvez enregistrer ces modifications. Un plus signale un nouveau clip, les hachures son ancienne position. Ouvrez le récapitulatif pour voir les utilisations liées hors écran. La lecture tient compte de toutes les pistes. Fermer l’éditeur conserve les modifications.

Avant l’enregistrement, vous pouvez annuler ou rétablir chaque geste. **Enregistrer** valide tout le lot en une seule opération réversible. **Annuler** restaure l’arrangement enregistré à la position de lecture actuelle. La bibliothèque, la sauvegarde automatique et l’export utilisent la version validée.

Nouveau, Charger et Importer demandent confirmation avant de remplacer les modifications en cours.

## Motifs et variations

Sélectionnez un motif, un groupe ou un supergroupe, puis choisissez **Une fois** ou **Boucle** sous son nom dans l’inspecteur. Le dernier élément peut se répéter jusqu’à la fin de cette partie du clip. Les éléments et les silences suivants conservent leur position. Seules les répétitions affichent ↻. Cliquez sur ↕ sur l’original ou sur une répétition pour transposer cette occurrence.

Les répétitions ont un fond plus clair et ↻ ; ↔ indique le contenu partagé. Sélectionner une occurrence met ses utilisations liées en évidence sans les sélectionner pour un déplacement ou une suppression. Les compteurs incluent les répétitions placées et les clips hors écran ; les références inutilisées et cycles de piste sont indiqués séparément. La barre de sélection et le menu contextuel proposent les mêmes actions.

### Modifier les occurrences liées

Double-cliquez sur un motif, groupe ou supergroupe, ou focalisez son nom et appuyez sur Entrée. Le premier passage de la boucle ouvre directement la définition liée. Sur une répétition, choisissez **Modifier le motif lié** pour modifier toutes les occurrences ou **Créer une variante ici** pour donner à cette occurrence sa propre définition.

Vous pouvez l’enregistrer immédiatement avec un contenu identique. Annuler la modification rétablit le lien. Ce choix vaut aussi pour les groupes et supergroupes. La portée reste visible ; **Changer la portée** conserve vos modifications. **Écouter le brouillon** permet de l’auditionner. L’enregistrement utilise la portée choisie sans nouvelle question. Une variante locale de boucle sépare le clip en fenêtres avant, modifiée et après.

La première action structurelle directe attend un choix de portée si elle modifie des définitions partagées.

### Renommer et réordonner

Faites un clic droit sur un motif, choisissez **Renommer le motif**, modifiez le **Nom du motif** et enregistrez. Sélectionnez l’en-tête du clip pour le renommer dans l’inspecteur. Sélectionnez un élément pour le renommer, le déplacer d’une place ou le placer à la fin de la destination choisie. **Monter la piste** et **Descendre la piste** changent l’ordre des pistes. Pour retirer une piste et ses clips, utilisez la commande de suppression sous le séparateur et confirmez le nom de la piste.

### Transposer et remplacer

Utilisez **↕** pour transposer motifs, groupes ou supergroupes sans modifier leurs notes. Les réglages de répétition partagés et les décalages locaux peuvent s’additionner ; vérifiez la portée avant d’enregistrer. Dégrouper une seule répétition conserve la hauteur de chaque motif. Le bouton ↕ affiche le décalage effectif indiqué dans l’inspecteur.

Faites un clic droit sur **↕** dans un motif mélodique ou de partition. **Appliquer la transposition** inscrit les hauteurs entendues dans un motif indépendant dont le nom porte le suffixe trans et le décalage signé. Dans le menu d’un motif, d’un groupe ou d’un supergroupe, **Remplacer par…** propose les contenus compatibles de même durée sur cette piste.`,
  spanish: `## Crear una pista y un clip

Un clip determina dónde suena una frase en la línea de tiempo. Sus patrones contienen la música. Puedes usar el mismo patrón en varios clips.

1. Elige **Añadir pista** melódica, de partitura, batería, controlador o arpegiador. El **+** debajo de las pistas sitúa el foco en el canal de la pista nueva. El editor permanece cerrado.
2. Haz clic en el nombre de la pista para expandirla. Usa el lápiz junto al nombre para cambiarlo. Una tenue franja cian marca la pista expandida a lo largo de toda la línea temporal.
3. Haz doble clic en un espacio vacío de la línea temporal o usa el **+** de la pista para crear un clip vacío de cuatro pulsos; su **+** interno añade patrones, grupos, supergrupos o silencios.

## Pistas e instrumentos

Con el motor detenido, usa **Añadir pista** en el instrumento para superponer clips melódicos, de partitura y de batería. Cada pista tiene su propio editor y controles de silencio y solo. Arrastra clips a una pista compatible del mismo instrumento o de otro. Deshacer recupera una pista eliminada. Al retirar el instrumento, sus pistas quedan en silencio hasta que las reasignes.

La cabecera del instrumento muestra su nombre, el canal MIDI compartido y **Controladores**. Una línea separa los instrumentos. Bajo la cabecera, los clips de cada secuenciador aparecen en la misma fila que su nombre.

### Canales y asignaciones

El menú muestra el nombre del instrumento junto a cada canal ocupado. Detén el motor para elegir un canal libre para todas sus pistas.

Los controladores independientes conservan sus canales de destino y los arpegiadores muestran entrada → salida. Usa **Asignar instrumento** para volver a conectar todo el grupo o añadir un instrumento. En las pistas independientes puedes elegir un sonido por categoría desde el selector de canal.

### Automatización, silencio y solo

**Automatización** abre una línea de tiempo por CC asignado. Haz doble clic para crear una curva de cuatro pulsos, o selecciona un clip musical y elige **Generar para el clip seleccionado**. Solo mantiene activas las curvas del instrumento salvo que las silencies.

Silencio/Solo de pista es temporal, independiente del mezclador y no se guarda con la interpretación.

## Mover y recortar clips

Arrastra la cabecera de un clip para mover su ventana y sus bordes para recortarla. Mantén el tirador derecho cerca del borde derecho de la línea de tiempo para prolongar la canción. Al mover un clip entero, mantenlo cerca del borde izquierdo o derecho de la línea de tiempo para desplazarte en esa dirección. La vista avanza más rápido al acercarte al borde, hasta un compás por segundo.

Cuando un clip se ve estrecho, arrástralo desde cualquier punto para moverlo entero. Acerca el zoom para mostrar los tiradores y los botones **+** y **↕**. También puedes pulsar Tab para acceder a un control oculto.

Inicio, duración y desplazamiento de origen usan pulsos maestros. **Una vez** reproduce el contenido una vez y después deja silencio; **Bucle** lo repite dentro de la ventana fija. Recortar conserva el contenido oculto. **Ajustar clip al contenido** cambia la ventana explícitamente. Mover o eliminar un clip deja los demás en su sitio; los clips de una misma pista no pueden solaparse.

### Zoom y cuadrícula

Puedes cambiar el zoom en toda el área de pistas, incluso sobre las cabeceras de instrumentos. En la columna de nombres, el primer pulso visible permanece en su sitio. En Mac, separa o junta dos dedos sobre el panel táctil. En Windows o Linux, gira la rueda del ratón. El pulso permanece bajo el puntero al cambiar el zoom. El control de zoom mantiene centrado el punto medio de la zona visible.

La regla y las pistas comparten subdivisiones, pulsos, compases y acentos cada cuatro compases. Al alejar la vista, aumenta la distancia musical entre las marcas. Expande una pista con otro compás o velocidad para ver su cuadrícula local.

## Seleccionar, copiar y dividir clips

Haz clic en la cabecera del clip para seleccionar toda la ventana. Un clic derecho dentro de ella ofrece **Duplicar clip** y **Eliminar clip**. La copia ocupa el siguiente hueco suficiente en la misma pista. Haz clic en un patrón o grupo para seleccionar su contenido. Un clic derecho dentro de un rango seleccionado conserva el rango.

Haz clic derecho en la cabecera, elige un **Color del clip** y pulsa **Aplicar color**. El fondo del clip toma un tono suave. Los patrones y grupos conservan sus colores.

### Copiar entre pistas

Arrastra un solo clip por su cabecera a un espacio libre en otra pista del mismo tipo de secuenciador. Un arrastre vertical conserva el pulso inicial. Un contorno rojo indica que no se puede soltar el clip ahí. Deshacer lo devuelve a su pista original en un solo paso. Mantén pulsada **Opción** (Mac) o **Alt** (Windows/Linux) antes de arrastrar la cabecera para copiar el clip a un espacio libre. En la misma pista, los patrones siguen vinculados. En otra pista compatible, la copia tiene patrones independientes y usa el instrumento de destino.

### Editar una selección

Arrastra sobre el fondo del arreglador para seleccionar clips en varias pistas. Puedes empezar en la cabecera de un instrumento o debajo de la última pista. Mantén el puntero junto al borde inferior o superior para desplazarte mientras seleccionas. Arrastra una cabecera seleccionada para mover todos los clips seleccionados en sus pistas, o un borde exterior para ajustar sus duraciones por igual. Supr o Retroceso elimina la selección tras confirmarla y deja huecos. Deshacer revierte toda la operación. Mantén pulsada Opción (Mac) o Alt (Windows/Linux) antes de arrastrar una cabecera seleccionada para copiar la selección en sus pistas. Haz clic derecho en el cursor de reproducción resaltado para insertar tiempo en ese punto.

Con Mayús, haz clic en otra cabecera de la misma pista. Haz clic derecho en la selección y elige **Fusionar clips**. Los huecos se convierten en silencios. Para un clip, elige **Dividir clip…**, mueve las tijeras con el ratón o las flechas y elige **Cortar** o **Cancelar**. Puedes deshacer cada edición confirmada.

Selecciona al menos dos clips y elige **Agrupar clips** en su menú contextual. Arrastra la etiqueta **Clip Group** para mover el grupo en el tiempo. Mantén Opción/Alt al arrastrar para copiarlo. Arrastra el nombre de un clip para mover solo ese miembro. Usa el lápiz para cambiar el nombre del grupo. El menú de la etiqueta ofrece **Desagrupar clips** y **Copiar clips**. Al pegar se conservan los grupos copiados completos, incluso entre versiones. Un clip puede pertenecer a varios grupos con nombre. Sitúa el puntero sobre una etiqueta o dale el foco con el teclado para resaltar sus miembros. Cada contorno sigue los clips compartidos. Las pistas de automatización plegadas se representan en la fila de su instrumento. Al copiar desde la regla se conserva cada grupo incluido por completo en las pistas y el intervalo seleccionados.

## Copiar y pegar secciones

Haz clic derecho en las cabeceras seleccionadas y elige **Copiar clips**, o abre **Explorar clips** en el historial del proyecto. Marca un nombre en **Grupos de clips** para seleccionar todos sus clips. Arrastra sobre la regla y haz clic derecho en el intervalo resaltado. Elige **Copiar sección** o **Cerrar tiempo** para todas las pistas o una sola.

Sitúa el cursor de reproducción en el destino y haz clic derecho en su línea o pulsa su tirador para pegar. **Pegar clips** usa el espacio libre. Insertar o sobrescribir afecta a todo el intervalo copiado. Los patrones pueden seguir vinculados en la pista original. Los clips de una versión comparten patrones entre las copias pegadas juntas. Elige una **Pista de destino** compatible y guarda el cambio en el arreglador.

Las operaciones con secciones se incorporan a los cambios pendientes. Las últimas 25 operaciones guardadas siguen disponibles al volver a cargar.

## Guardar y deshacer

Un borde ámbar rodea los controles de edición del arreglador cuando hay cambios pendientes. El botón **Guardar** adquiere un fondo ámbar cuando puedes guardar los cambios. Un signo más indica un clip nuevo y el rayado muestra la posición anterior. Abre el resumen para ver los usos vinculados fuera de pantalla. La reproducción incluye los cambios de todas las pistas. Cerrar el editor conserva los cambios.

**Deshacer** y **Rehacer** recorren los gestos individuales. **Guardar** confirma el conjunto como una sola operación reversible. **Cancelar** restaura el arreglo guardado en la posición de reproducción actual. La biblioteca, el autoguardado y la exportación utilizan el arreglo confirmado.

Nuevo, Cargar e Importar piden confirmación antes de sustituir los cambios pendientes.

## Patrones y variaciones

Selecciona un patrón, un grupo o un supergrupo y elige **Una vez** o **Bucle** bajo su nombre en el inspector. El último elemento puede repetirse hasta el final de esa parte del clip. Los elementos y silencios siguientes conservan su posición. Solo las repeticiones muestran ↻. Pulsa ↕ en el original o en una repetición para transponer esa aparición.

Las repeticiones usan un fondo más claro y ↻; ↔ indica contenido compartido. Seleccionar una aparición resalta sus usos vinculados sin seleccionarlos para moverlos o eliminarlos. Los contadores incluyen repeticiones colocadas y clips fuera de pantalla; las referencias sin usar y los ciclos de pista aparecen por separado. La barra de selección y el menú contextual ofrecen las mismas acciones.

### Editar apariciones vinculadas

Haz doble clic en un patrón, grupo o supergrupo, o enfoca su nombre y pulsa Enter. La primera pasada del bucle abre directamente la definición vinculada. En una repetición, elige **Editar patrón vinculado** para cambiar todas las apariciones o **Crear variación aquí** para darle a esa aparición su propia definición.

Puedes guardarla de inmediato con el mismo contenido. Deshacer restablece el vínculo. Lo mismo se aplica a los grupos y supergrupos. El alcance permanece visible; **Cambiar alcance** conserva tus cambios. **Reproducir edición** permite escuchar el borrador. Guardar utiliza el alcance elegido sin volver a preguntar. Una variación local de bucle separa el clip en ventanas anterior, editada y posterior.

La primera acción estructural directa espera un alcance si modifica definiciones compartidas.

### Renombrar y reordenar

Haz clic derecho en un patrón, elige **Renombrar patrón**, edita el **Nombre del patrón** y guarda. Selecciona la cabecera del clip para renombrarlo en el Inspector. Selecciona un elemento para renombrarlo, adelantarlo o retrasarlo un puesto, o moverlo al final del destino elegido. **Subir pista** y **Bajar pista** cambian el orden de las pistas. Para quitar una pista y sus clips, usa el botón de eliminación bajo la línea divisoria y confirma el nombre de la pista.

### Transportar y reemplazar

Usa **↕** para transponer patrones, grupos o supergrupos sin cambiar sus notas. Los ajustes compartidos de repetición y los desplazamientos locales pueden sumarse; revisa el alcance antes de guardar. Al desagrupar una sola repetición, cada patrón conserva su altura. El botón ↕ muestra el desplazamiento efectivo del inspector.

Haz clic derecho en **↕** en un patrón melódico o de partitura. **Aplicar transposición** escribe las alturas que suenan en un patrón independiente con el sufijo trans y el desplazamiento con signo. En el menú de un patrón, grupo o supergrupo, **Reemplazar por…** muestra contenido compatible de la misma duración en esa pista.`
};
