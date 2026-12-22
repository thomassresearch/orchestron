import { singerAuthoring } from "../api/singer";
import { vocalCopy } from "../components/sequencer/vocalCopy";
import { ENGINE_STATS_COPY } from "./engineStatsCopy";
import type { GuiLanguage } from "../types";
import { controllerStepHelp } from "./helpDocumentationControllerSteps";
import { drummerRatchetHelp } from "./helpDocumentationDrummerRatchets";
import { melodicStrumHelp } from "./helpDocumentationMelodicStrum";
import { sequencerTimingHelp } from "./helpDocumentationSequencerTiming";
import { patternWorkspaceHelp } from "./helpDocumentationPatternWorkspace";
import { independentPlaybackHelp } from "./helpDocumentationIndependentPlayback";
import { materialCopy } from "../components/clipArranger/materialCopy";
import { scratchCopy } from "../components/sequencer/scratchpadCopy";
import { clipArrangerHelp, songMaterialsHelp } from "./helpDocumentationClipArranger";
import { arrangementHelp } from "./arrangementHelp";
import { arpeggiatorHelp } from "./helpDocumentationArpeggiator";
import { scoreHelp } from "./helpDocumentationScore";
import { markovCopy } from "./markovCopy";
import { collapsiblePanelHelp } from "./helpDocumentationPanels";
import { performanceControllerHelp } from "./helpDocumentationPerformanceControllers";
import { audioRoutingHelp } from "./helpDocumentationAudio";
import type { HelpDocumentAppendixSet, HelpDocumentSet, SequencerHelpDocId } from "./helpDocumentationTypes";

function singerHelp(language: GuiLanguage) {
  const copy = vocalCopy(language);
  const text = singerAuthoring()
    ? [copy("help"), copy("timingHelp"), copy("repairHelp"), copy("expressionHelp"), copy("phoneHint"), copy("choirHelp"), copy("playbackHelp"), copy("rehearse"), copy("paired")]
    : [copy("reader")];
  return "\n\n" + text.join("\n\n");
}

const scratchpadHelp = {
  english: "Open Scratchpad in Arrange beside Song Materials. Right-click a keyboard key and choose **Memorize** for the Autochord or root. **Last played** recalls a previous voicing if it changed.\n\nHold a badge or its speaker to hear the saved pitches and velocity through the selected keyboard, even when closed. Release to stop. Space and Enter also work. The engine starts if needed without starting the song.\n\nDrag badges to reorder them, onto a melodic step to replace its note and chord, or into Score to place all pitches at one snapped time for one grid step. **Score only** means a melodic step cannot reproduce the pitches. The list stays in this browser across performances. Use **Copy all** for plain text.",
  german: "Der Notizblock befindet sich in der Arranger-Ansicht neben der Materialsammlung. Rechtsklick auf eine Klaviertaste und **Merken** für den Autoakkord oder Grundton wählen. **Zuletzt gespielt** bietet bei Änderungen die vorherigen Töne an.\n\nEintrag oder Lautsprecher gedrückt halten, um die gespeicherten Töne und Anschlagstärken über die gewählte Klaviatur zu hören, auch bei geschlossener Klaviatur. Loslassen beendet die Vorschau. Leertaste und Eingabetaste funktionieren ebenfalls. Bei Bedarf startet die Audio-Engine ohne Songwiedergabe.\n\nEinträge zum Sortieren ziehen, auf einen Melodieschritt ziehen, um Note und Akkord zu ersetzen, oder im Score-Raster alle Töne gleichzeitig für einen Rasterschritt einsetzen. **Nur Score** kennzeichnet Töne, die ein Melodieschritt nicht exakt wiedergeben kann. Die Liste bleibt in diesem Browser über Performances hinweg erhalten. **Alle kopieren** kopiert den Text.",
  french: "Ouvrez le bloc-notes dans la vue Arrangement, à côté de la bibliothèque de matériaux. Faites un clic droit sur une touche et choisissez **Mémoriser** pour l’accord automatique ou la fondamentale. **Dernier jeu** rappelle les notes précédentes si elles ont changé.\n\nMaintenez une entrée ou son haut-parleur pour écouter les notes et la vélocité mémorisées sur le clavier sélectionné, même fermé. Relâchez pour arrêter. Espace et Entrée fonctionnent aussi. Le moteur démarre si nécessaire sans lancer le morceau.\n\nDéplacez les entrées pour les réordonner, remplacer la note et l’accord d’un pas mélodique ou insérer toutes les notes ensemble pour un pas de grille dans Score. **Score uniquement** indique que le pas mélodique ne peut pas reproduire ces notes. La liste reste dans ce navigateur entre les performances. **Tout copier** copie le texte.",
  spanish: "Abre el bloc de notas en la vista de arreglo junto a la biblioteca de materiales. Haz clic derecho en una tecla y elige **Memorizar** para el acorde automático o la fundamental. **Última interpretación** recupera las notas anteriores si cambiaron.\n\nMantén pulsada una entrada o su altavoz para escuchar las notas y la velocidad guardadas en el teclado seleccionado, incluso cerrado. Suelta para detener. También puedes usar Espacio o Intro. El motor arranca si hace falta sin iniciar la canción.\n\nArrastra las entradas para ordenarlas, reemplazar la nota y el acorde de un paso melódico o insertar todas las notas juntas durante un paso de la cuadrícula Score. **Solo Score** indica que un paso melódico no puede reproducir esas notas. La lista se conserva en este navegador entre actuaciones. **Copiar todo** copia el texto."
};

export const sequencerHelpDocuments: HelpDocumentSet<SequencerHelpDocId> = {
  sequencer_mixer: {
    english: { title: "Mixer", markdown: audioRoutingHelp.english },
    german: { title: "Mischpult", markdown: audioRoutingHelp.german },
    french: { title: "Mixeur", markdown: audioRoutingHelp.french },
    spanish: { title: "Mezclador", markdown: audioRoutingHelp.spanish }
  },
  sequencer_song_materials: {
    english: { title: materialCopy.english.title, markdown: songMaterialsHelp.english },
    german: { title: materialCopy.german.title, markdown: songMaterialsHelp.german },
    french: { title: materialCopy.french.title, markdown: songMaterialsHelp.french },
    spanish: { title: materialCopy.spanish.title, markdown: songMaterialsHelp.spanish },
  },
  sequencer_scratchpad: {
    english: { title: scratchCopy.english.title, markdown: scratchpadHelp.english },
    german: { title: scratchCopy.german.title, markdown: scratchpadHelp.german },
    french: { title: scratchCopy.french.title, markdown: scratchpadHelp.french },
    spanish: { title: scratchCopy.spanish.title, markdown: scratchpadHelp.spanish },
  },
  sequencer_clip_arranger: {
    english: { title: "Multitrack Arranger", markdown: clipArrangerHelp.english },
    german: { title: "Mehrspur-Arranger", markdown: clipArrangerHelp.german },
    french: { title: "Arrangeur multipiste", markdown: clipArrangerHelp.french },
    spanish: { title: "Arreglador multipista", markdown: clipArrangerHelp.spanish }
  },
  sequencer_score_sequencer: {
    english: { title: "Score Sequencer", markdown: scoreHelp.english + singerHelp("english") },
    german: { title: "Score-Sequenzer", markdown: scoreHelp.german + singerHelp("german") },
    french: { title: "Séquenceur de partition", markdown: scoreHelp.french + singerHelp("french") },
    spanish: { title: "Secuenciador de partitura", markdown: scoreHelp.spanish + singerHelp("spanish") }
  },
  sequencer_instrument_rack: {
    english: {
      title: "Instrument Rack",
      markdown: `## Instrument Rack

In **Mix → Rack**, choose **Add instrument/effect**, expand a category and select a name to add its card. Adjust its controls directly on the card. Open **Project** for the performance name, description and file actions.

Controller Group is optional for every type (up to 128 characters). Surrounding whitespace is ignored; names are case-sensitive and scoped to each instrument. Matching names share a thin labeled border. Groups follow their first occurrence in patch-node order, and controls retain their order within each group. Blank groups remain unbordered. Groups stay expanded. Perform adapts to window resizing and browser zoom while retaining rack, group and controller order. Group borders fit their controls closely. Within 5% of the shortest group layout, it favors less empty space inside groups and horizontal rows. Spare space stays outside group borders. Focus and unfinished value edits are preserved. Group names do not change sound, values or MIDI assignments.

- Set the performance name and description in **Project**.
- The description shows three automatically wrapped lines. Scroll vertically for longer text, or hover over the field to see the full description.
- Load and save performance presets.
- Assign saved patches to MIDI channels.
- Note-triggered and continuous instruments are separated by a thin line. While the instrument engine is stopped, drag a card’s \`::\` handle within its group; drop on the upper/lower half to insert before/after. Focus the handle and use ↑/↓ for keyboard reordering. Escape cancels a drag.
- The compact rack and mixer follow the same order, with Master pinned and insert chains unchanged. Autosave, Save/Load, Clone, and native export/import preserve the order.
- Open a slot's patch picker to browse collapsed instrument-type groups, or search names and descriptions across all types after at least four characters and a 500 ms typing pause. Templates are excluded.
- Start and stop instrument engine transport.
- Import/export sequencer configuration JSON.`
    },
    german: {
      title: "Instrument Rack",
      markdown: `## Instrument Rack

Wähle unter **Mix → Rack** die Schaltfläche **Instrument/Effekt hinzufügen**, klappe eine Kategorie auf und wähle den Namen. Die Regler stehen direkt auf der neuen Karte. **Projekt** enthält den Namen, die Beschreibung und die Dateiaktionen.

Die Reglergruppe ist für jeden Typ optional (bis zu 128 Zeichen). Leerzeichen am Anfang und Ende werden ignoriert; Groß-/Kleinschreibung wird unterschieden. Gruppen gelten pro Instrument. Gleiche Namen erhalten einen dünnen beschrifteten Rahmen. Gruppen folgen ihrem ersten Auftreten in der Knotenreihenfolge; innerhalb jeder Gruppe bleibt die Reglerreihenfolge erhalten. Leere Gruppen bleiben ohne Rahmen. Gruppen bleiben aufgeklappt. Perform passt sich an Fenstergröße und Browser-Zoom an; die Reihenfolge von Rack, Gruppen und Reglern bleibt erhalten. Gruppenrahmen umschließen die Regler eng. Bei höchstens 5% zusätzlicher Höhe gegenüber dem kürzesten Gruppenlayout werden weniger Leerraum innerhalb der Gruppen und horizontale Reihen bevorzugt. Freier Platz bleibt außerhalb der Gruppenrahmen. Fokus und noch nicht übernommene Werteingaben bleiben erhalten. Gruppennamen ändern weder Klang noch Werte oder MIDI-Zuweisungen.

- Performance-Name und Beschreibung unter **Projekt** festlegen.
- Die Beschreibung zeigt drei Zeilen mit automatischem Zeilenumbruch. Längeren Text vertikal scrollen oder mit der Maus über das Feld fahren, um die vollständige Beschreibung anzuzeigen.
- Performance-Presets laden und speichern.
- Gespeicherte Patches MIDI-Kanälen zuweisen.
- Notengesteuerte und kontinuierliche Instrumente sind durch eine dünne Linie getrennt. Bei gestoppter Instrument-Engine eine Karte am \`::\`-Griff innerhalb ihrer Gruppe ziehen; die obere/untere Hälfte fügt davor/dahinter ein. Den Griff fokussieren und ↑/↓ für die Tastaturbedienung verwenden. Escape bricht das Ziehen ab.
- Kompaktes Rack und Mixer folgen derselben Reihenfolge; Master bleibt fixiert und Insert-Ketten bleiben unverändert. Autosave, Speichern/Laden, Klonen und nativer Export/Import erhalten die Reihenfolge.
- Die Patch-Auswahl eines Rack-Platzes öffnen, um eingeklappte Instrumententyp-Gruppen zu durchsuchen. Ab vier Zeichen und nach 500 ms Tipp-Pause werden Namen und Beschreibungen über alle Typen hinweg durchsucht. Vorlagen sind ausgeschlossen.
- Instrument-Engine starten/stoppen.
- Sequencer-Konfiguration als JSON importieren/exportieren.`
    },
    french: {
      title: "Rack instrument",
      markdown: `## Rack instrument

Dans **Mixage → Rack**, choisissez **Ajouter un instrument/effet**, dépliez une catégorie et sélectionnez un nom. Réglez ses commandes directement sur la nouvelle fiche. **Projet** contient le nom, la description et les commandes de fichiers.

Le groupe de contrôleurs est facultatif pour chaque type (128 caractères maximum). Les espaces aux extrémités sont ignorés ; les noms sont sensibles à la casse et propres à chaque instrument. Un même nom réunit les contrôleurs dans un cadre fin nommé. Les groupes suivent leur première occurrence dans l’ordre des nœuds ; les contrôleurs conservent leur ordre dans chaque groupe. Un groupe vide reste sans cadre. Les groupes restent ouverts. Perform s’adapte au redimensionnement de la fenêtre et au zoom du navigateur en conservant l’ordre du rack, des groupes et des contrôleurs. Les cadres restent ajustés aux contrôleurs. Avec au plus 5% de hauteur supplémentaire par rapport à la disposition de groupes la plus courte, il privilégie moins d’espace vide dans les groupes et des rangées horizontales. L’espace restant reste hors des cadres. Le focus et les valeurs en cours de saisie sont conservés. Les groupes ne modifient ni le son, ni les valeurs, ni les affectations MIDI.

- Définir le nom et la description dans **Projet**.
- La description affiche trois lignes avec retour automatique à la ligne. Faites défiler verticalement les textes plus longs ou survolez le champ pour voir la description complète.
- Charger et enregistrer des presets de performance.
- Affecter des patches sauvegardés à des canaux MIDI.
- Une ligne fine sépare les instruments déclenchés par des notes des instruments continus. Lorsque le moteur est arrêté, faites glisser une carte par sa poignée \`::\` dans son groupe ; déposez-la sur la moitié supérieure/inférieure pour l’insérer avant/après. Sélectionnez la poignée et utilisez ↑/↓ pour réordonner au clavier. Échap annule le déplacement.
- Le rack compact et le mixeur suivent le même ordre ; Master reste fixe et les chaînes d’inserts restent inchangées. La sauvegarde automatique, l’enregistrement/chargement, le clonage et l’export/import natif conservent cet ordre.
- Ouvrir le sélecteur de patch d'un emplacement pour parcourir les groupes repliés par type d'instrument, ou rechercher dans les noms et descriptions de tous les types après au moins quatre caractères et une pause de saisie de 500 ms. Les modèles sont exclus.
- Démarrer/arrêter le moteur instrument.
- Import/export JSON de configuration séquenceur.`
    },
    spanish: {
      title: "Rack de instrumentos",
      markdown: `## Rack de instrumentos

El grupo de controles es opcional para todos los tipos (máximo 128 caracteres). Se ignoran los espacios iniciales y finales; los nombres distinguen mayúsculas y pertenecen a cada instrumento. Los nombres iguales comparten un borde fino con etiqueta. Los grupos siguen su primera aparición en el orden de nodos; los controles conservan su orden dentro de cada grupo. Los grupos vacíos no tienen borde. Los grupos permanecen abiertos. Perform se adapta al tamaño de la ventana y al zoom del navegador conservando el orden del rack, los grupos y los controles. Los bordes se ajustan a los controles. Con hasta un 5% de altura adicional respecto a la disposición de grupos más baja, prioriza menos espacio vacío dentro de los grupos y filas horizontales. El espacio sobrante queda fuera de los bordes. Se conservan el foco y los valores que se están editando. Los grupos no modifican el sonido, los valores ni las asignaciones MIDI.

En **Mezcla → Rack**, pulsa **Añadir instrumento/efecto**, abre una categoría y elige un nombre. Ajusta los controles en la nueva tarjeta. **Proyecto** contiene el nombre, la descripción y las acciones de archivo.

- Define nombre y descripción de performance.
- La descripción muestra tres líneas con ajuste automático de texto. Desplázate verticalmente para leer textos más largos o pasa el ratón sobre el campo para ver la descripción completa.
- Carga y guarda presets de performance.
- Asigna patches guardados a canales MIDI.
- Una línea fina separa los instrumentos activados por notas de los continuos. Con el motor detenido, arrastra una tarjeta por su asa \`::\` dentro de su grupo; suéltala en la mitad superior/inferior para insertarla antes/después. Enfoca el asa y usa ↑/↓ para reordenar con el teclado. Escape cancela el arrastre.
- El rack compacto y el mezclador siguen el mismo orden; Master permanece fijo y las cadenas de inserciones no cambian. El guardado automático, guardar/cargar, clonar y la exportación/importación nativa conservan el orden.
- Abre el selector de patch de una ranura para explorar grupos contraídos por tipo de instrumento, o buscar en nombres y descripciones de todos los tipos tras escribir al menos cuatro caracteres y hacer una pausa de 500 ms. Las plantillas quedan excluidas.
- Inicia y detiene el motor de instrumentos.
- Importa/exporta JSON de configuración del secuenciador.`
    }
  },
  sequencer_tracks: {
    english: {
      title: "Melodic Sequencers",
      markdown: `## Melodic Sequencers

Click the pen beside the device name to rename it. Save/Enter applies; Cancel/Escape discards. Clicking elsewhere does not save. Names must be nonempty, use at most 65 Unicode characters, contain no HTML or angle brackets, and be unique across all devices in the performance (ignoring case and surrounding whitespace). Names retain their capitalization and survive save/load and JSON/ZIP export/import. Existing imported names remain intact until renamed.

Program step-based melodic or rhythmic patterns.

- Add/remove melodic sequencers.
- In Live, use \`Sync To\` to restart a melodic pattern whenever another Live pattern starts its cycle. Both must be launched in Live. Song playback and Play edit ignore this setting.
- Reorder melodic sequencers by dragging the \`::\` handle on each sequencer card.
- Copy a pattern pad by dragging one pad and dropping it onto another pad (copies notes and pad scale/mode settings).
- Pad edge transpose buttons (\`-\` / \`+\`):
- Short click: transpose the stored notes to the previous/next degree within the current scale (scale root and mode stay the same), and update configured step chords to matching diatonic chord types for the transposed step when available.
- Long press: move the pad tonic to the previous/next degree (key-step transpose), keep the mode, and update the pad scale root.
- Set per-step notes or rests.
- Choose per-step chords, including the standard \`5\` power chord (root + perfect fifth), with diatonic/chromatic status based on the current mode.
- Drag a step \`::\` handle onto another step (including steps in other melodic sequencers) to copy step note/chord/velocity settings.
- Control global BPM and running state.`
    },
    german: {
      title: "Melodische Sequencer",
      markdown: `## Melodische Sequencer

Zum Umbenennen auf den Stift neben dem Gerätenamen klicken. Speichern/Enter übernimmt, Abbrechen/Escape verwirft den Entwurf. Ein Klick außerhalb speichert nicht. Namen dürfen nicht leer sein, höchstens 65 Unicode-Zeichen enthalten und weder HTML noch spitze Klammern verwenden. Sie müssen für alle Geräte der Performance eindeutig sein; Groß-/Kleinschreibung und äußere Leerzeichen werden dabei ignoriert. Die Schreibweise bleibt erhalten, auch beim Speichern/Laden und JSON/ZIP-Export/Import. Vorhandene importierte Namen bleiben bis zum Umbenennen erhalten.

Programmiert schrittbasierte melodische oder rhythmische Patterns.

- Melodische Sequencer hinzufuegen/entfernen.
- Mit \`Sync zu\` startet ein Melodiemuster bei jedem Zyklusbeginn des gewählten Sequenzers neu. Beide müssen in Live gestartet werden. Song und Bearbeitungsvorschau bleiben unabhängig.
- Reihenfolge der melodischen Sequencer per Drag-and-drop am \`::\`-Handle jeder Sequencer-Karte aendern.
- Ein Pattern-Pad per Drag-and-drop auf ein anderes Pad ziehen, um es zu kopieren (kopiert Noten sowie Pad-Skala/Modus-Einstellungen).
- Transpositions-Tasten am Pad-Rand (\`-\` / \`+\`):
- Kurzer Klick: gespeicherte Noten zur vorherigen/nächsten Stufe innerhalb der aktuellen Skala verschieben (Grundton und Modus bleiben gleich) und konfigurierte Step-Akkorde auf passende diatonische Akkordtypen für den transponierten Schritt aktualisieren (falls verfügbar).
- Langer Klick: Tonika zur vorherigen/nächsten Stufe verschieben (Key-Step-Transpose), Modus beibehalten und Pad-Grundton der Skala aktualisieren.
- Pro Schritt Noten oder Pausen setzen.
- Pro Schritt Akkorde waehlen, inklusive des standardmaessigen \`5\`-Powerchords (Grundton + reine Quinte); der diatonisch/chromatisch-Status richtet sich nach dem aktuellen Modus.
- Einen Schritt am \`::\`-Handle auf einen anderen Schritt ziehen (auch in anderen melodischen Sequencern), um Noten-/Akkord-/Velocity-Einstellungen zu kopieren.
- Globales BPM und Laufstatus steuern.`
    },
    french: {
      title: "Sequenceurs melodiques",
      markdown: `## Sequenceurs melodiques

Cliquez sur le stylo à droite du nom pour le modifier. Enregistrer/Entrée applique ; Annuler/Échap abandonne. Cliquer ailleurs ne sauvegarde pas. Le nom doit être non vide, comporter au maximum 65 caractères Unicode, sans HTML ni chevrons, et être unique parmi tous les appareils de la performance, sans tenir compte de la casse ni des espaces aux extrémités. La casse est conservée, ainsi que les noms lors de l’enregistrement, du chargement et de l’export/import JSON/ZIP. Les noms importés existants restent intacts jusqu’à leur modification.

Programme des patterns mélodiques ou rythmiques par pas.

- Ajouter/supprimer des sequenceurs melodiques.
- Regler canal MIDI, gamme, mode, mesure/grille et ratio de temps propres a chaque sequenceur melodique.
- Dans Live, \`Sync vers\` relance le motif mélodique à chaque cycle du séquenceur choisi. Lancez les deux dans Live. Le morceau et la préécoute des modifications restent indépendants.
- Reordonner les sequenceurs melodiques par glisser-deposer avec la poignee \`::\` de chaque carte.
- Utiliser les pads #1..#8 pour file d'attente sur les sequenceurs en lecture et changement immediat sur les sequenceurs arretes.
- Copier un pad de pattern en le glissant-deposant sur un autre pad (copie les notes et les réglages de gamme/mode du pad).
- Le ratio de temps change seulement la vitesse de lecture face au transport partage ; la longueur stockee du pad, la mesure et la grille restent identiques.
- Boutons de transposition sur le bord du pad (\`-\` / \`+\`) :
- Clic court : transpose les notes stockées vers le degré précédent/suivant dans la gamme actuelle (tonique et mode inchangés) et met à jour les accords de pas configurés vers des types d'accords diatoniques correspondants pour le pas transposé quand c'est possible.
- Appui long : déplace la tonique du pad vers le degré précédent/suivant (transposition par degré), conserve le mode et met à jour la tonique de la gamme du pad.
- Définir note ou silence par pas.
- Choisir des accords par pas, y compris le power chord standard \`5\` (fondamentale + quinte juste), avec statut diatonique/chromatique selon le mode actuel.
- Glisser la poignee \`::\` d'un pas sur un autre pas (y compris dans un autre sequenceur melodique) pour copier les reglages note/accord/velocite du pas.
- Contrôler BPM global et état de lecture.`
    },
    spanish: {
      title: "Secuenciadores melodicos",
      markdown: `## Secuenciadores melodicos

Haz clic en el lápiz a la derecha del nombre para editarlo. Guardar/Enter aplica; Cancelar/Escape descarta. Hacer clic fuera no guarda. El nombre no puede estar vacío, debe tener como máximo 65 caracteres Unicode, no puede contener HTML ni corchetes angulares y debe ser único entre todos los dispositivos de la interpretación, sin distinguir mayúsculas ni espacios en los extremos. Se conservan las mayúsculas y los nombres al guardar, cargar y exportar/importar JSON/ZIP. Los nombres importados existentes se mantienen hasta que se renombren.

Programa patrones melódicos o rítmicos por pasos.

- Agrega/elimina secuenciadores melodicos.
- Ajusta canal MIDI, escala, modo, metrica/cuadricula y relacion de pulso propias de cada secuenciador melodico.
- En Live, \`Sync con\` reinicia el patrón melódico al inicio de cada ciclo del secuenciador elegido. Inicia ambos en Live. La canción y la escucha de cambios siguen independientes.
- Reordena los secuenciadores melodicos arrastrando el asa \`::\` en cada tarjeta.
- Usa pads #1..#8 para cambios en cola en secuenciadores en reproduccion y cambios inmediatos en secuenciadores detenidos.
- Copia un pad de patrón arrastrándolo y soltándolo sobre otro pad (copia notas y ajustes de escala/modo del pad).
- La relacion de pulso solo cambia la velocidad frente al transporte compartido; la longitud guardada del pad, el compas y la cuadricula no cambian.
- Botones de transposición en el borde del pad (\`-\` / \`+\`):
- Clic corto: transpone las notas guardadas al grado anterior/siguiente dentro de la escala actual (la raíz y el modo no cambian) y actualiza los acordes configurados del paso a tipos de acorde diatónicos correspondientes para el paso transpuesto cuando sea posible.
- Pulsación larga: mueve la tónica del pad al grado anterior/siguiente (transposición por grado), mantiene el modo y actualiza la raíz de la escala del pad.
- Define nota o silencio por paso.
- Elige acordes por paso, incluido el power chord estandar \`5\` (raiz + quinta justa), con estado diatonico/cromatico segun el modo actual.
- Arrastra el asa \`::\` de un paso sobre otro paso (incluyendo pasos de otros secuenciadores melodicos) para copiar ajustes de nota/acorde/velocidad.
- Controla BPM global y estado de reproducción.`
    }
  },
  sequencer_track_editor: {
    english: {
      title: "Melodic Sequencer",
      markdown: `## Melodic Sequencer

Click the pen beside the device name to rename it. Save/Enter applies; Cancel/Escape discards. Clicking elsewhere does not save. Names must be nonempty, use at most 65 Unicode characters, contain no HTML or angle brackets, and be unique across all devices in the performance (ignoring case and surrounding whitespace). Names retain their capitalization and survive save/load and JSON/ZIP export/import. Existing imported names remain intact until renamed.

This help applies to one melodic sequencer card.

- Start/stop the sequencer independently while the arranger is stopped (Play starts the instrument engine when needed).
- Set MIDI channel, scale root/type and mode for note generation.
- Drag the sequencer \`::\` handle in the header to reorder melodic sequencers in the panel.
- Clear all steps for the current sequencer.
- Use pad transpose buttons for short-click degree transpose (also remaps configured step chords to matching diatonic chord types when available) and long-press tonic/key-step transpose.
- Edit each step note, hold state, and velocity.
- Set a per-step chord; the \`5\` option emits the root and perfect fifth and is marked diatonic only when both notes fit the current mode.
- Drag a step \`::\` handle onto another step (same sequencer or another melodic sequencer) to copy step note/chord/velocity settings.`
    },
    german: {
      title: "Melodischer Sequencer",
      markdown: `## Melodischer Sequencer

Zum Umbenennen auf den Stift neben dem Gerätenamen klicken. Speichern/Enter übernimmt, Abbrechen/Escape verwirft den Entwurf. Ein Klick außerhalb speichert nicht. Namen dürfen nicht leer sein, höchstens 65 Unicode-Zeichen enthalten und weder HTML noch spitze Klammern verwenden. Sie müssen für alle Geräte der Performance eindeutig sein; Groß-/Kleinschreibung und äußere Leerzeichen werden dabei ignoriert. Die Schreibweise bleibt erhalten, auch beim Speichern/Laden und JSON/ZIP-Export/Import. Vorhandene importierte Namen bleiben bis zum Umbenennen erhalten.

Diese Hilfe gilt fuer eine einzelne Karte eines melodischen Sequencers.

- Sequencer separat starten/stoppen, waehrend der Arranger gestoppt ist (Play startet die Instrument-Engine bei Bedarf).
- MIDI-Kanal, Grundton, Skalentyp und Modus für die Notenerzeugung setzen.
- Das \`::\`-Handle in der Kopfzeile ziehen, um melodische Sequencer im Panel umzusortieren.
- Alle Schritte dieses Sequencers loeschen.
- Pad-Transpositionsknöpfe für kurzen Klick (Stufentransposition; aktualisiert konfigurierte Step-Akkorde wenn möglich auf passende diatonische Akkordtypen) und langen Druck (Tonika/Key-Step-Transpose) nutzen.
- Pro Schritt Note, Hold-Zustand und Velocity bearbeiten.
- Pro Schritt einen Akkord setzen; die Option \`5\` sendet Grundton und reine Quinte und wird nur dann als diatonisch markiert, wenn beide Noten in den aktuellen Modus passen.
- Einen Schritt am \`::\`-Handle auf einen anderen Schritt ziehen (gleicher oder anderer melodischer Sequencer), um Noten-/Akkord-/Velocity-Einstellungen zu kopieren.`
    },
    french: {
      title: "Sequenceur melodique",
      markdown: `## Sequenceur melodique

Cliquez sur le stylo à droite du nom pour le modifier. Enregistrer/Entrée applique ; Annuler/Échap abandonne. Cliquer ailleurs ne sauvegarde pas. Le nom doit être non vide, comporter au maximum 65 caractères Unicode, sans HTML ni chevrons, et être unique parmi tous les appareils de la performance, sans tenir compte de la casse ni des espaces aux extrémités. La casse est conservée, ainsi que les noms lors de l’enregistrement, du chargement et de l’export/import JSON/ZIP. Les noms importés existants restent intacts jusqu’à leur modification.

Cette aide s'applique a une carte individuelle de sequenceur melodique.

- Demarrer/arreter le sequenceur independamment pendant que l'arrangeur est arrete (Play démarre le moteur audio si nécessaire).
- Régler le canal MIDI, la tonique, le type de gamme et le mode pour générer des notes.
- Glisser la poignee \`::\` de l'en-tete pour reordonner les sequenceurs melodiques dans le panneau.
- Effacer tous les pas de ce sequenceur.
- Le ratio de temps change seulement la vitesse de lecture face au transport partage ; la longueur stockee du pad, la mesure et la grille restent identiques.
- Utiliser les boutons de transposition de pad pour clic court (transposition par degré; met aussi à jour les accords de pas configurés vers des types diatoniques correspondants quand c'est possible) et appui long (tonique / transposition par degré de tonalité).
- Modifier note, état hold et vélocité pour chaque pas.
- Definir un accord par pas ; l'option \`5\` envoie la fondamentale et la quinte juste, et n'est marquee diatonique que lorsque les deux notes correspondent au mode actuel.
- Glisser la poignee \`::\` d'un pas sur un autre pas (meme sequenceur ou autre sequenceur melodique) pour copier les reglages note/accord/velocite du pas.`
    },
    spanish: {
      title: "Secuenciador melodico",
      markdown: `## Secuenciador melodico

Haz clic en el lápiz a la derecha del nombre para editarlo. Guardar/Enter aplica; Cancelar/Escape descarta. Hacer clic fuera no guarda. El nombre no puede estar vacío, debe tener como máximo 65 caracteres Unicode, no puede contener HTML ni corchetes angulares y debe ser único entre todos los dispositivos de la interpretación, sin distinguir mayúsculas ni espacios en los extremos. Se conservan las mayúsculas y los nombres al guardar, cargar y exportar/importar JSON/ZIP. Los nombres importados existentes se mantienen hasta que se renombren.

Esta ayuda se aplica a una tarjeta individual de secuenciador melodico.

- Inicia/detiene el secuenciador de forma independiente mientras el arreglador esta detenido (Play inicia el motor de audio cuando es necesario).
- Ajusta el canal MIDI, la raíz, el tipo de escala y el modo para generar notas.
- Arrastra el asa \`::\` del encabezado para reordenar los secuenciadores melodicos en el panel.
- Borra todos los pasos de este secuenciador.
- La relacion de pulso solo cambia la velocidad frente al transporte compartido; la longitud guardada del pad, el compas y la cuadricula siguen iguales.
- Usa los botones de transposición del pad para clic corto (transposición por grado; también actualiza los acordes configurados del paso a tipos diatónicos correspondientes cuando sea posible) y pulsación larga (tónica / transposición por grado tonal).
- Edita nota, estado hold y velocidad de cada paso.
- Define un acorde por paso; la opcion \`5\` emite raiz y quinta justa, y solo se marca como diatonica cuando ambas notas encajan en el modo actual.
- Arrastra el asa \`::\` de un paso sobre otro paso (mismo secuenciador u otro secuenciador melodico) para copiar ajustes de nota/acorde/velocidad.`
    }
  },
  sequencer_multitrack_arranger: {
    english: { title: "Multitrack Arranger", markdown: arrangementHelp.english },
    german: { title: "Multitrack Arranger", markdown: arrangementHelp.german },
    french: { title: "Arrangeur multipiste", markdown: arrangementHelp.french },
    spanish: { title: "Arreglador multipista", markdown: arrangementHelp.spanish }
  },
  sequencer_drummer_sequencer: {
    english: {
      title: "Drummer Sequencer",
      markdown: `## Drummer Sequencer

Click the pen beside the device name to rename it. Save/Enter applies; Cancel/Escape discards. Clicking elsewhere does not save. Names must be nonempty, use at most 65 Unicode characters, contain no HTML or angle brackets, and be unique across all devices in the performance (ignoring case and surrounding whitespace). Names retain their capitalization and survive save/load and JSON/ZIP export/import. Existing imported names remain intact until renamed.

Drum-machine style step sequencer for fixed MIDI drum keys.

- Add/remove drum rows (keys) and set each row key in the 0..127 MIDI range.
- Program steps by toggling row LEDs on/off for each step.
- Set per-cell velocity (0..127) for active hits by clicking and dragging up or down.
- Active hits show red LEDs; during playback the current-step active LEDs flash green.
- No chord editing or transposition controls are used in this sequencer type.`
    },
    german: {
      title: "Drummer-Sequencer",
      markdown: `## Drummer-Sequencer

Zum Umbenennen auf den Stift neben dem Gerätenamen klicken. Speichern/Enter übernimmt, Abbrechen/Escape verwirft den Entwurf. Ein Klick außerhalb speichert nicht. Namen dürfen nicht leer sein, höchstens 65 Unicode-Zeichen enthalten und weder HTML noch spitze Klammern verwenden. Sie müssen für alle Geräte der Performance eindeutig sein; Groß-/Kleinschreibung und äußere Leerzeichen werden dabei ignoriert. Die Schreibweise bleibt erhalten, auch beim Speichern/Laden und JSON/ZIP-Export/Import. Vorhandene importierte Namen bleiben bis zum Umbenennen erhalten.

Drum-Machine-Step-Sequencer fuer feste MIDI-Drum-Keys.

- Drum-Reihen (Keys) hinzufuegen/entfernen und MIDI-Key 0..127 setzen.
- Steps programmieren durch Ein/Aus der LED pro Reihe und Schritt.
- Velocity pro Zelle (0..127) fuer aktive Hits durch Klicken und Ziehen nach oben oder unten setzen.
- Aktive Hits sind rot; beim Abspielen blinken aktive LEDs im aktuellen Schritt gruen.
- Keine Akkord- oder Transpositionsfunktionen in diesem Sequencer-Typ.`
    },
    french: {
      title: "Séquenceur batterie",
      markdown: `## Séquenceur batterie

Cliquez sur le stylo à droite du nom pour le modifier. Enregistrer/Entrée applique ; Annuler/Échap abandonne. Cliquer ailleurs ne sauvegarde pas. Le nom doit être non vide, comporter au maximum 65 caractères Unicode, sans HTML ni chevrons, et être unique parmi tous les appareils de la performance, sans tenir compte de la casse ni des espaces aux extrémités. La casse est conservée, ainsi que les noms lors de l’enregistrement, du chargement et de l’export/import JSON/ZIP. Les noms importés existants restent intacts jusqu’à leur modification.

Séquenceur pas à pas type boîte à rythmes pour des touches MIDI fixes.

- Ajouter/supprimer des lignes de batterie et régler la touche MIDI (0..127).
- Programmer les pas en activant/désactivant les LED par ligne et par pas.
- Régler la vélocité par cellule (0..127) pour les frappes actives en cliquant et en faisant glisser vers le haut ou vers le bas.
- Les frappes actives sont rouges ; en lecture, les LED actives du pas courant clignotent en vert.
- Le ratio de temps change seulement la vitesse du motif de lignes face au transport partage.
- Pas d'édition d'accords ni de transposition pour ce type de séquenceur.`
    },
    spanish: {
      title: "Secuenciador de batería",
      markdown: `## Secuenciador de batería

Haz clic en el lápiz a la derecha del nombre para editarlo. Guardar/Enter aplica; Cancelar/Escape descarta. Hacer clic fuera no guarda. El nombre no puede estar vacío, debe tener como máximo 65 caracteres Unicode, no puede contener HTML ni corchetes angulares y debe ser único entre todos los dispositivos de la interpretación, sin distinguir mayúsculas ni espacios en los extremos. Se conservan las mayúsculas y los nombres al guardar, cargar y exportar/importar JSON/ZIP. Los nombres importados existentes se mantienen hasta que se renombren.

Secuenciador por pasos estilo caja de ritmos para teclas MIDI fijas.

- Agrega/elimina filas de batería y ajusta la tecla MIDI (0..127).
- Programa pasos activando/desactivando LEDs por fila y paso.
- Ajusta velocidad por celda (0..127) para golpes activos haciendo clic y arrastrando hacia arriba o hacia abajo.
- Los golpes activos se muestran en rojo; durante reproducción, los LEDs activos del paso actual parpadean en verde.
- La relacion de pulso solo cambia la velocidad del patron de filas frente al transporte compartido.
- Sin edición de acordes ni controles de transposición en este tipo de secuenciador.`
    }
  },
  sequencer_controller_sequencer: {
    english: {
      title: "Controller Sequencer",
      markdown: `## Controller Sequencer

Click the pen beside the device name to rename it. Save/Enter applies; Cancel/Escape discards. Clicking elsewhere does not save. Names must be nonempty, use at most 65 Unicode characters, contain no HTML or angle brackets, and be unique across all devices in the performance (ignoring case and surrounding whitespace). Names retain their capitalization and survive save/load and JSON/ZIP export/import. Existing imported names remain intact until renamed.

In Settings, choose Curve Mode, Step Mode or Gate Mode. Double-click a pattern to edit it below the timeline. For exact curve values, open Curve point in Settings.

Gate Mode sends a pulse per value. Click a blank cell for 127. HOLD extends the previous pulse. Gate duration (1–99%) sets when the last step returns to Reset Value.

- Start/stop this controller sequencer independently while the arranger is stopped (Play starts the instrument engine when needed).
- Set the MIDI controller number (\`0..127\`).
- Use the curve editor to add, move, and shape key points.
- The curve loops continuously while the lane is running.
- The displayed \`CC n\` badge shows the target controller currently sent.`
    },
    german: {
      title: "Controller-Sequencer",
      markdown: `## Controller-Sequencer

Zum Umbenennen auf den Stift neben dem Gerätenamen klicken. Speichern/Enter übernimmt, Abbrechen/Escape verwirft den Entwurf. Ein Klick außerhalb speichert nicht. Namen dürfen nicht leer sein, höchstens 65 Unicode-Zeichen enthalten und weder HTML noch spitze Klammern verwenden. Sie müssen für alle Geräte der Performance eindeutig sein; Groß-/Kleinschreibung und äußere Leerzeichen werden dabei ignoriert. Die Schreibweise bleibt erhalten, auch beim Speichern/Laden und JSON/ZIP-Export/Import. Vorhandene importierte Namen bleiben bis zum Umbenennen erhalten.

Wähle in den Einstellungen den Kurven-, Schritt- oder Gate-Modus. Doppelklicke auf ein Pattern, um es unter der Zeitleiste zu bearbeiten. Genaue Kurvenwerte kannst du in den Einstellungen unter Kurvenpunkt eingeben.

Der Gate-Modus sendet pro Wert einen Impuls. Leere Zelle für 127 anklicken. HOLD verlängert den Impuls. Die Gate-Dauer (1–99 %) bestimmt den Zeitpunkt der Rückkehr zum Rücksetzwert im letzten Schritt.

- Diesen Controller-Sequencer separat starten/stoppen, waehrend der Arranger gestoppt ist (Play startet die Instrument-Engine bei Bedarf).
- MIDI-Controller-Nummer (\`0..127\`) festlegen.
- Im Kurveneditor Keypoints hinzufügen, verschieben und formen.
- Die Kurve läuft in einer Schleife, solange die Spur aktiv ist.
- Das angezeigte \`CC n\`-Badge zeigt den aktuell gesendeten Ziel-Controller.`
    },
    french: {
      title: "Séquenceur contrôleur",
      markdown: `## Séquenceur contrôleur

Cliquez sur le stylo à droite du nom pour le modifier. Enregistrer/Entrée applique ; Annuler/Échap abandonne. Cliquer ailleurs ne sauvegarde pas. Le nom doit être non vide, comporter au maximum 65 caractères Unicode, sans HTML ni chevrons, et être unique parmi tous les appareils de la performance, sans tenir compte de la casse ni des espaces aux extrémités. La casse est conservée, ainsi que les noms lors de l’enregistrement, du chargement et de l’export/import JSON/ZIP. Les noms importés existants restent intacts jusqu’à leur modification.

Dans les réglages, choisissez le mode Courbe, Pas ou Gate. Double-cliquez sur un motif pour le modifier sous la timeline. Pour saisir des valeurs précises, ouvrez les points de courbe dans les réglages.

Le mode Gate envoie une impulsion par valeur. Cliquez sur une case vide pour 127. HOLD prolonge l’impulsion. La durée du gate (1–99 %) fixe le retour à la valeur de réinitialisation au dernier pas.

- Démarrer/arrêter ce séquenceur contrôleur indépendamment pendant que l'arrangeur est arrêté (Play démarre le moteur audio si nécessaire).
- Définir le numéro de contrôleur MIDI (\`0..127\`).
- Utiliser l'éditeur de courbe pour ajouter, déplacer et façonner des points-clés.
- Le ratio de temps change seulement la vitesse de lecture de la courbe face au transport partage ; les points-cles stockes restent au meme endroit.
- La courbe boucle en continu pendant l'exécution de la piste.
- Le badge \`CC n\` affiché indique le contrôleur cible envoyé.`
    },
    spanish: {
      title: "Secuenciador controlador",
      markdown: `## Secuenciador controlador

Haz clic en el lápiz a la derecha del nombre para editarlo. Guardar/Enter aplica; Cancelar/Escape descarta. Hacer clic fuera no guarda. El nombre no puede estar vacío, debe tener como máximo 65 caracteres Unicode, no puede contener HTML ni corchetes angulares y debe ser único entre todos los dispositivos de la interpretación, sin distinguir mayúsculas ni espacios en los extremos. Se conservan las mayúsculas y los nombres al guardar, cargar y exportar/importar JSON/ZIP. Los nombres importados existentes se mantienen hasta que se renombren.

En los ajustes, elige el modo Curva, Pasos o Gate. Haz doble clic en un patrón para editarlo debajo de la línea de tiempo. Para introducir valores exactos, abre los puntos de curva en los ajustes.

El modo Gate envía un pulso por valor. Pulsa una celda vacía para 127. HOLD prolonga el pulso. La duración de puerta (1–99 %) determina cuándo se vuelve al valor de reinicio en el último paso.

- Inicia/detiene este secuenciador controlador de forma independiente mientras el arreglador está detenido (Play inicia el motor de audio cuando es necesario).
- Define el número de controlador MIDI (\`0..127\`).
- Usa el editor de curva para agregar, mover y dar forma a puntos clave.
- La relacion de pulso solo cambia la velocidad de la curva frente al transporte compartido; los puntos guardados no se mueven.
- La curva se repite en bucle mientras la pista esté activa.
- La insignia \`CC n\` muestra el controlador destino que se está enviando.`
    }
  },
  sequencer_arpeggiator: {
    english: { title: "Arpeggiator", markdown: arpeggiatorHelp.english },
    german: { title: "Arpeggiator", markdown: arpeggiatorHelp.german },
    french: { title: "Arpégiateur", markdown: arpeggiatorHelp.french },
    spanish: { title: "Arpegiador", markdown: arpeggiatorHelp.spanish }
  },
  sequencer_piano_rolls: {
    english: {
      title: "Piano Rolls",
      markdown: `## Piano Rolls

Click the pen beside the device name to rename it. Save/Enter applies; Cancel/Escape discards. Clicking elsewhere does not save. Names must be nonempty, use at most 65 Unicode characters, contain no HTML or angle brackets, and be unique across all devices in the performance (ignoring case and surrounding whitespace). Names retain their capitalization and survive save/load and JSON/ZIP export/import. Existing imported names remain intact until renamed.

Play notes manually with scale-aware keyboard highlights.

- Add/remove piano roll controllers.
- Click the channel and instrument beside the piano roll name to choose a MIDI destination. The menu lists the instrument on each mapped channel and shows the arpeggiator name for an arpeggiator input.
- Start/stop each piano roll independently.
- Starting a piano roll can start the instrument engine, but it does not start the arranger transport.
- Trigger notes with pointer interaction on the keyboard.`
    },
    german: {
      title: "Piano Rolls",
      markdown: `## Piano Rolls

Zum Umbenennen auf den Stift neben dem Gerätenamen klicken. Speichern/Enter übernimmt, Abbrechen/Escape verwirft den Entwurf. Ein Klick außerhalb speichert nicht. Namen dürfen nicht leer sein, höchstens 65 Unicode-Zeichen enthalten und weder HTML noch spitze Klammern verwenden. Sie müssen für alle Geräte der Performance eindeutig sein; Groß-/Kleinschreibung und äußere Leerzeichen werden dabei ignoriert. Die Schreibweise bleibt erhalten, auch beim Speichern/Laden und JSON/ZIP-Export/Import. Vorhandene importierte Namen bleiben bis zum Umbenennen erhalten.

Noten manuell spielen mit skalenbezogener Tastatur-Hervorhebung.

- Piano-Roll-Controller hinzufügen/entfernen.
- Klicke auf Kanal und Instrument neben dem Namen der Piano Roll, um das MIDI-Ziel zu wählen. Das Menü zeigt für jeden belegten Kanal das Instrument und bei einem Arpeggiator-Eingang auch den Namen des Arpeggiators.
- Jede Piano Roll separat starten/stoppen.
- Das Starten einer Piano Roll kann die Instrument-Engine starten, startet aber nicht den Arranger-Transport.
- Noten per Pointer auf der Tastatur auslösen.`
    },
    french: {
      title: "Piano Rolls",
      markdown: `## Piano Rolls

Cliquez sur le stylo à droite du nom pour le modifier. Enregistrer/Entrée applique ; Annuler/Échap abandonne. Cliquer ailleurs ne sauvegarde pas. Le nom doit être non vide, comporter au maximum 65 caractères Unicode, sans HTML ni chevrons, et être unique parmi tous les appareils de la performance, sans tenir compte de la casse ni des espaces aux extrémités. La casse est conservée, ainsi que les noms lors de l’enregistrement, du chargement et de l’export/import JSON/ZIP. Les noms importés existants restent intacts jusqu’à leur modification.

Jouez des notes manuellement avec surbrillance selon la gamme.

- Ajouter/supprimer des contrôleurs piano roll.
- Cliquez sur le canal et l’instrument à côté du nom du piano roll pour choisir la destination MIDI. Le menu indique l’instrument de chaque canal assigné et, pour une entrée d’arpégiateur, le nom de l’arpégiateur.
- Démarrer/arrêter chaque piano roll indépendamment.
- Demarrer un piano roll peut lancer le moteur instrument, mais ne lance pas le transport arrangeur.
- Déclencher des notes par interaction pointeur clavier.`
    },
    spanish: {
      title: "Piano Rolls",
      markdown: `## Piano Rolls

Haz clic en el lápiz a la derecha del nombre para editarlo. Guardar/Enter aplica; Cancelar/Escape descarta. Hacer clic fuera no guarda. El nombre no puede estar vacío, debe tener como máximo 65 caracteres Unicode, no puede contener HTML ni corchetes angulares y debe ser único entre todos los dispositivos de la interpretación, sin distinguir mayúsculas ni espacios en los extremos. Se conservan las mayúsculas y los nombres al guardar, cargar y exportar/importar JSON/ZIP. Los nombres importados existentes se mantienen hasta que se renombren.

Toca notas manualmente con resaltado según la escala.

- Agrega/elimina controladores piano roll.
- Haz clic en el canal y el instrumento junto al nombre del piano roll para elegir el destino MIDI. El menú muestra el instrumento de cada canal asignado y, en las entradas de arpegiador, el nombre del arpegiador.
- Inicia/detiene cada piano roll de forma independiente.
- Iniciar un piano roll puede iniciar el motor de instrumentos, pero no inicia el transporte del arreglador.
- Dispara notas con interacción de puntero en el teclado.`
    }
  },
  sequencer_midi_controllers: {
    english: {
      title: "MIDI Controllers",
      markdown: `## MIDI Controllers

Click the pen beside the device name to rename it. Save/Enter applies; Cancel/Escape discards. Clicking elsewhere does not save. Names must be nonempty, use at most 65 Unicode characters, contain no HTML or angle brackets, and be unique across all devices in the performance (ignoring case and surrounding whitespace). Names retain their capitalization and survive save/load and JSON/ZIP export/import. Existing imported names remain intact until renamed.

Send MIDI CC messages from the sequencer page.

- Add up to 6 controller lanes.
- Set controller number (\`0..127\`).
- Adjust controller value with the knob.
- Start/stop each controller lane independently.
- Enabled lanes seed both CSD export modes at render start.`
    },
    german: {
      title: "MIDI Controller",
      markdown: `## MIDI Controller

Zum Umbenennen auf den Stift neben dem Gerätenamen klicken. Speichern/Enter übernimmt, Abbrechen/Escape verwirft den Entwurf. Ein Klick außerhalb speichert nicht. Namen dürfen nicht leer sein, höchstens 65 Unicode-Zeichen enthalten und weder HTML noch spitze Klammern verwenden. Sie müssen für alle Geräte der Performance eindeutig sein; Groß-/Kleinschreibung und äußere Leerzeichen werden dabei ignoriert. Die Schreibweise bleibt erhalten, auch beim Speichern/Laden und JSON/ZIP-Export/Import. Vorhandene importierte Namen bleiben bis zum Umbenennen erhalten.

Sendet MIDI-CC-Nachrichten von der Sequencer-Seite.

- Bis zu 6 Controller-Spuren hinzufügen.
- Controller-Nummer (\`0..127\`) festlegen.
- Controller-Wert mit dem Drehregler einstellen.
- Jede Controller-Spur separat starten/stoppen.
- Aktivierte Spuren initialisieren beide CSD-Exportmodi beim Renderstart.`
    },
    french: {
      title: "Contrôleurs MIDI",
      markdown: `## Contrôleurs MIDI

Cliquez sur le stylo à droite du nom pour le modifier. Enregistrer/Entrée applique ; Annuler/Échap abandonne. Cliquer ailleurs ne sauvegarde pas. Le nom doit être non vide, comporter au maximum 65 caractères Unicode, sans HTML ni chevrons, et être unique parmi tous les appareils de la performance, sans tenir compte de la casse ni des espaces aux extrémités. La casse est conservée, ainsi que les noms lors de l’enregistrement, du chargement et de l’export/import JSON/ZIP. Les noms importés existants restent intacts jusqu’à leur modification.

Envoi de messages MIDI CC depuis la page séquenceur.

- Ajouter jusqu'à 6 pistes de contrôleur.
- Définir le numéro de contrôleur (\`0..127\`).
- Ajuster la valeur avec le potentiomètre.
- Démarrer/arrêter chaque piste indépendamment.
- Les voies activees initialisent les deux modes d'export CSD au debut du rendu.`
    },
    spanish: {
      title: "Controladores MIDI",
      markdown: `## Controladores MIDI

Haz clic en el lápiz a la derecha del nombre para editarlo. Guardar/Enter aplica; Cancelar/Escape descarta. Hacer clic fuera no guarda. El nombre no puede estar vacío, debe tener como máximo 65 caracteres Unicode, no puede contener HTML ni corchetes angulares y debe ser único entre todos los dispositivos de la interpretación, sin distinguir mayúsculas ni espacios en los extremos. Se conservan las mayúsculas y los nombres al guardar, cargar y exportar/importar JSON/ZIP. Los nombres importados existentes se mantienen hasta que se renombren.

Envía mensajes MIDI CC desde la página del secuenciador.

- Agrega hasta 6 pistas de control.
- Define número de controlador (\`0..127\`).
- Ajusta el valor con la perilla.
- Inicia/detiene cada pista de forma independiente.
- Las pistas activadas inicializan ambos modos de export CSD al empezar el render.`
    }
  },
};

export const sequencerHelpAppendices: HelpDocumentAppendixSet<SequencerHelpDocId> = {
  sequencer_instrument_rack: {
    english: `### Rack Behavior

- Saving or loading a performance restores the full Perform-page state: rack assignments, sequencers, controller lanes, piano rolls, and arranger data.
- Patch/channel add/remove controls lock while the engine is running because changing the rack would invalidate the active runtime session.

### Transport And Session State

- Starting instruments builds the current rack into a live backend session.
- The state badge reflects the backend instrument engine, not only the arranger transport.
- Import/export writes the perform configuration as JSON/ZIP so a live setup can be moved to another machine.
- Both CSD modes include instruments assigned to melodic/drummer sequencers, piano-roll keyboards and arpeggiator output channels, even for stopped or empty devices, plus continuous instruments referenced by mixer routing, Master or inserts (including continuous generators with implicit direct output). Unused rack instances and their exclusive assets are omitted. Native Export keeps the complete rack.
- CSD comments contain instrument descriptions and instance references, routing endpoints and ports, Master/insert roles, direct-output bypasses, pre/post-fader taps and initial mixer settings.
- Each CSD starts with a header containing the performance title, description and creation timestamp, followed by an Orchestron attribution, a short feature introduction and the project GitHub link.
- Export… → Audio file renders WAV, AIFF, FLAC or MP3 at 48 or 44.1 kHz. Minimize and select the bar below Project to manage up to five exports. Keep this tab open.
- \`Csound → MIDI\` writes a separate offline render ZIP with the compiled performance CSD, arranger MIDI file, bundled assets, and exact Csound render instructions. \`Csound → SCORE\` embeds notes and controller sweeps directly in the Csound score and omits the MIDI file. Both CSD render modes seed enabled manual MIDI Controller lane values at render start and write 32-bit float WAV output to preserve headroom. SCORE skips redundant controller writes, including Step Mode repeats, while keeping startup writes and value changes. Exports with note-triggered initc7 retain repeats; live MIDI and CSD (MIDI) keep every message. SCORE controller steps and resets also work when an external host uses a larger ksmps.
- Both CSD export modes include each user-defined instrument opcode once in a shared .udo file. Clear “Place companion files in the assets/ subfolder” to put these files, samples and cartridges beside the CSD.
- In both SCORE and MIDI, Singer audio format controls only the vocal files. Keep WAV for the original audio or choose FLAC, Opus or MP3 for smaller files. Csound needs the corresponding decoder.
- In SCORE, “Remove unused instrument branches” omits If and Switch branches the score cannot trigger. Leave it unchecked if you plan to add new notes to the CSD later.
- With controller sequencers, SCORE offers Maximum deviation (1–10 CC, default 1). Higher limits can shrink approximated curves at a cost in accuracy. Shared original Catmull–Rom curves keep their samples, including at note starts, so size may stay unchanged. Step patterns, resets and MIDI exports skip approximation. Cancel or Escape closes without exporting.`,
    german: `### Rack-Verhalten

- Das Speichern oder Laden einer Performance stellt den kompletten Zustand der Perform-Seite wieder her: Rack-Zuordnungen, Sequencer, Controller-Spuren, Piano Rolls und Arranger-Daten.
- Patch-/Kanal-, Add- und Remove-Steuerungen sperren waehrend die Engine laeuft, weil Rack-Aenderungen die aktive Runtime-Session ungueltig machen wuerden.

### Transport und Session-Status

- Das Starten der Instrumente baut das aktuelle Rack als Live-Session im Backend auf.
- Das Status-Badge zeigt den Zustand der Backend-Instrument-Engine, nicht nur den Arranger-Transport.
- Import/Export schreibt die Perform-Konfiguration als JSON/ZIP, damit ein Live-Setup auf einen anderen Rechner uebertragen werden kann.
- Beide CSD-Modi enthalten Instrumente, die Melodie-/Drum-Sequencern, Piano-Roll-Keyboards oder Arpeggiator-Ausgangskanaelen zugeordnet sind, auch bei gestoppten oder leeren Geraeten, sowie kontinuierliche Instrumente im Mixer-Routing, Master oder Inserts (einschliesslich kontinuierlicher Generatoren mit implizitem Direktausgang). Unbenutzte Rack-Instanzen und ihre exklusiven Assets entfallen. Der native Export behaelt das gesamte Rack.
- CSD-Kommentare enthalten Instrumentbeschreibungen und Instanzreferenzen, Routing-Endpunkte und Ports, Master-/Insert-Rollen, Direktausgaenge am Master vorbei, Pre-/Post-Fader-Abgriffe und anfaengliche Mixer-Einstellungen.
- Jede CSD beginnt mit einem Header mit Performance-Titel, Beschreibung und Erstellungszeitpunkt, gefolgt von einem Orchestron-Hinweis, einer kurzen Funktionsbeschreibung und dem GitHub-Link des Projekts.
- Export → Audiodatei rendert WAV, AIFF, FLAC oder MP3 mit 48 oder 44,1 kHz. Nach dem Minimieren über die Leiste unter Projekt bis zu fünf Exporte verwalten. Den Tab geöffnet lassen.
- \`Csound → MIDI\` schreibt ein separates Offline-Render-ZIP mit der kompilierten Performance-CSD, der Arranger-MIDI-Datei, gebuendelten Assets und dem exakten Csound-Renderkommando. \`Csound → SCORE\` bettet Noten und Controller-Sweeps direkt in die Csound-Score ein und laesst die MIDI-Datei weg. Beide CSD-Render-Modi initialisieren aktivierte manuelle MIDI-Controller-Spuren beim Renderstart und schreiben 32-bit-Float-WAV-Ausgabe, um Headroom zu erhalten. SCORE lässt redundante Controller-Zuweisungen aus, auch Wiederholungen im Step-Modus; Startwerte und Wertänderungen bleiben erhalten. Exporte mit notengesteuertem initc7 behalten Wiederholungen bei; Live-MIDI und CSD (MIDI) behalten jede Nachricht. SCORE-Controller-Schritte und Reset-Werte funktionieren auch mit einem größeren ksmps in externen Hosts.
- Beide CSD-Exportmodi speichern jeden benutzerdefinierten Instrumenten-Opcode einmal in einer gemeinsamen .udo-Datei. Deaktiviere „Begleitdateien im Unterordner assets/ ablegen“, um diese Dateien, Samples und Cartridges neben der CSD-Datei abzulegen.
- Bei SCORE und MIDI gilt Audioformat für Gesang nur für die Gesangsdateien. WAV erhält das Original. FLAC, Opus oder MP3 sparen Platz. Csound braucht den passenden Decoder.
- Bei SCORE lässt „Ungenutzte Instrumentenzweige entfernen“ If- und Switch-Zweige weg, die der Score nicht auslösen kann. Lass die Option deaktiviert, wenn du später weitere Noten in der CSD-Datei ergänzen möchtest.
- Bei Controller-Sequencern bietet SCORE „Maximale Abweichung“ (1–10 CC, Standard 1). Höhere Werte können Näherungen verkleinern, aber ungenauer machen. Gemeinsame Catmull–Rom-Originalkurven behalten die Abtastwerte auch beim Notenstart. Die Dateigröße kann daher gleich bleiben. Keine Näherung bei Step-Patterns, Rücksetzwerten und MIDI-Export. Abbrechen oder Escape schließt ohne Export.`,
    french: `### Comportement du rack

- Enregistrer ou charger une performance restaure tout l'etat de la page Perform : affectations du rack, sequenceurs, lanes de controle, piano rolls et donnees d'arrangeur.
- Les controles d'ajout/suppression et de patch/canal se verrouillent pendant l'execution, car modifier le rack invaliderait la session runtime active.

### Transport et etat de session

- Le demarrage des instruments construit le rack courant comme session live cote backend.
- Le badge d'etat reflete l'etat reel du moteur instrument backend, pas seulement le transport de l'arrangeur.
- L'import/export ecrit la configuration Perform en JSON/ZIP pour deplacer facilement un setup live vers une autre machine.
- Les deux modes CSD incluent les instruments affectes aux sequenceurs melodiques/de batterie, claviers piano-roll et canaux de sortie des arpegiateurs, meme pour des appareils arretes ou vides, ainsi que les instruments continus references par le routage du mixeur, le Master ou les inserts (y compris les generateurs continus avec sortie directe implicite). Les instances inutilisees et leurs assets exclusifs sont omis. L'export natif conserve tout le rack.
- Les commentaires CSD contiennent les descriptions et references des instruments, les extremites et ports du routage, les roles Master/insert, les sorties contournant le Master, les prises pre/post-fader et les reglages initiaux du mixeur.
- Chaque CSD commence par un en-tete contenant le titre, la description et l'horodatage de la performance, suivis d'une mention d'Orchestron, d'une breve presentation des fonctions et du lien GitHub du projet.
- Exporter → Fichier audio produit un WAV, AIFF, FLAC ou MP3 à 48 ou 44,1 kHz. Après réduction, sélectionnez la barre sous Projet pour gérer jusqu’à cinq exports. Gardez cet onglet ouvert.
- \`Csound → MIDI\` ecrit un ZIP de rendu hors ligne distinct avec la CSD compilee de la performance, le fichier MIDI de l'arrangeur, les assets inclus et la commande Csound exacte. \`Csound → SCORE\` integre les notes et sweeps de controle directement dans la score Csound et omet le fichier MIDI. Les deux modes CSD initialisent les voies MIDI Controller manuelles activees au debut du rendu et ecrivent une sortie WAV float 32 bits pour conserver le headroom. SCORE omet les écritures de contrôleur redondantes, y compris les répétitions en mode Step, et conserve les écritures initiales et les changements de valeur. Les exports avec initc7 déclenché par les notes conservent les répétitions ; le MIDI en direct et CSD (MIDI) conservent chaque message. Les pas et réinitialisations de contrôleur SCORE fonctionnent aussi avec un ksmps plus grand dans un hôte externe.
- Les deux modes d’export CSD enregistrent chaque opcode d’instrument personnalisé une seule fois dans un fichier .udo partagé. Décochez « Placer les fichiers associés dans le sous-dossier assets/ » pour placer ces fichiers, les échantillons et les cartouches à côté du CSD.
- En mode SCORE ou MIDI, Format audio du chant concerne uniquement les fichiers vocaux. WAV conserve le son original. FLAC, Opus ou MP3 réduisent la taille des fichiers. Csound doit disposer du décodeur adapté.
- Dans SCORE, « Supprimer les branches inutilisées des instruments » omet les branches If et Switch que la partition ne peut pas déclencher. Laissez cette case décochée pour ajouter d’autres notes au CSD plus tard.
- Avec des séquenceurs de contrôleur, SCORE propose « Écart maximal » (1 à 10 CC, 1 par défaut). Augmenter la limite peut alléger les courbes approximées au prix de la précision. Les courbes Catmull–Rom originales partagées gardent leurs valeurs même au début des notes. La taille peut donc rester identique. Aucune approximation pour les pas, les réinitialisations ou l’export MIDI. Annuler ou Échap ferme sans exporter.`,
    spanish: `### Comportamiento del rack

- Guardar o cargar una performance restaura todo el estado de la pagina Perform: asignaciones del rack, secuenciadores, pistas de control, piano rolls y datos del arreglador.
- Los controles de patch/canal y de agregar/eliminar se bloquean mientras el motor esta ejecutandose porque un cambio del rack invalidaria la sesion runtime activa.

### Transporte y estado de sesion

- Iniciar los instrumentos construye el rack actual como una sesion en vivo en el backend.
- La insignia de estado refleja el motor de instrumentos del backend, no solo el transporte del arreglador.
- Importar/exportar escribe la configuracion Perform como JSON/ZIP para mover un setup en vivo a otra maquina.
- Ambos modos CSD incluyen instrumentos asignados a secuenciadores melodicos/de bateria, teclados piano-roll y canales de salida de arpegiadores, incluso con dispositivos detenidos o vacios, ademas de instrumentos continuos referenciados en el ruteo del mezclador, Master o inserts (incluidos generadores continuos con salida directa implicita). Se omiten las instancias sin usar y sus assets exclusivos. El export nativo conserva todo el rack.
- Los comentarios CSD contienen descripciones y referencias de instrumentos, extremos y puertos del ruteo, funciones Master/insert, salidas que evitan el Master, tomas pre/post-fader y ajustes iniciales del mezclador.
- Cada CSD empieza con un encabezado que incluye el titulo, la descripcion y la fecha y hora de la performance, seguido de una mencion de Orchestron, una breve presentacion de funciones y el enlace GitHub del proyecto.
- Exportar → Archivo de audio genera WAV, AIFF, FLAC o MP3 a 48 o 44,1 kHz. Minimiza y selecciona la barra bajo Proyecto para gestionar hasta cinco exportaciones. Mantén abierta esta pestaña.
- \`Csound → MIDI\` escribe un ZIP de render offline separado con la CSD compilada de la performance, el archivo MIDI del arreglador, los assets incluidos y el comando exacto de Csound. \`Csound → SCORE\` incrusta notas y barridos de control directamente en la partitura Csound y omite el archivo MIDI. Ambos modos CSD inicializan las pistas manuales MIDI Controller activadas al empezar el render y escriben salida WAV float de 32 bits para conservar headroom. SCORE omite escrituras de controlador redundantes, incluidas las repeticiones del modo Step, y conserva las escrituras iniciales y los cambios de valor. Las exportaciones con initc7 activado por notas conservan las repeticiones; MIDI en directo y CSD (MIDI) conservan cada mensaje. Los pasos y reinicios de controlador SCORE también funcionan con un ksmps mayor en un host externo.
- Ambos modos de exportación CSD guardan cada opcode de instrumento definido por el usuario una sola vez en un archivo .udo compartido. Desmarca «Guardar los archivos asociados en la subcarpeta assets/» para colocar estos archivos, las muestras y los cartuchos junto al CSD.
- En SCORE y MIDI, Formato de audio de las voces solo afecta a los archivos vocales. WAV conserva el audio original. FLAC, Opus o MP3 reducen el tamaño. Csound necesita el decodificador correspondiente.
- En SCORE, «Eliminar las ramas de instrumento no utilizadas» omite las ramas If y Switch que la partitura no puede activar. Deja la casilla sin marcar para añadir otras notas al CSD más adelante.
- Con secuenciadores de controlador, SCORE ofrece «Desviación máxima» (1 a 10 CC, por defecto 1). Un límite mayor puede reducir el tamaño y la precisión de las aproximaciones. Las curvas Catmull–Rom originales compartidas conservan sus valores incluso al inicio de las notas. El tamaño puede no cambiar. Los pasos, reinicios y la exportación MIDI no usan aproximación. Cancelar o Escape cierra sin exportar.`
  },
  sequencer_tracks: {
    english: `### Timing Model

- Steps are derived as \`beats * grid\`; a \`4\`-beat pad at grid \`4\` yields \`16\` editable steps.
- In Live, use \`Sync To\` to restart a melodic pattern whenever another Live pattern starts its cycle. Both must be launched in Live. Song playback and Play edit ignore this setting.

### Step Programming Notes

- Pitch class and octave are edited separately to make note entry faster.
- In-scale notes are highlighted with degree labels, but chromatic notes stay available for borrowed tones and passing notes.
- Per-step chords include \`5\` for power chords; it is diatonic only when the root and perfect fifth both fit the current mode.
- \`HOLD\` sustains the previous note instead of sending a fresh note trigger on that step.`,
    german: `### Timing-Modell

- Die Schrittzahl ergibt sich aus \`beats * grid\`; ein \`4\`-Beat-Pad mit Raster \`4\` ergibt \`16\` bearbeitbare Schritte.
- Mit \`Sync zu\` startet ein Melodiemuster bei jedem Zyklusbeginn des gewählten Sequenzers neu. Beide müssen in Live gestartet werden. Song und Bearbeitungsvorschau bleiben unabhängig.

### Hinweise zur Step-Programmierung

- Tonklasse und Oktave werden getrennt bearbeitet, damit die Noteneingabe schneller geht.
- Skaleninterne Noten sind mit Stufen markiert; chromatische Noten bleiben fuer Borrowed Tones und Durchgangsnoten verfuegbar.
- Step-Akkorde enthalten \`5\` fuer Powerchords; dieser Akkord ist nur diatonisch, wenn Grundton und reine Quinte beide in den aktuellen Modus passen.
- \`HOLD\` verlaengert die vorherige Note, statt in diesem Schritt einen neuen Note-Trigger zu senden.`,
    french: `### Modele temporel

- Le nombre de pas vaut \`beats * grid\` ; un pad de \`4\` temps avec une grille \`4\` donne \`16\` pas editables.
- Dans Live, \`Sync vers\` relance le motif mélodique à chaque cycle du séquenceur choisi. Lancez les deux dans Live. Le morceau et la préécoute des modifications restent indépendants.

### Notes sur l'edition des pas

- La hauteur (classe) et l'octave se reglent separement, ce qui accelere la saisie des notes.
- Les notes dans la gamme sont surlignees avec leurs degres, mais les notes chromatiques restent disponibles pour les emprunts et notes de passage.
- Les accords par pas incluent \`5\` pour les power chords ; il est diatonique seulement si la fondamentale et la quinte juste correspondent toutes deux au mode actuel.
- \`HOLD\` prolonge la note precedente au lieu d'envoyer un nouveau declenchement sur ce pas.`,
    spanish: `### Modelo temporal

- Los pasos se derivan como \`beats * grid\`; un pad de \`4\` pulsos con cuadricula \`4\` produce \`16\` pasos editables.
- En Live, \`Sync con\` reinicia el patrón melódico al inicio de cada ciclo del secuenciador elegido. Inicia ambos en Live. La canción y la escucha de cambios siguen independientes.

### Notas sobre la programacion por pasos

- La clase de nota y la octava se editan por separado para agilizar la entrada.
- Las notas de la escala se resaltan con grados, pero las cromaticas siguen disponibles para notas prestadas y de paso.
- Los acordes por paso incluyen \`5\` para power chords; es diatonico solo cuando la raiz y la quinta justa encajan ambas en el modo actual.
- \`HOLD\` prolonga la nota anterior en vez de disparar una nota nueva en ese paso.`
  },
  sequencer_track_editor: {
    english: `### Editing One Sequencer Card

- \`Start\` and \`Stop\` control only this sequencer; Play starts the instrument engine when needed.
- Open **Actions** in the melodic pattern toolbar to use **Markov Generator** or **Clear Steps**. Confirm clearing to reset only the pattern being edited.

### Pads And Copy Behavior

- #1..#8 are alternate pattern memories for the same sequencer.
- Dragging a step \`::\` handle copies note/chord/velocity data to another step, including across melodic sequencers.
- Short pad transpose keeps the current tonic and mode and shifts notes by scale degree; long press moves the pad tonic itself.`,
    german: `### Eine Sequencer-Karte bearbeiten

- \`Start\` und \`Stop\` steuern nur diesen Sequencer; Play startet die Instrument-Engine bei Bedarf.
- Öffne **Aktionen** in der Melodie-Werkzeugleiste für **Markov-Generator** oder **Steps loeschen**. Nach Bestätigung wird nur das bearbeitete Pattern geleert.

### Pad- und Kopierverhalten

- #1..#8 sind alternative Pattern-Speicher fuer denselben Sequencer.
- Das Ziehen eines Schritt-\`::\`-Handles kopiert Noten-/Akkord-/Velocity-Daten auf einen anderen Schritt, auch ueber mehrere melodische Sequencer hinweg.
- Kurze Pad-Transposition behaelt Tonika und Modus bei und verschiebt Noten nach Skalenstufen; langer Druck verschiebt die Tonika des Pads selbst.`,
    french: `### Edition d'une carte de sequenceur

- \`Start\` et \`Stop\` commandent seulement ce séquenceur ; Play démarre le moteur audio si nécessaire.
- Dans la barre du motif mélodique, ouvrez **Actions** pour choisir **Générateur de Markov** ou **Effacer pas**. La confirmation efface uniquement le motif en cours.

### Comportement des pads et copies

- #1..#8 sont des memoires de pattern alternatives pour le meme sequenceur.
- Faire glisser la poignee \`::\` d'un pas copie les donnees note/accord/velocite vers un autre pas, y compris entre sequenceurs melodiques.
- Une transposition courte conserve tonique et mode et deplace les notes par degre ; un appui long deplace la tonique du pad elle-meme.`,
    spanish: `### Edicion de una tarjeta de secuenciador

- \`Start\` y \`Stop\` controlan solo este secuenciador; Play inicia el motor de audio cuando es necesario.
- Abre **Acciones** en la barra del patrón melódico para elegir **Generador de Markov** o **Limpiar pasos**. Al confirmar se borra solo el patrón que estás editando.

### Comportamiento de pads y copias

- #1..#8 son memorias alternativas de patron para el mismo secuenciador.
- Arrastrar el asa \`::\` de un paso copia datos de nota/acorde/velocidad a otro paso, incluso entre secuenciadores melodicos.
- La transposicion corta mantiene tonica y modo y mueve las notas por grado; la pulsacion larga mueve la tonica del propio pad.`
  },
  sequencer_drummer_sequencer: {
    english: `### Row And Hit Model

- Each row is one fixed MIDI note number. Use separate rows for kick, snare, hat, or any drum mapping your target instrument expects.
- Changing a row key while instruments are running sends a short preview note on that drummer sequencer's MIDI channel.
- Velocity is stored per active hit, so two hits in the same column can have different strengths.

### Timing And Pads

- Drummer pads do not use scale, chord, or transpose controls.`,
    german: `### Zeilen- und Hit-Modell

- Jede Zeile ist genau eine feste MIDI-Notennummer. Verwende getrennte Zeilen fuer Kick, Snare, Hi-Hat oder jede andere Drum-Zuordnung des Zielinstruments.
- Das Aendern eines Row-Keys sendet waehrend laufender Instrumente eine kurze Vorschau-Note auf dem MIDI-Kanal dieses Drummer-Sequencers.
- Velocity wird pro aktivem Hit gespeichert, sodass zwei Hits in derselben Spalte unterschiedliche Staerken haben koennen.

### Timing und Pads

- Drummer-Pads verwenden keine Skalen-, Akkord- oder Transpositionssteuerungen.`,
    french: `### Modele des lignes et impacts

- Chaque ligne correspond a un numero de note MIDI fixe. Utilisez des lignes distinctes pour kick, caisse claire, charley ou tout mapping batterie attendu par l'instrument cible.
- Modifier une touche de ligne pendant que les instruments tournent envoie une courte note de preecoute sur le canal MIDI de ce sequenceur batterie.
- La velocite est stockee pour chaque impact actif ; deux impacts dans la meme colonne peuvent donc avoir des intensites differentes.

### Timing et pads

- Les pads batterie n'utilisent ni gamme, ni accords, ni commandes de transposition.`,
    spanish: `### Modelo de filas y golpes

- Cada fila corresponde a un numero de nota MIDI fijo. Usa filas separadas para bombo, caja, hi-hat o cualquier mapeo de bateria que espere el instrumento destino.
- Cambiar la tecla de una fila mientras los instrumentos estan en marcha envia una nota corta de vista previa por el canal MIDI de ese secuenciador de bateria.
- La velocidad se guarda por golpe activo, asi que dos golpes en la misma columna pueden tener intensidades distintas.

### Timing y pads

- Los pads de bateria no usan controles de escala, acorde ni transposicion.`
  },
  sequencer_controller_sequencer: {
    english: `### Curve Playback

- The selected controller number is sent repeatedly from the sampled curve while this lane is running.

### Editing Rules

Edits to the displayed pad are combined after 80 ms and take effect at the next engine block without resetting transport. If preparation fails, the previous configuration keeps playing and your edit remains local; make another edit or restart to retry.

- Click the background to add an interior point, drag points to reshape the curve, and double-click an interior point to remove it.
- The first and last points act as boundary anchors so the loop always has a defined start and end.
- If the same CC is driven from multiple sources, the latest transmitted value wins at the receiver.`,
    german: `### Kurven-Wiedergabe

- Die gewaehlte Controller-Nummer wird waehrend des Laufens dieser Spur fortlaufend aus der gesampelten Kurve gesendet.
- Die Kurvenlaenge aendert die Loop-Dauer, aber Keypoints behalten ihre relative Position ueber die gesamte Laenge.

### Bearbeitungsregeln

Aenderungen am angezeigten Pad werden nach 80 ms zusammengefasst und beim naechsten Engine-Block ohne Transport-Neustart wirksam. Bei einem Fehler spielt die bisherige Konfiguration weiter; die Aenderung bleibt lokal. Erneut bearbeiten oder neu starten, um es nochmals zu versuchen.

- Hintergrund anklicken, um einen inneren Punkt hinzuzufuegen; Punkte ziehen, um die Kurve zu formen; einen inneren Punkt doppelklicken, um ihn zu entfernen.
- Der erste und letzte Punkt sind Randanker, sodass die Schleife immer einen definierten Start und ein definiertes Ende hat.
- Wenn dieselbe CC von mehreren Quellen gesteuert wird, gewinnt am Empfaenger der zuletzt gesendete Wert.`,
    french: `### Lecture de courbe

- Le numero de controleur choisi est emis en continu depuis la courbe echantillonnee tant que cette piste tourne.
- La longueur de courbe change la duree de boucle, mais les points-cles gardent leur position relative sur toute la plage.

### Regles d'edition

Les modifications du pad affiche sont regroupees apres 80 ms et appliquees au prochain bloc audio sans reinitialiser le transport. En cas d'echec, la configuration precedente continue et la modification reste locale ; modifiez a nouveau ou redemarrez pour reessayer.

- Cliquez sur le fond pour ajouter un point interieur, faites glisser les points pour remodeler la courbe et double-cliquez un point interieur pour le supprimer.
- Le premier et le dernier point servent d'ancrages de bord, de sorte que la boucle garde toujours un debut et une fin definis.
- Si le meme CC est pilote par plusieurs sources, c'est la valeur envoyee en dernier qui gagne cote recepteur.`,
    spanish: `### Reproduccion de la curva

- El numero de controlador elegido se envia de forma continua desde la curva muestreada mientras esta pista esta en marcha.
- La longitud de la curva cambia la duracion del bucle, pero los puntos clave mantienen su posicion relativa en todo el tramo.

### Reglas de edicion

Los cambios del pad mostrado se agrupan tras 80 ms y se aplican en el siguiente bloque de audio sin reiniciar el transporte. Si falla la preparacion, sigue sonando la configuracion anterior y el cambio queda local; edita de nuevo o reinicia para reintentar.

- Haz clic en el fondo para agregar un punto interior, arrastra puntos para remodelar la curva y haz doble clic en un punto interior para eliminarlo.
- El primer y el ultimo punto actuan como anclas de borde, de modo que el bucle siempre tiene un inicio y un final definidos.
- Si el mismo CC esta controlado por varias fuentes, en el receptor prevalece el ultimo valor transmitido.`
  },
  sequencer_piano_rolls: {
    english: `### Live Input Behavior

- A piano roll only sends notes when its own lane is enabled and the instrument engine is running; its Start control can bring up the engine without starting the arranger transport.
- Use the MIDI channel to target one rack instrument. Each MIDI-driven rack instrument requires a unique channel.
- The on-screen keyboard spans \`C0..B7\` and uses pointer press/release gestures for note on/off.

### Scale Guidance

- The keyboard highlights notes from the selected scale and mode.
- The enabled keyboard follows currently playing melodic and Score Sequencer clips or active Play edit auditions. Selected edits and queued auditions do not take over before playback. Scale and Mode are locked while following; highlighting and Autochord use the same theory.
- With no melodic source playing (including pause, clip gaps, rests between patterns and song end), the keyboard restores its own saved scale/mode and unlocks both selectors. Starting the keyboard alone preserves these settings.
- A plain root keeps the current mode. Major selects Ionian and minor selects Aeolian. Scale shows mixed for different tonics, Mode for different modes. The keyboard highlights the notes common to the playing patterns.`,
    german: `### Live-Eingabeverhalten

- Eine Piano Roll sendet nur dann Noten, wenn ihre eigene Spur aktiviert ist und die Instrument-Engine laeuft; ihr Start-Button kann die Engine starten, ohne den Arranger-Transport zu starten.
- Ueber den MIDI-Kanal wird ein Rack-Instrument angesteuert. Jedes MIDI-gesteuerte Rack-Instrument braucht einen eigenen Kanal.
- Die Onscreen-Tastatur reicht von \`C0..B7\` und nutzt Pointer-Press/Release fuer Note On/Off.

### Skalenfuehrung

- Die Tastatur markiert Noten der ausgewaehlten Skala und des Modus.
- Die aktivierte Tastatur folgt den gerade spielenden Clips melodischer und Score-Sequencer oder einer aktiven Entwurfsvorschau. Ausgewählte Änderungen und vorgemerkte Vorschauen übernehmen erst beim Abspielen. Skala und Modus sind beim Folgen gesperrt; Hervorhebung und Autoakkord verwenden dieselbe Theorie.
- Wenn keine melodische Quelle spielt (auch bei Pause, Clip-Lücken, Pausen zwischen Patterns und Songende), stellt die Tastatur ihre eigene gespeicherte Skala und ihren Modus wieder her und gibt beide Felder frei. Das alleinige Starten der Tastatur behält diese Einstellungen bei.
- Ein Grundton ohne Zusatz behält den Modus bei. Dur wählt Ionisch, Moll wählt Äolisch. Bei verschiedenen Grundtönen zeigt Skala „gemischt“, bei verschiedenen Modi zeigt Modus „gemischt“. Die Tastatur markiert die gemeinsamen Töne.`,
    french: `### Comportement en entree live

- Un piano roll n'envoie des notes que si sa propre voie est active et que le moteur instrument tourne ; son bouton Start peut lancer le moteur sans lancer le transport arrangeur.
- Utilisez le canal MIDI pour viser un instrument du rack. Chaque instrument pilote par MIDI doit avoir son propre canal.
- Le clavier a l'ecran couvre \`C0..B7\` et utilise des gestes de pression/relachement du pointeur pour les note on/off.

### Guidage tonal

- Le clavier surligne les notes de la gamme et du mode selectionnes.
- Le clavier activé suit les clips mélodiques et Score Sequencer en cours de lecture ou une audition active du brouillon. Les modifications sélectionnées et auditions en attente ne prennent effet qu’à la lecture. Gamme et Mode sont verrouillés pendant le suivi ; le surlignage et l’accord automatique utilisent la même théorie.
- Sans source mélodique en lecture (pause, espaces entre clips, silences entre motifs ou fin du morceau), le clavier retrouve sa gamme et son mode enregistrés et déverrouille les deux champs. Démarrer uniquement le clavier conserve ces réglages.
- Une tonique seule conserve le mode actuel. Majeur sélectionne le mode ionien et mineur le mode éolien. Gamme affiche « mixte » si les toniques diffèrent et Mode si les modes diffèrent. Le clavier surligne les notes communes.`,
    spanish: `### Comportamiento de entrada en vivo

- Un piano roll solo envia notas cuando su propia pista esta activada y el motor de instrumentos esta en marcha; su control Start puede iniciar el motor sin iniciar el transporte del arreglador.
- Usa el canal MIDI para apuntar a un instrumento del rack. Cada instrumento controlado por MIDI necesita un canal propio.
- El teclado en pantalla cubre \`C0..B7\` y utiliza gestos de pulsar/soltar con el puntero para note on/off.

### Guia tonal

- El teclado resalta las notas de la escala y el modo seleccionados.
- El teclado activado sigue los clips melódicos y de Score Sequencer en reproducción o una audición activa del borrador. Las ediciones seleccionadas y audiciones en cola solo se aplican al reproducirse. Escala y Modo quedan bloqueados durante el seguimiento; el resaltado y el acorde automático usan la misma teoría.
- Sin fuentes melódicas en reproducción (pausa, huecos entre clips, silencios entre patrones o final de canción), el teclado recupera su escala y modo guardados y desbloquea ambos campos. Iniciar solo el teclado conserva estos ajustes.
- Una tónica sin etiqueta conserva el modo actual. Mayor selecciona el modo jónico y menor, el eólico. Escala muestra «mixto» si difieren las tónicas y Modo si difieren los modos. El teclado resalta las notas comunes.`
  },
  sequencer_midi_controllers: {
    english: `### Manual CC Lanes

- This panel is for hands-on CC control, not repeating automation. Use controller sequencers when you need transport-synced curves.
- Each lane targets one MIDI controller number (\`0..127\`) and can be enabled or disabled independently.
- The knob and numeric readout edit the same live value, so you can make broad sweeps and still land on exact numbers.

### When Messages Are Sent

- CC messages are sent immediately when the instrument session is running and the lane is enabled.
- Up to six lanes can coexist, which is useful for filter, resonance, mix, or macro controls in one performance.
- Destinations on selected MIDI channels that listen to the same CC mapping react to the transmitted value.
- Both CSD exports include enabled lane values at render start so \`midictrl\` patches start from the same manual CC state.`,
    german: `### Manuelle CC-Spuren

- Dieses Panel ist fuer direkte CC-Steuerung gedacht, nicht fuer wiederholte Automation. Fuer transport-synchrone Kurven sind Controller-Sequencer gedacht.
- Jede Spur steuert genau eine MIDI-Controller-Nummer (\`0..127\`) und kann unabhaengig aktiviert oder deaktiviert werden.
- Drehregler und Zahlenanzeige bearbeiten denselben Live-Wert, sodass weite Sweeps und trotzdem exakte Zielwerte moeglich sind.

### Wann Nachrichten gesendet werden

- CC-Nachrichten werden sofort gesendet, wenn die Instrument-Session laeuft und die Spur aktiviert ist.
- Bis zu sechs Spuren koennen parallel existieren; das ist praktisch fuer Filter-, Resonanz-, Mix- oder Macro-Steuerungen in einer Performance.
- Ziele auf den ausgewählten MIDI-Kanälen mit derselben CC-Zuordnung reagieren auf den gesendeten Wert.
- Beide CSD-Exporte uebernehmen aktivierte Spurwerte beim Renderstart, damit \`midictrl\`-Patches mit demselben manuellen CC-Zustand starten.`,
    french: `### Voies CC manuelles

- Ce panneau sert au controle CC direct, pas a l'automation repetee. Utilisez les sequenceurs controleur quand vous avez besoin de courbes synchronisees au transport.
- Chaque voie cible un seul numero de controleur MIDI (\`0..127\`) et peut etre activee ou desactivee independamment.
- Le potentiometre et l'affichage numerique modifient la meme valeur live, ce qui permet de grands sweeps tout en retombant sur des chiffres precis.

### Quand les messages sont envoyes

- Les messages CC partent immediatement quand la session instrument tourne et que la voie est activee.
- Jusqu'a six voies peuvent coexister, utile pour des controles de filtre, resonance, mix ou macro dans une meme performance.
- Les destinations sur les canaux MIDI cochés avec le même mapping CC réagissent à la valeur transmise.
- Les deux exports CSD incluent les valeurs des voies activees au debut du rendu afin que les patches \`midictrl\` partent du meme etat CC manuel.`,
    spanish: `### Pistas CC manuales

- Este panel sirve para control CC directo, no para automatizacion repetitiva. Usa secuenciadores controladores cuando necesites curvas sincronizadas al transporte.
- Cada pista apunta a un solo numero de controlador MIDI (\`0..127\`) y puede activarse o desactivarse de forma independiente.
- La perilla y la lectura numerica editan el mismo valor en vivo, de modo que puedes hacer barridos amplios y aun asi caer en numeros exactos.

### Cuando se envian los mensajes

- Los mensajes CC se envian inmediatamente cuando la sesion de instrumentos esta en marcha y la pista esta activada.
- Pueden coexistir hasta seis pistas, lo que resulta util para controles de filtro, resonancia, mezcla o macros dentro de una misma performance.
- Los destinos en los canales MIDI marcados con el mismo mapeo CC reaccionan al valor transmitido.
- Ambos exports CSD incluyen los valores de las pistas activadas al empezar el render para que los patches \`midictrl\` arranquen con el mismo estado CC manual.`
  },
};

for (const language of ["english", "german", "french", "spanish"] as const) {
  const appendix = sequencerHelpAppendices.sequencer_instrument_rack;
  if (appendix) appendix[language] = (appendix[language] ?? "") + "\n\n" + audioRoutingHelp[language];
}

const patternEditorHelp: Record<GuiLanguage, string> = {
  english: "In Arrange and Live, the pattern opens on the note grid, drum cells or curve. In Arrange, choose the edit scope if prompted. Open **Settings** for naming, MIDI routing and timing. Press Escape or choose **Settings** again to return to the pattern.",
  german: "In Arrangement und Live öffnet sich das Pattern direkt mit dem Notenraster, den Schlagzeugschritten oder der Kurve. Wähle im Arrangement bei Bedarf den Bearbeitungsumfang. Unter **Einstellungen** findest du Namen, MIDI-Routing und Timing. Mit Escape oder **Einstellungen** kehrst du zum Pattern zurück.",
  french: "Dans les vues Arrangement et Live, le motif s’ouvre sur la grille de notes, les pas de batterie ou la courbe. Dans l’arrangement, choisissez la portée de la modification si nécessaire. Ouvrez **Réglages** pour le nom, le routage MIDI et le rythme. Appuyez sur Échap ou sur **Réglages** pour revenir au motif.",
  spanish: "En Arreglo y En vivo, el patrón se abre en la cuadrícula de notas, los pasos de batería o la curva. En el arreglo, elige el alcance de la edición si se solicita. Abre **Ajustes** para cambiar el nombre, las rutas MIDI y el ritmo. Pulsa Escape o vuelve a elegir **Ajustes** para regresar al patrón."
};
for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_tracks", "sequencer_track_editor", "sequencer_drummer_sequencer", "sequencer_controller_sequencer", "sequencer_arpeggiator", "sequencer_score_sequencer"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + patternEditorHelp[language];
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  sequencerHelpAppendices.sequencer_instrument_rack![language] += "\n\n" + performanceControllerHelp(language, "rack");
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_instrument_rack", "sequencer_tracks", "sequencer_drummer_sequencer", "sequencer_controller_sequencer", "sequencer_arpeggiator", "sequencer_piano_rolls", "sequencer_midi_controllers", "sequencer_multitrack_arranger"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + collapsiblePanelHelp[language].perform;
  }
  sequencerHelpDocuments.sequencer_instrument_rack[language].markdown += "\n\n" + collapsiblePanelHelp[language].rack;
}


const controllerChannelHelp = {
  english: `### MIDI Channels

A Controller track added on an instrument sends only on that instrument’s MIDI channel. Set **CC** on the track.

For standalone devices, check the channels that receive this device's CC messages. All 16 are checked by default (OMNI), including when loading older performances. At least one must remain checked. Selections are saved and included in native JSON/ZIP and both CSD exports.

Controller sequencers show 1–16 beside Clear Steps in one scrolling row; the selection applies to all pads. Channel edits follow the 80 ms live-edit path without resetting transport or queued pads. Manual controllers show 1–8 above 9–16 at the top right; changing channels while enabled immediately sends the current value to the new selection. In manual controllers and Curve Mode, removed channels retain their last value.`,
  german: `### MIDI-Kanäle

Eine am Instrument hinzugefügte Controller-Spur sendet nur auf dessen MIDI-Kanal. Stelle **CC** auf der Spur ein.

Bei eigenständigen Geräten die Kanäle auswählen, die CC-Nachrichten dieses Geräts empfangen sollen. Standardmäßig sind alle 16 ausgewählt (OMNI), auch beim Laden älterer Performances. Mindestens einer muss ausgewählt bleiben. Die Auswahl wird gespeichert und in native JSON/ZIP- sowie beide CSD-Exporte übernommen.

Controller-Sequencer zeigen 1–16 neben „Steps loeschen“ in einer horizontal scrollbaren Zeile; die Auswahl gilt für alle Pads. Kanaländerungen folgen dem 80-ms-Live-Edit-Ablauf ohne Transport oder vorgemerkte Pads zurückzusetzen. Manuelle Controller zeigen oben rechts 1–8 über 9–16; bei aktivem Controller wird der aktuelle Wert sofort an die neue Auswahl gesendet. Bei manuellen Controllern und im Kurvenmodus behalten abgewählte Kanäle ihren letzten Wert.`,
  french: `### Canaux MIDI

Une piste Contrôleur ajoutée à un instrument émet uniquement sur son canal MIDI. Réglez le **CC** sur la piste.

Pour un appareil indépendant, cochez les canaux qui reçoivent les messages CC de cet appareil. Les 16 sont cochés par défaut (OMNI), y compris au chargement des anciennes performances. Au moins un doit rester coché. La sélection est enregistrée et incluse dans les exports natifs JSON/ZIP et les deux exports CSD.

Les séquenceurs contrôleur affichent 1–16 près de « Effacer pas », sur une ligne à défilement horizontal ; la sélection s'applique à tous les pads. Les changements suivent le délai de 80 ms sans réinitialiser le transport ni les pads en attente. Les contrôleurs manuels affichent 1–8 au-dessus de 9–16 en haut à droite ; changer les canaux pendant leur activation envoie immédiatement la valeur actuelle à la nouvelle sélection. Pour les contrôleurs manuels et le Mode courbe, les canaux décochés conservent leur dernière valeur.`,
  spanish: `### Canales MIDI

Una pista Controlador añadida a un instrumento solo envía mensajes por su canal MIDI. Ajusta el **CC** en la pista.

Para dispositivos independientes, marca los canales que reciben los mensajes CC de este dispositivo. Los 16 están marcados por defecto (OMNI), también al cargar performances antiguas. Al menos uno debe permanecer marcado. La selección se guarda y se incluye en los exports nativos JSON/ZIP y en ambos exports CSD.

Los secuenciadores controladores muestran 1–16 junto a « Limpiar pasos » en una fila con desplazamiento horizontal; la selección se aplica a todos los pads. Los cambios siguen el flujo de edición de 80 ms sin reiniciar el transporte ni los pads en cola. Los controladores manuales muestran 1–8 sobre 9–16 arriba a la derecha; cambiar los canales mientras están activados envía el valor actual inmediatamente a la nueva selección. En los controladores manuales y Modo curva, los canales desmarcados conservan su último valor.`
};

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_controller_sequencer", "sequencer_midi_controllers"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + controllerChannelHelp[language];
  }
}

const noteTimingHelp = {
  english: `### Early / late timing

Move notes, chords or drum hits by −50% to +50% of a local step. Timing scales with tempo; the readout also shows milliseconds. Melodic Step properties contain the Timing slider, percentage field and reset; open them with right-click, Shift+F10 or ⋮. Drag drum hits left/right for timing and up/down for velocity; the first direction locks the edit. Left/Right arrows adjust timing. Right-click or Shift+F10 opens precise controls.

Note length and HOLD extensions move with the attack; the next attack can shorten an ordinary overlapping note; strummed notes retain their durations. Early step 1 anticipates same-pad repeats but plays at the boundary on fresh starts or different-pad launches. Stops, pauses and finite endings suppress anticipation. Copying preserves timing; Clear Steps resets it. Inactive hits retain their setting. Saves, native bundles and both CSD exports preserve timing.`,
  german: `### Frühes / spätes Timing

Noten, Akkorde oder Drum-Schläge um −50% bis +50% eines lokalen Schritts verschieben. Timing folgt dem Tempo; die Anzeige zeigt auch Millisekunden. Melodische Schritteigenschaften enthalten Timing-Schieberegler, Prozentfeld und Reset; Rechtsklick, Umschalt+F10 oder ⋮ öffnet sie. Drum-Schläge links/rechts für Timing, hoch/runter für Anschlagstärke ziehen; die erste Richtung legt den Parameter fest. Links/Rechts-Pfeile ändern Timing. Rechtsklick oder Shift+F10 öffnet genaue Regler.

Notenlänge und HOLD-Verlängerungen werden mitverschoben; der nächste Anschlag kann eine gewöhnliche überlappende Note kürzen; versetzt angeschlagene Akkordnoten behalten ihre Dauer. Ein früher erster Schritt wird bei Wiederholung desselben Pads vorgezogen, bei Neustart oder Pad-Wechsel an der Grenze gespielt. Stopps, Pausen und endliche Enden verhindern das Vorziehen. Kopieren erhält Timing, Schritte löschen setzt es zurück. Inaktive Schläge behalten den Wert. Speichern, native Bundles und beide CSD-Exporte erhalten Timing.`,
  french: `### Placement en avance / en retard

Décalez notes, accords ou frappes de −50% à +50% d'un pas local. Le placement suit le tempo ; l'affichage indique aussi les millisecondes. Les propriétés du pas mélodique contiennent le curseur, le pourcentage et la réinitialisation ; clic droit, Maj+F10 ou ⋮ les ouvre. Glissez les frappes gauche/droite pour le placement, haut/bas pour la vélocité ; la première direction fixe le paramètre. Les flèches gauche/droite règlent le placement. Clic droit ou Shift+F10 ouvre les réglages précis.

La durée et les prolongations HOLD suivent l'attaque ; l'attaque suivante peut raccourcir une note ordinaire qui chevauche ; les notes égrenées conservent leur durée. Un premier pas anticipé précède la répétition du même pad, mais joue à la limite au démarrage ou lors d'un changement de pad. Arrêts, pauses et fins empêchent l'anticipation. La copie conserve le placement ; effacer les pas le réinitialise. Les frappes inactives gardent leur valeur. Sauvegardes, bundles natifs et les deux exports CSD conservent le placement.`,
  spanish: `### Tiempo adelantado / retrasado

Desplaza notas, acordes o golpes entre −50% y +50% de un paso local. El tiempo sigue el tempo; la lectura también muestra milisegundos. Las propiedades del paso melódico contienen deslizador, porcentaje y reinicio; clic derecho, Mayús+F10 o ⋮ las abre. Arrastra golpes izquierda/derecha para tiempo, arriba/abajo para velocidad; la primera dirección fija el parámetro. Las flechas izquierda/derecha ajustan el tiempo. Clic derecho o Shift+F10 abre controles precisos.

La duración y extensiones HOLD se desplazan con el ataque; el siguiente ataque puede acortar una nota ordinaria solapada; las notas rasgueadas conservan su duración. El primer paso adelantado anticipa repeticiones del mismo pad, pero suena en el límite al iniciar o cambiar de pad. Paradas, pausas y finales impiden anticipar. Copiar conserva el tiempo; borrar pasos lo restablece. Los golpes inactivos conservan su valor. Guardados, bundles nativos y ambos exports CSD conservan el tiempo.`
};
for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_tracks", "sequencer_drummer_sequencer"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + noteTimingHelp[language];
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_tracks", "sequencer_track_editor", "sequencer_drummer_sequencer", "sequencer_controller_sequencer", "sequencer_arpeggiator"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + arrangementHelp[language];
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_tracks", "sequencer_track_editor", "sequencer_drummer_sequencer", "sequencer_controller_sequencer", "sequencer_arpeggiator"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + patternWorkspaceHelp[language];
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_tracks", "sequencer_drummer_sequencer", "sequencer_controller_sequencer", "sequencer_arpeggiator", "sequencer_multitrack_arranger"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + (id === "sequencer_multitrack_arranger"
      ? independentPlaybackHelp[language].replace(/^### /, "## ")
      : independentPlaybackHelp[language]);
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_tracks", "sequencer_drummer_sequencer", "sequencer_controller_sequencer", "sequencer_track_editor"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + sequencerTimingHelp[language];
  }
}


for (const language of ["english", "german", "french", "spanish"] as const) {
  sequencerHelpDocuments.sequencer_drummer_sequencer[language].markdown += "\n\n" + drummerRatchetHelp[language];
  const generator = markovCopy[language];
  for (const id of ["sequencer_tracks", "sequencer_track_editor", "sequencer_score_sequencer", "sequencer_drummer_sequencer"] as const) {
    sequencerHelpDocuments[id][language].markdown += `\n\n### ${generator.title}\n\n${generator.hint} ${generator.bankHelp} ${generator.help} ${generator.filterHelp}`;
  }
  for (const id of ["sequencer_tracks", "sequencer_track_editor"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + melodicStrumHelp[language];
  }
}


const pianoRollAutoChordHelp = {
  english: `### Autochord

Enable **Autochord** and choose **Chord notes**: 3, 4, or 5 including the pressed key. In C major, C4 plays C4–E4–G4, C4–E4–G4–B4, or C4–E4–G4–B4–D5. The default is off with 3 notes selected.

Chords stack every other highlighted note from the pressed key, following the keyboard's scale/mode. Mixed scales use their common notes, so intervals may differ from thirds (C major plus G major gives C4–E4–A4). Unhighlighted keys remain single notes. Notes beyond MIDI 127 are omitted; higher voices can extend beyond the visible keyboard.

Visible chord tones light up and share the keyboard's channel and velocity. Release ends the chord; shared notes stay on while another chord holds them. Settings changes affect subsequent presses. Collapse, removal, and Stop release held notes. Each keyboard's settings survive Save/Load, Clone, autosave and native JSON/ZIP. Turning off retains the size. This applies to the on-screen keyboard; gestures are not recorded into sequences or offline exports.`,
  german: `### Autoakkord

**Autoakkord** aktivieren und **Akkordtöne** wählen: 3, 4 oder 5 einschließlich der gedrückten Taste. In C-Dur spielt C4 die Töne C4–E4–G4, C4–E4–G4–B4 oder C4–E4–G4–B4–D5 (internationale Notennamen). Standard ist aus mit 3 Tönen.

Ab der gedrückten Taste wird jeder zweite markierte Ton der aktuellen Skala und des Modus geschichtet. Gemischte Skalen verwenden ihre gemeinsamen Töne; die Intervalle können daher von Terzen abweichen (C-Dur plus G-Dur ergibt C4–E4–A4). Unmarkierte Tasten bleiben Einzeltöne. Töne über MIDI 127 entfallen; Oberstimmen können außerhalb der sichtbaren Tastatur liegen.

Sichtbare Akkordtöne leuchten auf und verwenden Kanal und Velocity der Tastatur. Loslassen beendet den Akkord; gemeinsam gehaltene Töne klingen bis zum letzten Loslassen weiter. Einstellungsänderungen gelten ab dem nächsten Anschlag. Einklappen, Entfernen und Stop geben gehaltene Töne frei. Jede Tastatur speichert ihre Einstellungen mit Speichern/Laden, Klonen, Autosave und nativem JSON/ZIP. Ausschalten behält die Tonanzahl bei. Dies gilt für die Bildschirmtastatur; Gesten werden nicht in Sequenzen oder Offline-Exporte aufgenommen.`,
  french: `### Accord automatique

Activez **Accord automatique** et choisissez **Notes de l’accord** : 3, 4 ou 5, touche pressée comprise. En do majeur, C4 joue C4–E4–G4, C4–E4–G4–B4 ou C4–E4–G4–B4–D5 (notation internationale). Par défaut, la fonction est désactivée avec 3 notes sélectionnées.

L'accord empile une note sur deux parmi les notes surlignées, depuis la touche pressée, selon la gamme et le mode du clavier. Les gammes mixtes utilisent leurs notes communes ; les intervalles peuvent donc différer des tierces (do majeur et sol majeur donnent C4–E4–A4). Les touches non surlignées restent des notes simples. Les notes au-delà de MIDI 127 sont omises ; les voix supérieures peuvent dépasser le clavier visible.

Les notes visibles de l'accord s'allument et partagent le canal et la vélocité du clavier. Relâcher termine l'accord ; les notes communes restent actives tant qu'un autre accord les tient. Les réglages s'appliquent aux pressions suivantes. Réduire, supprimer ou arrêter libère les notes. Chaque clavier conserve ses réglages après enregistrement/chargement, clonage, sauvegarde automatique et JSON/ZIP natif. Désactiver conserve le nombre de notes. La fonction concerne le clavier à l'écran ; les gestes ne sont pas enregistrés dans les séquences ou exports hors ligne.`,
  spanish: `### Acorde automático

Activa **Acorde automático** y elige **Notas del acorde**: 3, 4 o 5, incluida la tecla pulsada. En do mayor, C4 toca C4–E4–G4, C4–E4–G4–B4 o C4–E4–G4–B4–D5 (notación internacional). Por defecto está desactivado con 3 notas seleccionadas.

El acorde apila una de cada dos notas resaltadas desde la tecla pulsada, según la escala y el modo del teclado. Las escalas mixtas usan sus notas comunes, por lo que los intervalos pueden diferir de terceras (do mayor y sol mayor dan C4–E4–A4). Las teclas no resaltadas siguen tocando notas individuales. Se omiten las notas superiores a MIDI 127; las voces altas pueden superar el teclado visible.

Las notas visibles del acorde se iluminan y comparten canal y velocidad. Soltar termina el acorde; las notas comunes siguen sonando mientras otro acorde las mantenga. Los cambios se aplican a las siguientes pulsaciones. Contraer, eliminar o detener libera las notas. Cada teclado conserva sus ajustes al guardar/cargar, clonar, guardar automáticamente y exportar/importar JSON/ZIP nativo. Desactivar conserva el tamaño. Se aplica al teclado en pantalla; los gestos no se graban en secuencias ni exportaciones sin conexión.`
};
for (const language of ["english", "german", "french", "spanish"] as const) {
  sequencerHelpDocuments.sequencer_piano_rolls[language].markdown += "\n\n" + pianoRollAutoChordHelp[language];
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  sequencerHelpDocuments.sequencer_controller_sequencer[language].markdown += "\n\n" + controllerStepHelp[language];
}

const clipTransportHelp = {
  english: `## Playback and looping

The arranger uses tape transport controls: rewind/forward move one beat, Play starts or resumes, Pause holds the song cursor, and Stop returns to the loop start or song start. Play and Play edit start instruments when needed.

### Choose a loop range

Select one pattern or Shift-click a contiguous range, then enable Loop to repeat that passage across all tracks. Select just the clip header to loop its full window. To repeat several clips, click the first clip header and Shift-click the last. The loop includes the gaps between them. With no clip selected, it loops the whole song through Song end, including trailing silence. Click empty timeline space or the ruler to deselect a clip. Drag in either direction on the ruler above the tracks to mark a passage. Releasing the mouse turns on Loop. Turning it off clears the range. The clip inspector’s Loop setting repeats content only inside that fixed window.

### Audition an edit

Play edit auditions the draft alone or replaces its lane while the other song tracks continue. The editor shows the current playback step or position using its existing highlights; standalone audition leaves the song cursor still. Arpeggiator audition waits for input notes or a chord and then highlights its rhythm step, even with the saved source switch off. Save/load, autosave and native bundles preserve 25 compact clip undo steps; earlier preview histories are converted automatically. Play edit preserves fractional rests and supports large groups in every clip format, including lanes at the saved definition limit.

### Zoom and song position

Transport buttons wrap at narrow widths and enlarged text sizes. Track headers leave space for the timeline. Scroll until the passage you want to inspect is in the middle of the visible timeline. The Zoom slider keeps that beat centered. Move Zoom all the way left to see the whole song, including trailing silence. Position uses master beats. Playback preserves your text and focus while editing. Enter or leaving the field seeks once; Escape cancels. Empty or negative values are discarded. Loading or importing a performance clears the draft.`,
  german: `## Wiedergabe und Schleifen

Der Arranger verwendet Bandlaufwerk-Tasten: Zurück/Vor bewegt um einen Schlag, Play startet oder setzt fort, Pause hält die Songposition und Stop kehrt zum Schleifen- oder Songanfang zurück. Play und Entwurf abspielen starten Instrumente bei Bedarf.

### Schleifenbereich wählen

Wähle ein Pattern oder mit Umschalt-Klick einen zusammenhängenden Bereich und aktiviere die Schleife, um diese Passage auf allen Spuren zu wiederholen. Wähle nur den Clip-Kopf, um den gesamten Clip zu wiederholen. Klicke für mehrere Clips auf den ersten Clip-Kopf und dann mit gedrückter Umschalttaste auf den letzten. Die Schleife umfasst auch die Lücken dazwischen. Ohne Clip-Auswahl wird der ganze Song bis zum Songende einschließlich nachfolgender Stille wiederholt. Ein Klick auf freie Zeitachsenfläche oder das Zeitlineal hebt die Clip-Auswahl auf. Ziehe auf dem Zeitlineal über den Spuren nach links oder rechts, um eine Passage zu markieren. Beim Loslassen wird die Schleife aktiviert. Schaltest du sie aus, wird die Markierung aufgehoben. Wiederholen im Clip-Inspektor wiederholt nur den Inhalt innerhalb des festen Fensters.

### Eine Änderung vorhören

Entwurf abspielen spielt den Entwurf allein oder ersetzt seine Spur, während die anderen Songspuren weiterlaufen. Der Editor zeigt den aktuellen Schritt oder die Wiedergabeposition mit seinen bisherigen Markierungen; beim alleinigen Vorhören bleibt die Songposition stehen. Das Arpeggiator-Vorhören wartet auf Eingangsnoten oder einen Akkord und markiert dann den Rhythmusschritt, auch bei ausgeschaltetem gespeichertem Quellschalter. Speichern/Laden, Autosave und native Bundles erhalten 25 kompakte Clip-Rückgängig-Schritte; frühere Vorschau-Verläufe werden automatisch konvertiert. Entwurf abspielen erhält gebrochene Pausen und unterstützt große Gruppen in jedem Clip-Format, auch bei ausgeschöpfter Anzahl gespeicherter Definitionen.

### Zoom und Songposition

Transporttasten umbrechen bei schmalen Ansichten und vergrößerter Schrift. Spurköpfe lassen Platz für die Zeitleiste. Scrolle, bis die gewünschte Passage in der Mitte der sichtbaren Zeitleiste liegt. Der Zoomregler hält diesen Schlag in der Mitte. Ziehe Zoom ganz nach links, um den ganzen Song einschließlich nachfolgender Stille zu sehen. Position verwendet Master-Schläge. Während der Eingabe bleiben Text und Fokus trotz laufender Wiedergabe erhalten. Enter oder Verlassen des Felds springt einmal zur Position; Escape verwirft die Eingabe. Leere oder negative Werte werden verworfen. Laden oder Importieren einer Performance löscht den Entwurf.`,
  french: `## Lecture et boucles

Les commandes de magnétophone reculent ou avancent d’un temps. Lecture démarre ou reprend, Pause conserve la position du morceau et Stop revient au début de la boucle ou du morceau. Lecture et Écouter le brouillon démarrent les instruments si nécessaire.

### Choisir une plage à répéter

Sélectionnez un motif ou étendez la sélection avec Maj-clic, puis activez Boucle pour répéter ce passage sur toutes les pistes. Sélectionnez uniquement l’en-tête du clip pour répéter toute sa durée. Pour répéter plusieurs clips, cliquez sur le premier en-tête puis faites Maj-clic sur le dernier. La boucle inclut les silences intermédiaires. Sans clip sélectionné, tout le morceau est répété jusqu’à sa fin, silence final compris. Cliquez dans un espace vide de la timeline ou sur la règle pour désélectionner le clip. Faites glisser le pointeur dans un sens ou dans l’autre sur la règle au-dessus des pistes pour délimiter votre passage. Relâchez pour activer la boucle. Désactivez-la pour effacer la plage. Boucle dans l’inspecteur répète uniquement le contenu dans la fenêtre fixe.

### Écouter une modification

Écouter le brouillon joue le brouillon seul ou remplace sa piste pendant que les autres continuent. L’éditeur indique le pas ou la position de lecture avec ses repères habituels ; l’écoute seule laisse le curseur du morceau immobile. L’écoute de l’arpégiateur attend des notes ou un accord en entrée, puis indique le pas rythmique, même si sa source enregistrée est désactivée. La sauvegarde, le chargement, la sauvegarde automatique et les bundles natifs conservent 25 étapes compactes d’annulation de clips ; les anciens historiques sont convertis automatiquement. Écouter le brouillon conserve les silences fractionnaires et prend en charge les grands groupes dans tous les formats de clip, même lorsque la limite de définitions enregistrées est atteinte.

### Zoom et position de lecture

Les commandes de transport passent à la ligne avec une vue étroite ou un texte agrandi. Les en-têtes de piste laissent de la place à la ligne de temps. Faites défiler la ligne de temps pour placer le passage voulu au centre. Le curseur de zoom garde ce temps au centre. Placez Zoom complètement à gauche pour voir tout le morceau, silence final compris. Position utilise les temps maîtres. La lecture conserve le texte et le focus pendant la saisie. Entrée ou quitter le champ déplace la lecture une seule fois ; Échap annule. Les valeurs vides ou négatives sont ignorées. Charger ou importer une performance efface la saisie.`,
  spanish: `## Reproducción y bucles

Los controles de cinta retroceden o avanzan un pulso. Reproducir inicia o reanuda, Pausa conserva la posición y Stop vuelve al inicio del bucle o de la canción. Reproducir y Escuchar borrador inician los instrumentos cuando hace falta.

### Elegir un intervalo de bucle

Selecciona un patrón o amplía la selección con Mayús-clic y activa Bucle para repetir ese pasaje en todas las pistas. Selecciona solo la cabecera del clip para repetirlo entero. Para repetir varios clips, haz clic en la primera cabecera y Mayús-clic en la última. El bucle incluye los silencios intermedios. Sin ningún clip seleccionado, repite toda la canción hasta su final, incluido el silencio final. Haz clic en un espacio vacío de la línea de tiempo o en la regla para deseleccionar el clip. Arrastra en cualquier dirección sobre la regla situada encima de las pistas para elegir el intervalo. Al soltar el ratón se activa el bucle. Al desactivarlo se borra el intervalo. Bucle en el inspector repite solo el contenido dentro de la ventana fija.

### Escuchar una edición

Escuchar borrador reproduce el borrador solo o sustituye su pista mientras las demás continúan. El editor muestra el paso o la posición de reproducción con sus indicadores habituales; la escucha independiente mantiene fijo el cursor de la canción. La escucha del arpegiador espera notas o un acorde de entrada y después resalta el paso rítmico, incluso con la fuente guardada desactivada. Guardar/cargar, el guardado automático y los paquetes nativos conservan 25 pasos compactos para deshacer clips; los historiales anteriores se convierten automáticamente. Escuchar borrador conserva los silencios fraccionarios y admite grupos grandes en todos los formatos de clip, incluso al alcanzar el límite de definiciones guardadas.

### Zoom y posición

Los botones de transporte pasan a otra fila con vistas estrechas o texto ampliado. Las cabeceras de pista dejan espacio para la línea de tiempo. Desplaza la línea de tiempo hasta centrar el pasaje que quieres ver. Al mover el control de zoom, ese pulso permanece en el centro. Mueve Zoom hasta el extremo izquierdo para ver toda la canción, incluido el silencio final. Posición usa pulsos maestros. La reproducción conserva el texto y el foco durante la edición. Intro o salir del campo cambia la posición una sola vez; Escape cancela. Los valores vacíos o negativos se descartan. Cargar o importar una interpretación borra el borrador.`
};
const followPlayheadHelp = {
  english: "Enable **Follow playhead** beside the zoom controls to scroll the tracks during song playback. Scrolling begins when the playhead reaches the middle and stops when the song end comes into view. Scroll up or down through the tracks with the wheel or a two-finger swipe. Uncheck it to browse another passage.",
  german: "Aktiviere **Abspielposition folgen** neben dem Zoom, damit die Spuren bei der Songwiedergabe mitlaufen. Sobald die Abspiellinie die Mitte erreicht, beginnen die Spuren zu scrollen. Ist das Songende sichtbar, bleiben sie stehen. Scrolle mit dem Mausrad oder mit zwei Fingern nach oben oder unten durch die Spuren. Deaktiviere das Kästchen, um eine andere Songstelle anzusehen.",
  french: "Cochez **Suivre la tête de lecture** à côté du zoom pour faire défiler les pistes pendant la lecture. Le défilement commence lorsque la tête de lecture atteint le milieu et s’arrête quand la fin du morceau devient visible. Faites défiler les pistes verticalement avec la molette ou en glissant deux doigts sur le pavé tactile. Décochez la case pour voir un autre passage.",
  spanish: "Marca **Seguir el cabezal de reproducción** junto al zoom para desplazar las pistas durante la reproducción. El desplazamiento comienza cuando el cabezal llega al centro y se detiene cuando se ve el final de la canción. Recorre las pistas hacia arriba o abajo con la rueda del ratón o deslizando dos dedos. Desmarca la casilla para ver otro pasaje."
};
const clipEndHelp = {
  english: `## Clip length and song end

Double-click empty track space to create a four-master-beat clip. Its + adds content. Drag content into silence to move it, leaving rests; dragging to another clip copies it. Compatible tracks use destination timing; drum keys must match. Drag a pattern border to change its duration while retaining hidden notes. The box previews the new size and Length shows the resulting total in master beats. A trailing rest has a right-edge handle with quarter-master-beat steps, including at a cropped clip edge. Trimming a clip only hides content; to remove its silent tail, shorten or delete the rest, save the structure, then Fit clip to content. Window trims keep pending structural edits. Choose **Apply** in the arranger to confirm the draft; Escape cancels a gesture.

Loading selects a clip even with looping off. Explicit deselection stays cleared through Play, Stop and Rewind. Song end shows the saved playback boundary in master beats, also marked by a dashed amber line. Shortening or moving clips retains trailing silence. Fit song to clips removes that silence explicitly; you can also edit Song end without cutting off clips. Both changes support Undo and save/reload.`,
  german: `## Clip-Länge und Songende

Ein Doppelklick auf freie Spurfläche erstellt einen Clip mit vier Master-Schlägen. Sein + fügt Inhalt hinzu. Inhalt in Stille ziehen verschiebt ihn und hinterlässt Pausen; Ziehen in einen anderen Clip kopiert ihn. Kompatible Spuren verwenden das Ziel-Timing; Schlagzeugtasten müssen passen. Pattern-Ränder ändern die Dauer und erhalten ausgeblendete Noten. Der Rahmen zeigt beim Ziehen die neue Größe, Länge die neue Gesamtdauer in Master-Schlägen. Abschließende Pausen haben einen rechten Griff in Viertel-Master-Schritten, auch am beschnittenen Clip-Rand. Clip-Kürzen blendet Inhalt nur aus. Für ein kürzeres stilles Ende die Pause kürzen oder entfernen, Struktur speichern und dann Clip an Inhalt anpassen. Fensteränderungen erhalten den Strukturentwurf. **Anwenden** im Arranger übernimmt den Entwurf; Escape bricht eine Geste ab.

Beim Laden wird auch ohne aktive Schleife ein Clip ausgewählt. Eine ausdrücklich aufgehobene Auswahl bleibt auch bei Play, Stop und Zurück aufgehoben. Songende zeigt die gespeicherte Wiedergabegrenze in Master-Schlägen und als gestrichelte bernsteinfarbene Linie. Kürzen oder Verschieben von Clips erhält nachfolgende Stille. Song an Clips anpassen entfernt diese Stille ausdrücklich; Songende lässt sich auch ohne Abschneiden von Clips bearbeiten. Beide Änderungen unterstützen Rückgängig und Speichern/Laden.`,
  french: `## Durée des clips et fin du morceau

Un double-clic dans une piste vide crée un clip de quatre temps maîtres. Son + ajoute du contenu. Glisser dans le silence déplace le contenu en laissant des silences ; vers un autre clip, il est copié. Les pistes compatibles utilisent le rythme de destination ; les touches de batterie doivent correspondre. Les bords du motif changent sa durée sans supprimer les notes masquées. Le cadre suit le geste et Longueur indique la nouvelle durée totale en temps maîtres. Le silence final possède une poignée droite par quarts de temps maître, même au bord rogné du clip. Rogner masque seulement le contenu. Pour réduire la fin silencieuse, raccourcissez ou supprimez le silence, enregistrez la structure puis ajustez le clip au contenu. Le rognage conserve le brouillon structurel. **Appliquer** dans l’arrangeur valide le brouillon ; Échap annule le geste.

Le chargement sélectionne un clip même sans boucle active. Une désélection explicite est conservée pendant Lecture, Stop et Retour. Fin du morceau indique la limite enregistrée en temps maîtres, également marquée par une ligne ambrée en pointillés. Raccourcir ou déplacer des clips conserve le silence final. Ajuster le morceau aux clips supprime explicitement ce silence ; la fin peut aussi être modifiée sans couper les clips. Ces modifications permettent l’annulation et sont conservées à l’enregistrement.`,
  spanish: `## Duración de los clips y fin de la canción

Un doble clic en espacio vacío crea un clip de cuatro pulsos maestros. Su + añade contenido. Arrastrar al silencio mueve contenido y deja silencios; a otro clip lo copia. Las pistas compatibles usan el tiempo de destino; las teclas de batería deben coincidir. Los bordes del patrón cambian su duración conservando notas ocultas. El recuadro sigue el arrastre y Longitud muestra la nueva duración total en pulsos maestros. El silencio final tiene un tirador derecho con pasos de un cuarto de pulso maestro, incluso en el borde recortado del clip. Recortar solo oculta contenido. Para reducir la cola silenciosa, acorta o elimina el silencio, guarda la estructura y ajusta el clip al contenido. Los cambios de ventana conservan el borrador estructural. **Aplicar** en el arreglador confirma el borrador; Escape cancela el gesto.

Al cargar se selecciona un clip incluso sin bucle activo. La deselección explícita se mantiene al reproducir, detener y retroceder. Fin de canción muestra el límite guardado en pulsos maestros y una línea ámbar discontinua. Acortar o mover clips conserva el silencio final. Ajustar canción a los clips elimina ese silencio explícitamente; también se puede editar el final sin cortar clips. Los cambios admiten Deshacer y se conservan al guardar y cargar.`
};
const directStructureHelp = {
 english: `## Groups and nested patterns

Expand a track. Shift-click or Shift+Left/Right selects consecutive placements. **Group** turns A A A A into A [A A] A when the middle two are selected. Select adjacent groups to make a supergroup. **Create variation for selection** gives the selected uses of a pattern one shared variation. Click **Apply** to commit the arrangement.`,
 german: `## Gruppen und verschachtelte Patterns

Erweitere eine Spur. Umschalt-Klick oder Umschalt+Links/Rechts wählt benachbarte Platzierungen. **Gruppe** fasst die mittleren zwei Patterns in A A A A zu A [A A] A zusammen. Wähle benachbarte Gruppen für eine Supergruppe. **Variation für Auswahl erstellen** erzeugt eine gemeinsame Variation für die gewählten Vorkommen eines Patterns.`,
 french: `## Groupes et motifs imbriqués

Développez une piste. Maj-clic ou Maj+Gauche/Droite sélectionne des placements consécutifs. Grouper les deux motifs centraux transforme A A A A en A [A A] A. Groupez des groupes voisins pour créer un supergroupe. **Créer une variation pour la sélection** donne aux placements sélectionnés du même motif une variation commune.`,
 spanish: `## Grupos y patrones anidados

Expande una pista. Mayús-clic o Mayús+Izquierda/Derecha selecciona colocaciones consecutivas. Agrupar los dos patrones centrales convierte A A A A en A [A A] A. Agrupa grupos contiguos para formar un supergrupo. **Crear variación de la selección** vincula las colocaciones elegidas del mismo patrón a una variación compartida.`
};

const structureRemovalHelp = {
 english: "Remove selected, the context menu, or Delete/Backspace removes occurrences inside clips, groups and supergroups. Definitions remain reusable. Empty containers disappear; removing one loop pass locally preserves other passes and leaves a gap. Choose **Apply** in the arranger to confirm the selected scope.",
 german: "Auswahl entfernen, das Kontextmenü oder Entf/Rücktaste entfernt Vorkommen in Clips, Gruppen und Supergruppen. Definitionen bleiben wiederverwendbar. Leere Container verschwinden; beim lokalen Entfernen eines Schleifendurchlaufs bleiben andere Durchläufe und eine zeitliche Lücke erhalten. **Anwenden** im Arranger übernimmt den gewählten Geltungsbereich.",
 french: "Supprimer la sélection, le menu contextuel ou Suppr/Retour arrière retire les occurrences des clips, groupes et supergroupes. Les définitions restent réutilisables. Les conteneurs vides disparaissent ; supprimer localement une répétition conserve les autres et laisse un silence. **Appliquer** dans l’arrangeur valide la portée choisie.",
 spanish: "Eliminar selección, el menú contextual o Supr/Retroceso elimina apariciones dentro de clips, grupos y supergrupos. Las definiciones siguen disponibles. Los contenedores vacíos desaparecen; eliminar una repetición localmente conserva las demás y deja un hueco. **Aplicar** en el arreglador confirma el alcance elegido."
};


const unifiedContainerHelp = {
 english: "The group and supergroup inspectors share the arrangement draft. Choose local or linked scope before changing shared content. Undo follows your gestures across tracks. Close an inspector to keep editing elsewhere. Restart Play edit to hear later changes in its loop.",
 german: "Gruppen- und Supergruppen-Inspektoren bearbeiten denselben Arrangemententwurf. Wähle vor einer Änderung gemeinsam genutzter Inhalte den lokalen oder verknüpften Umfang. Rückgängig folgt den Bearbeitungsschritten über alle Spuren. Schließe den Inspektor, um anderswo weiterzuarbeiten. Starte das Vorhören neu, um spätere Änderungen zu hören.",
 french: "Les inspecteurs de groupe et de supergroupe partagent le brouillon de l’arrangement. Choisissez une portée locale ou liée avant de modifier le contenu partagé. L’annulation suit les gestes sur toutes les pistes. Fermez l’inspecteur pour continuer ailleurs. Relancez la préécoute pour entendre les changements suivants.",
 spanish: "Los inspectores de grupos y supergrupos comparten el borrador del arreglo. Elige un alcance local o vinculado antes de editar contenido compartido. Deshacer recorre los gestos de todas las pistas. Cierra el inspector para continuar en otra pista. Reinicia la escucha del editor para oír los cambios posteriores.",
};

const instrumentAutomationHelp = {
  english: `### Instrument automation clips

For Continuous effects, map a Live control in Mix → Rack. Use the FX row to add lanes. Automatic follows a playable insert owner or the mixer channel. Off keeps curves and suspends playback for that effect. Two instances on the same channel and CC respond to both lanes.

Choose **Add controller lanes** in the instrument header or standalone track Inspector. Select mapped controls or fixed midictrl CCs. Start with empty lanes, four beats or a selected clip. For midictrl alone, set the initial MIDI value (0–127). Automation shows or hides existing lanes. Repeating generation preserves identical windows; other overlaps reject the whole action. Automation remains independent if the source moves or is removed.

### Edit the curve

Expand the lane and select a curve preview to edit inside the clip. Click adds, drag moves, and double-click removes interior points. At most 10 points include the independent endpoints; endpoint snapping and Shift override remain available. Curve duration uses master beats independently of Step Mode’s retained 128-cell grid. Use clip length matches the window; trimming crops and extending Song end does not stretch curves. Use short loops for fast movement. Press Play to hear the edited curve in the song. Select the instrument track and open Controllers to watch its knob move. **Apply** confirms the chosen scope. The arranger **Cancel** restores pending edits at the current song position. Play edit loops the draft. Unsaved curves stay out of performance save/export.

### Routing and limits

Routing follows the rack and is read-only. CC splits copy complete automation. Merges combine identical lanes or ask which complete lane to keep; Cancel preserves everything. Apply or discard affected drafts before remapping. Off or missing targets retain visibly suspended lanes that send no MIDI. Bound lanes share the 72-lane total; generic controllers remain limited to 16. Requires performance v24. A mapped control marked Live follows the curve during a held note. Check its timing label to see when other controls take effect.`,
  german: `### Instrumentgebundene Automationsclips

Ordne bei kontinuierlichen Effekten einem Live-Regler im Rack einen CC zu und füge Spuren in der FX-Zeile hinzu. Automatisch folgt dem Notenkanal des Instruments mit dem Insert oder dem Mixer-Kanal. Aus pausiert die Kurven und behält sie bei. Zwei Instanzen mit gleichem Kanal und CC reagieren auf beide Spuren.

Wähle **Controller-Spuren hinzufügen** im Instrumentenkopf oder im Inspektor einer Einzelspur. Wähle zugeordnete Regler oder feste midictrl-CCs. Beginne mit leeren Spuren, vier Schlägen oder einem gewählten Clip. Für reine midictrl-Spuren ist der MIDI-Startwert einstellbar (0–127). Automation zeigt oder verbirgt die Spuren. Erneutes Erzeugen erhält gleiche Fenster; andere Überlappungen verhindern die gesamte Aktion. Automation bleibt beim Verschieben oder Entfernen der Quelle unabhängig.

### Kurve bearbeiten

Spur erweitern und Kurvenvorschau auswählen. Klick fügt Punkte hinzu, Ziehen verschiebt, Doppelklick entfernt innere Punkte. Höchstens 10 Punkte einschließlich unabhängiger Endpunkte; Einrasten und Umschalt-Übersteuerung bleiben erhalten. Kurvendauer nutzt Master-Schläge unabhängig vom gespeicherten 128-Zellen-Schrittraster. Clip-Länge übernehmen kopiert das Fenster; Trimmen schneidet nur die Wiedergabe zu, ein längeres Songende streckt keine Kurven. Schnelle Bewegungen in kurzen Schleifen anlegen. Bei der Songwiedergabe ist die bearbeitete Kurve sofort hörbar. Auf der Instrumentenspur unter Controller folgt der Regler der Kurve. **Anwenden** übernimmt den gewählten Geltungsbereich. **Abbrechen** im Arranger stellt die gespeicherte Kurve an der aktuellen Songposition wieder her. Ungespeicherte Kurven werden nicht exportiert.

### Routing und Grenzen

Routing folgt schreibgeschützt dem Rack. Getrennte CCs kopieren die vollständige Automation. Zusammenführungen kombinieren gleiche Spuren oder fragen, welche vollständige Spur erhalten bleibt; Abbrechen erhält alles. Betroffene Entwürfe vor der Zuordnung speichern/verwerfen. Ausgeschaltete oder fehlende Ziele behalten sichtbar ausgesetzte Spuren ohne MIDI-Ausgabe. Gebundene Spuren teilen die Grenze von 72; generische Controller bleiben auf 16 begrenzt. Benötigt Performance v24. Ein zugewiesener Regler mit der Kennzeichnung Live folgt der Kurve auch bei gehaltenen Noten. Bei den anderen Reglern zeigt die Beschriftung, wann die Änderung hörbar wird.`,
  french: `### Clips d’automation d’instrument

Pour un effet continu, affectez un CC à un contrôle en direct dans le rack. Ajoutez des pistes sur la ligne FX. Automatique suit le canal de notes de l’instrument associé à l’insert ou le canal de la console. Désactivé suspend les courbes et les conserve. Deux instances avec le même canal et CC réagissent aux deux pistes.

Choisissez **Ajouter des pistes de contrôleur** dans l’en-tête ou dans l’inspecteur d’une piste indépendante. Sélectionnez les commandes assignées ou les CC fixes de midictrl. Créez des pistes vides, des courbes de quatre temps ou adaptées au clip sélectionné. Pour midictrl seul, réglez la valeur MIDI initiale (0–127). Automation affiche ou masque les pistes. Une nouvelle génération conserve les fenêtres identiques ; tout autre chevauchement annule l’action entière. L’automation reste indépendante des déplacements et suppressions de la source.

### Modifier la courbe

Développez la piste et sélectionnez l’aperçu de courbe. Cliquez pour ajouter, glissez pour déplacer et double-cliquez pour supprimer un point intérieur. Dix points au maximum, extrémités indépendantes comprises ; leur aimantation et Maj restent disponibles. La durée utilise les temps maîtres indépendamment de la grille de 128 cellules conservée en mode Pas. Utiliser la durée du clip reprend sa fenêtre ; rogner masque le contenu et prolonger le morceau n’étire pas les courbes. Préférez de courtes boucles pour les mouvements rapides. Lancez la lecture pour entendre la courbe modifiée dans le morceau. Ouvrez les contrôleurs de la piste instrument pour voir son réglage suivre la courbe. **Appliquer** valide la portée choisie. **Annuler** dans l’arrangeur rétablit la courbe enregistrée à la position en cours. Les courbes non enregistrées restent hors export.

### Routage et limites

Le routage suit le rack en lecture seule. Séparer les CC copie toute l’automation. Fusionner combine les pistes identiques ou demande quelle piste complète conserver ; Annuler préserve tout. Enregistrez/abandonnez les brouillons concernés avant de réassigner. Les cibles absentes ou désactivées conservent des pistes suspendues sans MIDI. Les pistes liées partagent la limite de 72 ; les contrôleurs génériques restent limités à 16. Nécessite une performance v24. Un contrôle assigné marqué « En direct » suit la courbe pendant une note tenue. Pour les autres contrôles, le libellé indique quand le changement prend effet.`,
  spanish: `### Clips de automatización de instrumento

Para un efecto continuo, asigne un CC a un control en vivo en el rack. Añada pistas desde la fila FX. Automático sigue el canal de notas del instrumento con la inserción o el canal del mezclador. Desactivado pausa las curvas y las conserva. Dos instancias con el mismo canal y CC responden a ambas pistas.

Elige **Añadir pistas de controlador** en la cabecera o el inspector de una pista independiente. Selecciona controles asignados o CC fijos de midictrl. Crea pistas vacías, curvas de cuatro pulsos o ajustadas al clip seleccionado. Para midictrl solo, indica el valor MIDI inicial (0–127). Automatización muestra u oculta las pistas. Repetir la generación conserva ventanas idénticas; otros solapamientos rechazan toda la operación. La automatización permanece independiente al mover o borrar la fuente.

### Editar la curva

Expande la pista y selecciona la curva. Clic añade puntos, arrastrar mueve y doble clic elimina puntos interiores. Máximo 10 puntos incluidos los extremos independientes; se conserva el ajuste de extremos y Mayús. La duración usa pulsos maestros independientemente de las 128 celdas conservadas en modo Pasos. Usar duración del clip copia la ventana; recortar oculta contenido y prolongar la canción no estira curvas. Usa bucles cortos para movimientos rápidos. Inicia la reproducción para escuchar la curva editada en la canción. Abre los controladores de la pista del instrumento para ver cómo el mando sigue la curva. **Aplicar** confirma el alcance elegido. **Cancelar** en el arreglador recupera la curva guardada en la posición actual. Las curvas sin guardar no se exportan.

### Rutas y límites

El enrutamiento sigue al rack y es de solo lectura. Separar CC copia toda la automatización. Fusionar combina pistas idénticas o pide elegir una pista completa; Cancelar conserva todo. Guarda/descarta los borradores afectados antes de reasignar. Los destinos desactivados o ausentes conservan pistas suspendidas sin MIDI. Las pistas vinculadas comparten el máximo de 72; los controladores genéricos siguen limitados a 16. Requiere performance v24. Un control asignado con la indicación «En vivo» sigue la curva durante una nota sostenida. En los demás controles, la etiqueta indica cuándo se aplica el cambio.`
};
for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["sequencer_controller_sequencer", "sequencer_instrument_rack"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + instrumentAutomationHelp[language];
  }
}

const clipContentActionsHelp: Record<GuiLanguage, string> = {
 english: `### Duplicate and insert content

Right-click Duplicate to append linked patterns, groups or supergroups after the clip’s last musical item, using trailing silence first. Nested selections are copied to the clip root; sibling ranges keep their order and rests. Rest-only and cross-repetition selections cannot be duplicated. A loop becomes one Once clip containing its original repetitions plus one appended copy; cropped source content and repetition transposition are retained. Resolve pending structure first and reselect if prompted. Double-click the appended pattern to edit its notes independently. Apply or discard the notes and placement together. Choose **Apply** in the arranger to confirm the change; Undo restores it. Growth cannot overlap neighboring clips. Ungroup appears only for groups/supergroups. Double-click empty clip space or a rest to open Add content at the clicked quarter-master-beat position, inside the enclosing container where applicable. Overlapping insertion is rejected. Headers and automation curves retain their existing double-click behavior.`,
 german: `### Inhalte duplizieren und einfügen

Per Rechtsklick auf Duplizieren werden verknüpfte Patterns, Gruppen oder Supergruppen nach dem letzten musikalischen Inhalt des Clips angefügt; abschließende Pausen werden zuerst genutzt. Verschachtelte Auswahlen werden auf die Clip-Ebene kopiert, benachbarte Bereiche behalten Reihenfolge und Pausen. Reine Pausen und Auswahlen über mehrere Wiederholungen können nicht dupliziert werden. Ein Schleifenclip wird zu einem Einmal-Clip mit den ursprünglichen Wiederholungen und einer angefügten Kopie; ausgeblendeter Quellinhalt und Wiederholungstransposition bleiben erhalten. Offene Strukturänderungen zuerst klären und bei Aufforderung erneut auswählen. Doppelklicke auf das angefügte Pattern, um seine Noten unabhängig zu bearbeiten. Noten und Platzierung lassen sich gemeinsam speichern oder verwerfen. **Anwenden** im Arranger übernimmt die Änderung; Rückgängig stellt sie wieder her. Wachstum darf benachbarte Clips nicht überlappen. Gruppe auflösen erscheint nur für Gruppen/Supergruppen. Ein Doppelklick auf leeren Clip-Bereich oder eine Pause öffnet Inhalt hinzufügen an der angeklickten Viertel-Master-Schlag-Position, gegebenenfalls im umgebenden Container. Überlappungen werden abgelehnt. Kopfzeilen und Automationskurven behalten ihr Doppelklick-Verhalten.`,
 french: `### Dupliquer et insérer du contenu

Par clic droit, Dupliquer ajoute des motifs, groupes ou supergroupes liés après le dernier contenu musical du clip, en utilisant d’abord le silence final. Les sélections imbriquées sont copiées à la racine du clip ; les plages voisines conservent leur ordre et leurs silences. Les sélections de silences seuls ou couvrant plusieurs répétitions ne peuvent pas être dupliquées. Une boucle devient un seul clip Une fois, avec ses répétitions initiales et une copie ajoutée ; le contenu source masqué et la transposition des répétitions sont conservés. Résolvez d’abord la structure en cours et resélectionnez si nécessaire. Double-cliquez sur le motif ajouté pour modifier ses notes indépendamment. Enregistrez ou abandonnez ensemble ses notes et sa position. **Appliquer** dans l’arrangeur valide le changement ; Annuler le rétablit. L’agrandissement ne peut pas chevaucher les clips voisins. Dégrouper apparaît uniquement pour les groupes/supergroupes. Double-cliquez sur un espace vide ou un silence du clip pour ouvrir Ajouter du contenu à la position cliquée, alignée au quart de temps maître, dans le conteneur englobant si nécessaire. Les chevauchements sont refusés. Les en-têtes et courbes d’automation conservent leur comportement de double-clic.`,
 spanish: `### Duplicar e insertar contenido

Con el botón derecho, Duplicar añade patrones, grupos o supergrupos vinculados después del último contenido musical del clip, usando primero el silencio final. Las selecciones anidadas se copian a la raíz del clip; los intervalos de elementos vecinos conservan su orden y silencios. No se pueden duplicar selecciones de solo silencios ni de varias repeticiones. Un bucle se convierte en un único clip Una vez con sus repeticiones originales y una copia añadida; se conservan el contenido de origen oculto y la transposición de cada repetición. Resuelve primero la estructura pendiente y vuelve a seleccionar si se solicita. Haz doble clic en el patrón añadido para editar sus notas de forma independiente. Guarda o descarta sus notas y su posición a la vez. **Aplicar** en el arreglador confirma el cambio; Deshacer lo restaura. El crecimiento no puede solapar clips vecinos. Desagrupar aparece solo para grupos/supergrupos. Haz doble clic en un espacio vacío o silencio del clip para abrir Añadir contenido en la posición pulsada, ajustada a un cuarto de pulso maestro, dentro del contenedor correspondiente. Se rechazan las inserciones solapadas. Las cabeceras y curvas de automatización conservan su comportamiento de doble clic.`
};

for (const language of ["english", "german", "french", "spanish"] as const) {
  const editorHeading = {
    english: "Pattern editor settings", german: "Pattern-Editor einrichten",
    french: "Réglages de l’éditeur de motifs", spanish: "Ajustes del editor de patrones"
  }[language];
  sequencerHelpDocuments.sequencer_clip_arranger[language].markdown +=
    `\n\n### ${editorHeading}\n\n${patternEditorHelp[language]}`;
  const clipReference = [
    clipTransportHelp[language], followPlayheadHelp[language], clipEndHelp[language],
    directStructureHelp[language], structureRemovalHelp[language], unifiedContainerHelp[language],
    clipContentActionsHelp[language], instrumentAutomationHelp[language].replace(/^### /, "## ")
  ].join("\n\n");
  for (const id of ["sequencer_clip_arranger", "sequencer_multitrack_arranger"] as const) {
    sequencerHelpDocuments[id][language].markdown += "\n\n" + clipReference;
  }
}

for (const language of Object.keys(ENGINE_STATS_COPY) as GuiLanguage[]) {
  sequencerHelpDocuments.sequencer_instrument_rack[language].markdown += `\n\n### ${ENGINE_STATS_COPY[language].title}\n\n${ENGINE_STATS_COPY[language].help}`;
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const topic of ["sequencer_piano_rolls", "sequencer_tracks", "sequencer_track_editor", "sequencer_score_sequencer"] as const) {
    sequencerHelpDocuments[topic][language].markdown += "\n\n" + "### " + scratchCopy[language].title + "\n\n" + scratchpadHelp[language];
  }
}
