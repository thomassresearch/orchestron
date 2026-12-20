import { mixerMidiHelp, routingOverviewHelp } from "./helpDocumentationAudio";
import type { HelpDocId } from "../types";
import { performanceControllerHelp } from "./helpDocumentationPerformanceControllers";
import type { HelpDocumentSet } from "./helpDocumentationTypes";

export const performHelpDocuments: HelpDocumentSet<Extract<HelpDocId, `perform_${string}`>> = {
  perform_project_transport: {
    english: {
      title: "Project and song transport",
      markdown: `### Load and save a performance

Open **Project** and choose a song under **Load Performance**, or choose **New** to start one. Enter its name and description, then click **Save Performance** in the top bar to store the song, rack and mix. Use **Clone** to make a separate copy. Use **Export** and **Import** to move a performance between installations. Stop the instruments before loading or importing.

An asterisk beside the name means **Save Performance** is available for unsaved changes. In Arrange, **Apply** keeps your edits and **Cancel** discards them. Saving the performance leaves pending drafts open. If another editor saved first, **Clone** keeps your changes in a separate copy. If recovery is pending, keep the tab open or load the saved performance again.

Choose a **Save folder** or use **New folder** to create a path such as Live/November. **Save Performance** moves the working copy and all its versions there. Choose a **Load folder** to browse songs in that folder.

Under **History**, enter a **Version name** and choose **Save Version** to keep a checkpoint. Load an earlier checkpoint and save another version to branch from it. Use the trash button to delete a version and choose whether to keep its branches. Click the pencil beside a version to rename it. Press Enter to save or Escape to cancel. Names must be unique across all branches of this performance. **Load working copy** returns to your last working copy. Deleting a performance also deletes its versions. Under **History**, choose **Export with history** to download the saved working copy and every branch. Choose **Project → Import**, select the ZIP and choose its destination folder.

### Play and move through the song

**Play** starts or resumes the song and starts the instruments if needed. **Pause** holds the current position. **Stop** returns to the loop start or the beginning of the song. Rewind and fast-forward move one beat at a time. Enter a beat in **Position** and press Enter to jump there. Enter the tempo in **BPM** and press Enter or leave the field to apply it to the whole performance. Escape restores the previous value. Beside BPM, the clock shows the playhead time and full song length in minutes, seconds and hundredths, even when looping a passage.

During playback, the playhead moves to a new position or loop when you hear the change. With the song stopped, it moves immediately.

### Repeat a passage

In Arrange, select a clip or a range of patterns inside it, then turn on **Loop** to repeat that passage across all tracks. To repeat several clips, click the first clip header and Shift-click the last. The loop includes the gaps between them. To repeat the whole song, click empty timeline space to clear the selection first. Drag in either direction on the ruler above the tracks to mark a passage. Releasing the mouse turns on Loop. Turning it off clears the range. In older pad-based arrangements, **Loop** toggles whole-song repetition. Drag across the arranger’s loop ruler to repeat a shorter range.`
    },
    german: {
      title: "Projekt und Songtransport",
      markdown: `### Performance laden und speichern

Öffne **Projekt** und wähle unter **Performance laden** einen Song aus. Mit **Neu** beginnst du einen neuen Song. Gib Namen und Beschreibung ein und klicke oben auf **Performance speichern**, um Song, Rack und Mix zu sichern. **Klonen** erstellt eine eigene Kopie. Mit Export und Import überträgst du eine Performance auf eine andere Installation. Stoppe die Instrumente vor dem Laden oder Importieren.

Ein Sternchen neben dem Namen zeigt ungespeicherte Änderungen an. Im Arranger übernimmt **Anwenden** deine Änderungen und **Abbrechen** verwirft sie. **Performance speichern** lässt offene Entwürfe unverändert. Wenn jemand zuerst gespeichert hat, sichert **Klonen** deine Änderungen in einer eigenen Kopie. Steht die Wiederherstellung noch aus, lass den Tab offen oder lade die gespeicherte Performance erneut.

Wähle einen **Speicherordner** oder lege mit **Neuer Ordner** einen Pfad wie Live/November an. **Performance speichern** verschiebt die Arbeitskopie mit allen Versionen dorthin. Unter **Ladeordner** wählst du den Ordner zum Öffnen einer Performance.

Gib unter **Versionsverlauf** einen **Versionsnamen** ein und wähle **Version speichern**. Lade eine frühere Version und speichere eine neue, um von dort abzuzweigen. Mit dem Papierkorb löschst du eine Version und entscheidest, ob du ihre Zweige behältst. Klicke auf den Stift neben einer Version, um sie umzubenennen. Mit der Eingabetaste speicherst du, mit Escape brichst du ab. Jeder Name muss in allen Zweigen dieser Performance eindeutig sein. **Arbeitskopie laden** öffnet die zuletzt gespeicherte Arbeitskopie. Beim Löschen einer Performance werden auch ihre Versionen gelöscht. Mit **Mit Versionsverlauf exportieren** lädst du die gespeicherte Arbeitskopie mit allen Zweigen herunter. Wähle **Projekt → Import**, öffne die ZIP-Datei und wähle den Zielordner.

### Song abspielen und Position wechseln

Mit der Wiedergabetaste startest du den Song oder setzt ihn fort. Bei Bedarf starten die Instrumente mit. **Pause** hält die aktuelle Position. **Stopp** kehrt zum Schleifenanfang oder zum Songanfang zurück. Mit Rücklauf und Vorlauf springst du jeweils einen Schlag. Gib unter **Position** einen Schlag ein und drücke die Eingabetaste, um dorthin zu springen. Gib das Tempo unter **BPM** ein. Mit der Eingabetaste oder beim Verlassen des Felds übernimmst du es für die gesamte Performance. Escape stellt den bisherigen Wert wieder her. Neben BPM stehen die Zeitposition und die gesamte Songdauer in Minuten, Sekunden und Hundertstelsekunden, auch wenn du eine Passage in Schleife spielst.

Während der Wiedergabe springt der Abspielkopf erst dann zur neuen Position oder Schleife, wenn du den Wechsel hörst. Bei gestopptem Song springt er sofort dorthin.

### Eine Passage wiederholen

Wähle im Arrangement einen Clip oder mehrere aufeinanderfolgende Patterns darin aus. Aktiviere **Wiederholen**, damit alle Spuren diese Passage wiederholen. Klicke für mehrere Clips auf den ersten Clip-Kopf und dann mit gedrückter Umschalttaste auf den letzten. Die Schleife umfasst auch die Lücken dazwischen. Für den ganzen Song hebst du zuerst die Auswahl mit einem Klick auf eine freie Stelle der Zeitleiste auf. Ziehe auf dem Zeitlineal über den Spuren nach links oder rechts, um eine Passage zu markieren. Beim Loslassen wird die Schleife aktiviert. Schaltest du sie aus, wird die Markierung aufgehoben. In älteren Pad-Arrangements schaltet **Wiederholen** die Wiederholung des ganzen Songs ein oder aus. Ziehe auf dem Schleifenlineal des Arrangers einen kürzeren Bereich auf, um nur diesen zu wiederholen.`
    },
    french: {
      title: "Projet et lecture du morceau",
      markdown: `### Charger et enregistrer une performance

Ouvrez **Projet** et choisissez un morceau dans **Charger performance**, ou cliquez sur **Nouveau** pour en créer un. Saisissez son nom et sa description, puis cliquez sur **Enregistrer performance** dans la barre du haut pour conserver le morceau, le rack et le mixage. **Cloner** crée une copie indépendante. L’export et l’import permettent de transférer une performance entre installations. Arrêtez les instruments avant de charger ou d’importer un morceau.

Un astérisque près du nom indique des modifications non enregistrées. Dans l’arrangeur, **Appliquer** les valide et **Annuler** les abandonne. **Enregistrer performance** laisse les brouillons en attente ouverts. Si une autre personne a enregistré avant vous, **Cloner** conserve vos modifications dans une copie. Si la récupération est en attente, gardez l’onglet ouvert ou rechargez la performance enregistrée.

Choisissez un **Dossier de sauvegarde** ou créez un chemin comme Live/November avec **Nouveau dossier**. **Enregistrer performance** y déplace la copie de travail et toutes ses versions. Choisissez le **Dossier à parcourir** pour afficher ses morceaux.

Dans **Historique**, saisissez un **Nom de la version** et choisissez **Enregistrer la version**. Chargez une version antérieure et enregistrez une nouvelle version pour créer une branche. La corbeille permet de supprimer une version et de choisir si vous conservez ses branches. Cliquez sur le crayon à côté d’une version pour la renommer. Appuyez sur Entrée pour enregistrer ou sur Échap pour annuler. Chaque nom doit être unique dans l’ensemble des branches de cette performance. **Charger la copie de travail** rouvre votre dernière copie enregistrée. Supprimer une performance supprime aussi ses versions. **Exporter avec l’historique** télécharge la copie de travail enregistrée et toutes ses branches. Dans **Projet → Import**, choisissez le fichier ZIP puis le dossier de destination.

### Lire le morceau et se déplacer

Le bouton de lecture lance ou reprend le morceau et démarre les instruments si nécessaire. **Pause** garde la position actuelle. Le bouton d’arrêt ramène au début de la boucle ou du morceau. Les boutons de recul et d’avance déplacent le curseur d’un temps. Saisissez un temps dans **Position** et appuyez sur Entrée pour le rejoindre. Saisissez le tempo dans **BPM**, puis appuyez sur Entrée ou quittez le champ pour l’appliquer à toute la performance. Échap rétablit la valeur précédente. À côté de BPM, la position de lecture et la durée totale du morceau s’affichent en minutes, secondes et centièmes, même pendant la lecture en boucle d’un passage.

Pendant la lecture, la tête de lecture rejoint la nouvelle position ou la nouvelle boucle au moment où vous entendez le changement. À l’arrêt, elle se déplace immédiatement.

### Répéter un passage

Dans Arrangement, sélectionnez un clip ou une suite de motifs à l’intérieur du clip, puis activez **Boucle**. Toutes les pistes répètent ce passage. Pour répéter plusieurs clips, cliquez sur le premier en-tête puis faites Maj-clic sur le dernier. La boucle inclut les silences intermédiaires. Pour répéter le morceau entier, cliquez d’abord dans un espace vide de la chronologie pour effacer la sélection. Faites glisser le pointeur dans un sens ou dans l’autre sur la règle au-dessus des pistes pour délimiter votre passage. Relâchez pour activer la boucle. Désactivez-la pour effacer la plage. Dans les anciens arrangements à pads, **Boucle** active ou désactive la répétition du morceau entier. Pour répéter un passage plus court, délimitez-le en faisant glisser le pointeur sur la règle de boucle de l’arrangeur.`
    },
    spanish: {
      title: "Proyecto y reproducción de la canción",
      markdown: `### Cargar y guardar una interpretación

Abre **Proyecto** y elige una canción en **Cargar performance**, o pulsa **Nuevo** para crear una. Escribe el nombre y la descripción y pulsa **Guardar performance** en la barra superior para guardar la canción, el rack y la mezcla. **Clonar** crea una copia independiente. Usa la exportación y la importación para llevar la canción a otra instalación. Detén los instrumentos antes de cargar o importar.

Un asterisco junto al nombre indica cambios sin guardar. En el arreglador, **Aplicar** confirma los cambios y **Cancelar** los descarta. **Guardar performance** deja abiertos los borradores pendientes. Si alguien guardó antes, **Clonar** conserva tus cambios en una copia. Si la recuperación está pendiente, deja la pestaña abierta o vuelve a cargar la performance guardada.

Elige una **Carpeta de guardado** o crea una ruta como Live/November con **Nueva carpeta**. **Guardar performance** mueve allí la copia de trabajo y todas sus versiones. Elige la **Carpeta de carga** para ver sus canciones.

En **Historial**, escribe un **Nombre de la versión** y pulsa **Guardar versión**. Carga una versión anterior y guarda otra para crear una rama. La papelera permite eliminar una versión y elegir si conservas sus ramas. Pulsa el lápiz junto a una versión para cambiarle el nombre. Pulsa Intro para guardar o Escape para cancelar. Cada nombre debe ser único entre todas las ramas de esta interpretación. **Cargar copia de trabajo** abre tu última copia guardada. Al eliminar una interpretación también se eliminan sus versiones. **Exportar con historial** descarga la copia de trabajo guardada y todas sus ramas. En **Proyecto → Importar**, elige el ZIP y la carpeta de destino.

### Reproducir y cambiar de posición

El botón de reproducción inicia o reanuda la canción y arranca los instrumentos si hace falta. **Pausa** mantiene la posición actual. El botón de parada vuelve al inicio del bucle o de la canción. Los botones de retroceso y avance desplazan el cursor un pulso. Escribe un pulso en **Posición** y pulsa Intro para saltar hasta él. Escribe el tempo en **BPM** y pulsa Intro o sal del campo para aplicarlo a toda la interpretación. Esc restaura el valor anterior. Junto a BPM se muestran la posición de reproducción y la duración total de la canción en minutos, segundos y centésimas, incluso al reproducir un pasaje en bucle.

Durante la reproducción, el cursor salta a la nueva posición o al nuevo bucle cuando oyes el cambio. Con la canción detenida, se mueve de inmediato.

### Repetir un pasaje

En Arreglo, selecciona un clip o varios patrones consecutivos dentro de él y activa **Bucle**. Todas las pistas repetirán ese pasaje. Para repetir varios clips, haz clic en la primera cabecera y Mayús-clic en la última. El bucle incluye los silencios intermedios. Para repetir toda la canción, haz clic primero en un espacio vacío de la línea de tiempo para quitar la selección. Arrastra en cualquier dirección sobre la regla situada encima de las pistas para elegir el intervalo. Al soltar el ratón se activa el bucle. Al desactivarlo se borra el intervalo. En los arreglos antiguos basados en pads, **Bucle** activa o desactiva la repetición de toda la canción. Para repetir un pasaje más corto, arrastra el puntero sobre la regla de bucle del arreglador.`
    }
  },
  perform_arrange: {
    english: {
      title: "Arrange",
      markdown: `Use **Add track…** to choose a track type and destination. Use **Move to…** beside Solo to send a track and all its clips to another instrument. Select a clip to see its properties in the **Inspector**. Expand the track to see the patterns inside a clip.

Double-click a pattern to edit its notes, drum hits or controller curve. For a shared pattern, choose whether to change this occurrence or all linked occurrences. Use **Play edit** to hear the draft. The arranger’s **Apply** applies the edits together. **Save Performance** stores the song.

In an older pad-based arrangement, double-click a pad occurrence to edit the physical pad. Every occurrence of that pad plays the edit.`
    },
    german: {
      title: "Arrangement",
      markdown: `Wähle über **Spur hinzufügen…** den Spurtyp und das Ziel. Mit **Verschieben nach…** neben Solo weist du die Spur mit allen Clips einem anderen Instrument zu. Wähle einen Clip aus, um seine Eigenschaften im **Inspektor** zu sehen. Klappe die Spur auf, um die Patterns im Clip zu sehen.

Öffne ein Pattern per Doppelklick, um Noten, Schlagzeugschläge oder eine Reglerkurve zu bearbeiten. Bei einem gemeinsam genutzten Pattern wählst du, ob du dieses Vorkommen oder alle verknüpften Vorkommen ändern möchtest. Mit **Entwurf abspielen** hörst du deine Änderungen. **Anwenden** im Arranger übernimmt die Änderungen zusammen. **Performance speichern** sichert den Song.

In älteren Pad-Arrangements öffnet ein Doppelklick auf ein Vorkommen das zugehörige Pad. Seine Änderungen sind an jeder Stelle zu hören, an der dieses Pad spielt.`
    },
    french: {
      title: "Arrangement",
      markdown: `Choisissez le type et la destination avec **Ajouter une piste…**. Utilisez **Déplacer vers…** à côté de Solo pour envoyer la piste et ses clips vers un autre instrument. Sélectionnez un clip pour voir ses propriétés dans l’**Inspecteur**. Dépliez la piste pour voir les motifs du clip.

Double-cliquez sur un motif pour modifier ses notes, ses frappes de batterie ou sa courbe de contrôle. Pour un motif partagé, choisissez si la modification porte sur cette occurrence ou sur toutes les occurrences liées. **Écouter le brouillon** permet d’entendre le résultat. **Appliquer** dans l’arrangeur applique les modifications ensemble. **Enregistrer performance** conserve le morceau.

Dans un ancien arrangement à pads, double-cliquez sur une occurrence pour modifier le pad physique. La modification s’entend à chaque occurrence de ce pad.`
    },
    spanish: {
      title: "Arreglo",
      markdown: `Elige el tipo y el destino con **Añadir pista…**. Usa **Mover a…** junto a Solo para enviar la pista y sus clips a otro instrumento. Selecciona un clip para ver sus propiedades en el **Inspector**. Despliega la pista para ver los patrones del clip.

Haz doble clic en un patrón para editar sus notas, golpes de batería o curva de control. Si el patrón se comparte, elige si quieres cambiar esta aparición o todas las apariciones vinculadas. **Escuchar borrador** permite oír los cambios. **Aplicar** en el arreglador aplica las ediciones juntas. **Guardar performance** conserva la canción.

En un arreglo antiguo basado en pads, haz doble clic en una aparición para editar el pad físico. El cambio se escucha en cada aparición de ese pad.`
    }
  },
  perform_live: {
    english: {
      title: "Live",
      markdown: `Find the device by its name, MIDI channel and instrument. Select a pattern, then press **Play** in that device’s row. During playback, tap another pad to queue it. For manual pads, the device row shows when it will switch. Score pads default to the next bar. The playing and queued indicators show which pattern you hear now and which comes next.

Hold a pad’s speaker briefly to preview it. Release it to return to the underlying part. Open **Keyboard** to play along. To edit one of a device’s eight pads, choose **Edit physical pads**, select the pad and open its editor. Open **Arrange** to edit a saved arrangement pattern.`
    },
    german: {
      title: "Live",
      markdown: `Suche das Gerät anhand von Name, MIDI-Kanal und Instrument. Wähle ein Pattern und drücke die Wiedergabetaste in der Gerätezeile. Tippe während der Wiedergabe auf ein anderes Pad, um es vorzumerken. Bei manuellen Pads zeigt die Gerätezeile den Umschaltzeitpunkt an. Partitur-Pads wechseln standardmäßig zum nächsten Takt. Die Markierungen zeigen, welches Pattern gerade spielt und welches als Nächstes kommt.

Halte das Lautsprechersymbol eines Pads kurz gedrückt, um es vorzuhören. Lass los, um wieder den ursprünglichen Part zu hören. Öffne die **Klaviatur**, um mitzuspielen. Um eines der acht Geräte-Pads zu bearbeiten, wechsle zu den physischen Pads, wähle das Pad aus und öffne seinen Editor. Gespeicherte Arrangement-Patterns bearbeitest du im **Arrangement**.`
    },
    french: {
      title: "Live",
      markdown: `Repérez l’appareil grâce à son nom, son canal MIDI et son instrument. Sélectionnez un motif, puis appuyez sur le bouton de lecture de sa ligne. Pendant la lecture, touchez un autre pad pour le mettre en attente. Pour les pads manuels, la ligne de l’appareil indique le moment du changement. Les pads de partition passent par défaut à la mesure suivante. Les indicateurs distinguent le motif audible de celui qui prendra le relais.

Maintenez brièvement le bouton du haut-parleur d’un pad pour le préécouter. Relâchez-le pour retrouver la partie en cours. Ouvrez le **Clavier** pour jouer en même temps. Pour modifier l’un des huit pads d’un appareil, passez aux pads physiques, sélectionnez le pad et ouvrez son éditeur. Ouvrez **Arrangement** pour modifier un motif enregistré dans l’arrangement.`
    },
    spanish: {
      title: "En vivo",
      markdown: `Localiza el dispositivo por su nombre, canal MIDI e instrumento. Selecciona un patrón y pulsa el botón de reproducción de esa fila. Durante la reproducción, toca otro pad para ponerlo en cola. En los pads manuales, la fila del dispositivo indica cuándo se producirá el cambio. Los pads de partitura cambian por defecto en el siguiente compás. Los indicadores muestran el patrón que suena y el que entrará después.

Mantén pulsado un momento el altavoz de un pad para escucharlo. Suéltalo para volver a la parte que estaba sonando. Abre **Teclado** para tocar a la vez. Para editar uno de los ocho pads del dispositivo, cambia a los pads físicos, selecciona uno y abre su editor. Abre **Arreglo** para editar un patrón guardado del arreglo.`
    }
  },
  perform_mix: {
    english: {
      title: "Mix",
      markdown: `Start in **Rack** to add an instrument and assign its MIDI channel. Open **Routing** to connect its output to an effect or Master. In **Mixer**, play the song and balance the channels while listening.

Use **Compact rack** to select an instrument. Open its controls to adjust the sound, or choose **Samples** for a Sample Player. In DX7 instrument controls, choose **Bank** and **Preset**. Use the arrows beside either selector to step through available banks or presets. Use the magnifying glass and type at least two characters to search bank and preset names. Choose a result to set both selectors. The display shows the bank number, preset number and sound name on one line. Preset 00 plays the voice saved in the editor. **Edit voice** previews edits on new notes. Export a voice or save a bank in the shared library during playback. Stop instruments to **Store in instance**. Under **Manage banks**, use **Open library** or import a single voice or a 32-voice SysEx cartridge into slots 1–16. **Save** appears after a cartridge change. Switching Mix pages keeps the song playing. Use **Save Performance** to keep the instruments, their connections and the mix together.`
    },
    german: {
      title: "Mix",
      markdown: `Füge im **Rack** ein Instrument hinzu und weise ihm einen MIDI-Kanal zu. Verbinde unter **Routing** seinen Ausgang mit einem Effekt oder dem Master. Starte den Song und stimme im **Mischpult** die Kanalpegel beim Hören aufeinander ab.

Wähle im **kompakten Rack** ein Instrument aus. Öffne die Instrumentregler, um den Klang einzustellen, oder **Samples** für einen Sample Player. Wähle in den DX7-Instrumentreglern **Bank** und **Preset**. Mit den Pfeilen neben der jeweiligen Auswahlliste wechselst du zur vorherigen oder nächsten verfügbaren Bank oder zum vorherigen oder nächsten Preset. Mit der Lupe kannst du ab zwei Zeichen nach Bank- und Presetnamen suchen. Ein Treffer setzt beide Auswahllisten. Die Anzeige zeigt Banknummer, Presetnummer und Klangnamen in einer Zeile. Preset 00 spielt die im Editor gespeicherte Stimme. **Stimme bearbeiten** wirkt auf neue Noten. Exportiere beim Spielen eine Stimme oder speichere eine Bank in der gemeinsamen Bibliothek. Stoppe die Instrumente für **In Instanz ablegen**. Unter **Bänke verwalten** kannst du die **Bibliothek öffnen** oder einzelne SysEx-Stimmen und Bänke mit 32 Stimmen auf den Plätzen 1–16 importieren. Nach einer Änderung erscheint **Speichern**. Beim Wechsel zwischen den Mix-Seiten spielt der Song weiter. Mit **Performance speichern** sicherst du die Instrumente, ihre Verbindungen und den Mix zusammen.`
    },
    french: {
      title: "Mixage",
      markdown: `Dans **Rack**, ajoutez un instrument et affectez-lui un canal MIDI. Ouvrez **Routage** pour relier sa sortie à un effet ou au Master. Lancez le morceau et équilibrez les niveaux à l’oreille dans le **Mixeur**.

Sélectionnez un instrument dans le **Rack compact**. Ouvrez ses commandes pour régler le son, ou choisissez **Échantillons** pour un Sample Player. Dans les commandes DX7, choisissez **Banque** et **Préréglage**. Les flèches de chaque sélecteur permettent de parcourir les banques ou les préréglages disponibles. Cliquez sur la loupe et saisissez au moins deux caractères pour rechercher un nom de banque ou de préréglage. Choisissez un résultat pour régler les deux sélecteurs. L’afficheur indique les numéros de banque et de préréglage suivis du nom du son sur une seule ligne. Le préréglage 00 joue la voix enregistrée dans l’éditeur. **Modifier la voix** agit sur les nouvelles notes. Exportez une voix ou enregistrez une banque dans la bibliothèque pendant la lecture. Arrêtez les instruments pour **Placer dans l’instance**. Dans **Gérer les banques**, choisissez **Ouvrir la bibliothèque** ou importez une voix ou une cartouche SysEx de 32 voix aux emplacements 1 à 16. **Enregistrer** apparaît après une modification de cartouche. La lecture continue quand vous changez de page de mixage. **Enregistrer performance** conserve ensemble les instruments, leurs connexions et le mixage.`
    },
    spanish: {
      title: "Mezcla",
      markdown: `En **Rack**, añade un instrumento y asígnale un canal MIDI. Abre **Rutas** para conectar su salida a un efecto o al Máster. Reproduce la canción y equilibra los niveles de oído en el **Mezclador**.

Selecciona un instrumento en **Rack compacto**. Abre sus controles para ajustar el sonido, o elige **Muestras** si usas un Sample Player. Elige **Banco** y **Preajuste** en los controles DX7. Las flechas de cada selector permiten recorrer los bancos o los preajustes disponibles. Usa la lupa y escribe al menos dos caracteres para buscar nombres de bancos y preajustes. Elige un resultado para ajustar ambos selectores. La pantalla muestra los números de banco y de preajuste junto al nombre del sonido en una sola línea. El preajuste 00 reproduce la voz guardada en el editor. **Editar voz** afecta a las notas nuevas. Exporta una voz o guarda un banco en la biblioteca compartida durante la reproducción. Detén los instrumentos para **Guardar en instancia**. En **Gestionar bancos**, elige **Abrir biblioteca** o importa una voz o un cartucho SysEx de 32 voces en las ranuras 1–16. **Guardar** aparece tras un cambio de cartucho. La canción sigue sonando cuando cambias de página de mezcla. **Guardar performance** conserva juntos los instrumentos, sus conexiones y la mezcla.`
    }
  },
  perform_mixer: {
    english: {
      title: "Mixer",
      markdown: `Set each strip’s level with its dB fader and place it in stereo with pan or balance. **Mute** silences a strip. **Solo** lets you hear it in isolation. You can adjust these controls, existing sends and insert **Bypass** during playback.

Scroll the strips to reach more channels. **Master** stays on the right and controls everything routed through it. The stereo **Audio Output** meter also includes strips routed directly to the speakers. If sound remains when Master is muted, check strips marked **Direct Audio Output**.

${mixerMidiHelp.english}`
    },
    german: {
      title: "Mischpult",
      markdown: `Stelle den Pegel jedes Kanalzugs mit dem dB-Fader ein und platziere ihn mit Panorama oder Balance im Stereobild. **Stumm** schaltet den Kanal stumm. Mit **Solo** hörst du ihn einzeln. Diese Regler, vorhandene Sends und den **Bypass** von Insert-Effekten kannst du während der Wiedergabe bedienen.

Scrolle seitlich, um weitere Kanäle zu erreichen. Der **Master** bleibt rechts und regelt alle über ihn geführten Signale. Die Stereoanzeige **Audioausgang** erfasst auch Kanäle, die direkt zu den Lautsprechern führen. Hörst du bei stummgeschaltetem Master noch etwas, prüfe die Kanäle mit der Kennzeichnung **Direkter Audioausgang**.

${mixerMidiHelp.german}`
    },
    french: {
      title: "Mixeur",
      markdown: `Réglez le niveau de chaque tranche avec son fader en dB et placez-la dans l’image stéréo avec le panoramique ou la balance. **Muet** coupe la tranche. **Solo** permet de l’écouter seule. Pendant la lecture, vous pouvez aussi régler les envois existants et utiliser le **Bypass** des inserts.

Faites défiler les tranches pour accéder aux autres canaux. Le **Master** reste à droite et règle tous les signaux qui le traversent. Le vumètre stéréo **Sortie audio** inclut aussi les tranches reliées directement aux enceintes. Si vous entendez encore du son après avoir coupé le Master, vérifiez les tranches marquées **Sortie audio directe**.

${mixerMidiHelp.french}`
    },
    spanish: {
      title: "Mezclador",
      markdown: `Ajusta el nivel de cada canal con su fader en dB y sitúalo en el campo estéreo con el panorama o el balance. **Silenciar** corta el sonido del canal. **Solo** permite escucharlo de forma aislada. Durante la reproducción también puedes ajustar los envíos existentes y usar **Bypass** en los efectos de inserción.

Desplázate horizontalmente para ver más canales. El **Máster** permanece a la derecha y controla las señales que pasan por él. El medidor estéreo **Salida de audio** incluye también los canales conectados directamente a los altavoces. Si oyes sonido con el Máster silenciado, revisa los canales marcados como **Salida de audio directa**.

${mixerMidiHelp.spanish}`
    }
  },
  perform_rack: {
    english: {
      title: "Rack",
      markdown: `Stop the instruments, choose **Add instrument/effect**, then select a saved patch. For a note-triggered instrument, set the MIDI channel to match its track or keyboard. Continuous instruments such as effects run when the engine starts. Drag the handle on a rack card to reorder it within its group.

${performanceControllerHelp("english", "rack")}`
    },
    german: {
      title: "Rack",
      markdown: `Stoppe die Instrumente und wähle über **Instrument/Effekt hinzufügen** einen gespeicherten Patch. Stelle bei einem durch Noten ausgelösten Instrument den MIDI-Kanal der zugehörigen Spur oder Klaviatur ein. Kontinuierliche Instrumente wie Effekte laufen, sobald die Engine startet. Ziehe eine Rack-Karte an ihrem Griff, um sie innerhalb ihrer Gruppe zu verschieben.

${performanceControllerHelp("german", "rack")}`
    },
    french: {
      title: "Rack",
      markdown: `Arrêtez les instruments, puis choisissez un patch enregistré avec **Ajouter un instrument/effet**. Pour un instrument déclenché par des notes, réglez le canal MIDI sur celui de la piste ou du clavier. Les instruments continus, comme les effets, fonctionnent dès le démarrage du moteur. Déplacez une carte par sa poignée pour changer sa place dans le groupe.

${performanceControllerHelp("french", "rack")}`
    },
    spanish: {
      title: "Rack",
      markdown: `Detén los instrumentos, pulsa **Añadir instrumento/efecto** y elige un patch guardado. Para un instrumento que se activa con notas, selecciona el mismo canal MIDI que su pista o teclado. Los instrumentos continuos, como los efectos, funcionan desde que arranca el motor. Arrastra el asa de una tarjeta para cambiar su posición dentro del grupo.

${performanceControllerHelp("spanish", "rack")}`
    }
  },
  perform_routing: {
    english: {
      title: "Routing",
      markdown: `${routingOverviewHelp.english}

Follow the cables from an instrument’s output through any effects to **Master** or **Audio Output**. You can inspect connections while the song plays. Stop the instruments to change them. Click an output socket, choose the connection type, then click a highlighted input. Select a cable to inspect its channel mapping. To move a card, focus its heading and press the arrow keys. Hold Shift for one-pixel steps. Choose **Auto layout** to replace saved card positions. Drag effect cards into a row or stack. The purple insert jacks move to facing edges as you drag. Use the strip’s numbered insert list to change processing order.

Use an insert for an effect in series with one strip. Use a send to share a return effect across strips. **Check routing** lists errors and warnings. Select an issue to locate the affected card or cable. If the report shows a feedback loop, remove or redirect the connection that sends audio back into its own path.`
    },
    german: {
      title: "Routing",
      markdown: `${routingOverviewHelp.german}

Verfolge die Kabel vom Instrumentenausgang über mögliche Effekte bis zum **Master** oder **Audioausgang**. Du kannst die Verbindungen während der Wiedergabe prüfen. Stoppe die Instrumente, um Verbindungen zu ändern. Klicke auf eine Ausgangsbuchse, wähle die Verbindungsart und klicke dann auf einen hervorgehobenen Eingang. Wähle ein Kabel aus, um seine Kanalzuordnung zu sehen. Um eine Karte zu verschieben, fokussiere ihre Überschrift und drücke die Pfeiltasten. Mit gedrückter Umschalttaste verschiebst du sie pixelweise. Mit **Automatisch anordnen** ersetzt du die gespeicherten Kartenpositionen. Ziehe die Effektkarten neben- oder untereinander. Die Insert-Buchsen der violetten Kabel wandern dabei auf die einander zugewandten Kanten. Ändere die Signalreihenfolge in der nummerierten Insert-Liste des Kanalzugs.

Ein Insert schaltet einen Effekt in Reihe mit einem Kanalzug. Über Sends können mehrere Kanäle denselben Effektweg nutzen. **Routing prüfen** listet Fehler und Warnungen auf. Wähle einen Eintrag, um die betroffene Karte oder das Kabel zu finden. Bei einer Rückkopplung entfernst du die Verbindung, die das Signal in seinen eigenen Pfad zurückführt, oder wählst ein anderes Ziel.`
    },
    french: {
      title: "Routage",
      markdown: `${routingOverviewHelp.french}

Suivez les câbles depuis la sortie d’un instrument, à travers les effets éventuels, jusqu’au **Master** ou à la **Sortie audio**. Vous pouvez examiner les connexions pendant la lecture. Arrêtez les instruments pour les modifier. Cliquez sur une prise de sortie, choisissez le type de connexion, puis cliquez sur une entrée en surbrillance. Sélectionnez un câble pour voir les canaux reliés. Pour déplacer une carte, placez le focus sur son titre et utilisez les flèches. Maintenez Maj pour la déplacer d’un pixel à la fois. Choisissez **Disposition automatique** pour remplacer les positions enregistrées. Placez les cartes d’effet côte à côte ou l’une au-dessus de l’autre. Les prises des câbles violets se déplacent sur les bords qui se font face. Utilisez la liste numérotée des inserts de la tranche pour modifier l’ordre de traitement.

Un insert place un effet en série sur une tranche. Un envoi permet à plusieurs tranches de partager le même retour d’effet. **Vérifier le routage** affiche les erreurs et les avertissements. Sélectionnez un message pour retrouver la carte ou le câble concerné. En cas de boucle, supprimez ou redirigez la connexion qui renvoie le signal dans son propre chemin.`
    },
    spanish: {
      title: "Rutas",
      markdown: `${routingOverviewHelp.spanish}

Sigue los cables desde la salida de un instrumento, pasando por sus efectos, hasta el **Máster** o la **Salida de audio**. Puedes examinar las conexiones durante la reproducción. Detén los instrumentos para modificarlas. Pulsa en un conector de salida, elige el tipo de conexión y pulsa en una de las entradas resaltadas. Selecciona un cable para ver qué canales conecta. Para mover una tarjeta, lleva el foco a su título y usa las flechas. Mantén Mayús para moverla un píxel cada vez. Elige **Distribuir automáticamente** para reemplazar las posiciones guardadas. Coloca las tarjetas de efectos en fila o en columna. Los conectores de los cables morados se sitúan en los bordes enfrentados al mover las tarjetas. Usa la lista numerada de inserciones del canal para cambiar el orden de procesamiento.

Una inserción coloca un efecto en serie en un canal. Un envío permite que varios canales compartan el mismo retorno de efecto. **Comprobar rutas** muestra errores y avisos. Selecciona uno para localizar la tarjeta o el cable afectado. Si aparece un bucle de realimentación, elimina o redirige la conexión que devuelve la señal a su propia ruta.`
    }
  }
};
