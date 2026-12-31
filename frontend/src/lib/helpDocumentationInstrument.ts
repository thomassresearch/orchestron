import { collapsiblePanelHelp } from "./helpDocumentationPanels";
import { performanceControllerHelp } from "./helpDocumentationPerformanceControllers";
import { controlFlowHelp } from "./helpDocumentationControlFlow";
import { audioDesignHelp } from "./helpDocumentationAudio";
import type { HelpDocumentAppendixSet, HelpDocumentSet, InstrumentHelpDocId } from "./helpDocumentationTypes";

export const instrumentHelpDocuments: HelpDocumentSet<InstrumentHelpDocId> = {
  instrument_patch_toolbar: {
    english: {
      title: "Instrument Patch Toolbar",
      markdown: `## Instrument Patch Toolbar

Use this area to organize patch files and main patch actions.

- Rename the current patch and edit its three-line description field, up to 2048 characters.
- Hover over the description field to see the full description in a tooltip.
- Load an existing patch into the current tab.
- Create a new patch draft.
- Save the current patch to the backend.
- Compile the current graph into Csound ORC/CSD.
- Export the compiled CSD file.

Each instrument tab keeps its own editable graph snapshot.`
    },
    german: {
      title: "Instrument Patch Toolbar",
      markdown: `## Instrument Patch Toolbar

Dieser Bereich steuert Patch-Dateien und Hauptaktionen.

- Aktuellen Patch umbenennen und das dreizeilige Beschreibungsfeld mit bis zu 2048 Zeichen bearbeiten.
- Mit der Maus über das Beschreibungsfeld fahren, um die vollständige Beschreibung als Tooltip anzuzeigen.
- Vorhandenen Patch in den aktuellen Tab laden.
- Neuen Patch-Entwurf erstellen.
- Aktuellen Patch im Backend speichern.
- Aktuellen Graphen in Csound ORC/CSD kompilieren.
- Kompilierte CSD-Datei exportieren.

Jeder Instrument-Tab behält eine eigene bearbeitbare Graph-Kopie.`
    },
    french: {
      title: "Barre de patch instrument",
      markdown: `## Barre de patch instrument

Cette zone gère les fichiers de patch et les actions principales.

- Renommer le patch courant et modifier son champ de description sur trois lignes, jusqu'a 2048 caracteres.
- Survolez le champ de description pour voir la description complète dans une infobulle.
- Charger un patch existant dans l'onglet courant.
- Créer un nouveau brouillon de patch.
- Enregistrer le patch courant sur le backend.
- Compiler le graphe courant en Csound ORC/CSD.
- Exporter le fichier CSD compilé.

Chaque onglet instrument garde son propre état de graphe éditable.`
    },
    spanish: {
      title: "Barra de patch de instrumento",
      markdown: `## Barra de patch de instrumento

Esta zona controla archivos de patch y acciones principales.

- Renombrar el patch actual y editar su campo de descripcion de tres lineas, hasta 2048 caracteres.
- Pasa el ratón sobre el campo de descripción para ver la descripción completa en una ayuda emergente.
- Cargar un patch existente en la pestaña actual.
- Crear un nuevo borrador de patch.
- Guardar el patch actual en el backend.
- Compilar el grafo actual a Csound ORC/CSD.
- Exportar el archivo CSD compilado.

Cada pestaña de instrumento mantiene su propio estado editable del grafo.`
    }
  },
  instrument_opcode_catalog: {
    english: {
      title: "Opcode Catalog",
      markdown: `## Opcode Catalog

Browse and insert opcodes into the graph editor.

On smaller screens, choose Add opcode. Search, move through results with ↑ and ↓, and press Enter to insert. Tab reaches help for the highlighted opcode. Escape closes the drawer.

- Search by opcode name, category, tags, or description.
- Click an opcode to add it to the graph.
- Drag and drop opcodes from this list into the graph canvas.

The icon and category help identify the signal role of each opcode.`
    },
    german: {
      title: "Opcode-Katalog",
      markdown: `## Opcode-Katalog

Hier werden Opcodes für den Graph Editor gesucht und eingefügt.

Auf kleinen Bildschirmen öffnet Opcode hinzufügen den Katalog. Suche, wähle mit ↑ oder ↓ und füge mit Eingabe ein. Tab führt zur Hilfe für den markierten Opcode. Escape schließt den Katalog.

- Suche nach Opcode-Name, Kategorie, Tags oder Beschreibung.
- Klick auf ein Opcode fügt es in den Graphen ein.
- Drag-and-drop aus dieser Liste in die Graph-Fläche.

Icon und Kategorie helfen bei der Einordnung der Signalrolle.`
    },
    french: {
      title: "Catalogue Opcode",
      markdown: `## Catalogue Opcode

Parcourez et insérez des opcodes dans l'éditeur de graphe.

Sur un petit écran, choisissez Ajouter un opcode. Recherchez, parcourez les résultats avec ↑ et ↓ puis insérez avec Entrée. Tab mène à l’aide du résultat actif. Échap ferme le catalogue.

- Rechercher par nom, catégorie, tags ou description.
- Cliquer sur un opcode pour l'ajouter au graphe.
- Glisser-deposer des opcodes vers le canevas du graphe.

L'icône et la catégorie aident à identifier le rôle du signal.`
    },
    spanish: {
      title: "Catálogo de Opcode",
      markdown: `## Catálogo de Opcode

Explora e inserta opcodes en el editor de grafos.

En pantallas pequeñas, elige Añadir opcode. Busca, recorre los resultados con ↑ y ↓ e inserta con Intro. Tab lleva a la ayuda del resultado activo. Escape cierra el catálogo.

- Busca por nombre, categoría, etiquetas o descripción.
- Haz clic en un opcode para agregarlo al grafo.
- Arrastra y suelta opcodes de esta lista al lienzo.

El ícono y la categoría ayudan a identificar el rol de la señal.`
    }
  },
  instrument_graph_editor: {
    english: {
      title: "Graph Editor",
      markdown: `## Graph Editor

This is the visual patching area for signal routing.

Select a node by clicking its title or focusing the title and pressing Enter. Edit an unconnected value in the node. Enter applies it, Escape cancels, and ƒx opens the formula editor. Hover or focus a socket to trace its cables and endpoints.

- Connect compatible ports between nodes.
- Edit node parameters in controls on each node.
- Select nodes or cables to inspect and delete them.
- Use the node-level \`?\` button to open opcode documentation.

Compilation order is derived from graph dependencies.`
    },
    german: {
      title: "Graph Editor",
      markdown: `## Graph Editor

Dies ist der visuelle Patch-Bereich für Signalrouting.

Klicke auf den Knotentitel oder fokussiere ihn und drücke Eingabe. Bearbeite unverbundene Werte im Knoten. Eingabe übernimmt, Escape verwirft und ƒx öffnet den Formeleditor. Zeige auf einen Anschluss oder fokussiere ihn, um Kabel und Endpunkte hervorzuheben.

- Kompatible Ports zwischen Nodes verbinden.
- Parameter direkt auf den Nodes bearbeiten.
- Nodes oder Kabel auswählen, prüfen und löschen.
- Die Node-\`?\`-Taste öffnet die Opcode-Dokumentation.

Die Kompilierungsreihenfolge folgt den Graph-Abhängigkeiten.`
    },
    french: {
      title: "Éditeur de graphe",
      markdown: `## Éditeur de graphe

Zone visuelle de patch pour le routage des signaux.

Cliquez sur le titre du nœud ou sélectionnez-le au clavier avec Entrée. Modifiez les valeurs non connectées dans le nœud. Entrée applique la valeur, Échap annule et ƒx ouvre l’éditeur de formule. Survolez un port ou placez-y le focus pour suivre ses câbles et leurs extrémités.

- Connecter des ports compatibles entre nœuds.
- Modifier les paramètres sur chaque nœud.
- Sélectionner nœuds ou connexions pour inspection/suppression.
- Le bouton \`?\` d'un nœud ouvre la documentation opcode.

L'ordre de compilation suit les dépendances du graphe.`
    },
    spanish: {
      title: "Editor de grafos",
      markdown: `## Editor de grafos

Zona visual de patch para enrutar señales.

Pulsa el título del nodo o enfócalo y pulsa Intro. Edita los valores sin conectar en el nodo. Intro aplica el valor, Escape cancela y ƒx abre el editor de fórmulas. Pasa el puntero por un puerto o enfócalo para resaltar sus cables y extremos.

- Conectar puertos compatibles entre nodos.
- Editar parámetros en cada nodo.
- Seleccionar nodos o conexiones para inspeccionar/eliminar.
- El botón \`?\` del nodo abre la documentación del opcode.

El orden de compilación depende de las dependencias del grafo.`
    }
  },
  instrument_runtime_panel: {
    english: {
      title: "Runtime Panel",
      markdown: `## Runtime Panel

Monitor and control runtime session behavior.

- Bind the active MIDI input for the current session.
- Inspect generated ORC output after compile.
- Monitor PCM queue depth, pending render work, underruns, overruns, and render/audio ratio.
- Review recent session events from WebSocket updates.

Use this panel while testing patches live.`
    },
    german: {
      title: "Runtime-Panel",
      markdown: `## Runtime-Panel

Überwachen und steuern der laufenden Session.

- Aktiven MIDI-Eingang für die Session binden.
- Generierten ORC-Output nach der Kompilierung prüfen.
- PCM-Puffer, ausstehendes Rendering, Underruns, Overruns und Render-/Audio-Verhältnis überwachen.
- Letzte Session-Events aus WebSocket-Updates ansehen.

Dieses Panel während Live-Tests verwenden.`
    },
    french: {
      title: "Panneau Runtime",
      markdown: `## Panneau Runtime

Surveillance et contrôle de la session runtime.

- Associer l'entrée MIDI active à la session courante.
- Inspecter la sortie ORC après compilation.
- Surveiller la file PCM, le rendu en attente, les sous-alimentations, les dépassements et le ratio rendu/audio.
- Consulter les événements récents de session (WebSocket).

Utilisez ce panneau pendant les tests en direct.`
    },
    spanish: {
      title: "Panel Runtime",
      markdown: `## Panel Runtime

Monitorea y controla el comportamiento de la sesión runtime.

- Vincula la entrada MIDI activa para la sesión actual.
- Revisa la salida ORC generada tras compilar.
- Supervisa la cola PCM, el render pendiente, los subdesbordamientos, los desbordamientos y la relación render/audio.
- Consulta eventos recientes de sesión via WebSocket.

Usa este panel durante pruebas en vivo.`
    }
  },
};

export const instrumentHelpAppendices: HelpDocumentAppendixSet<InstrumentHelpDocId> = {
  instrument_patch_toolbar: {
    english: `### Patch Library Workflow

- Tabs are local working slots. Switching tabs keeps each draft graph open, but does not save anything to the backend library by itself.
- \`Load Patch\` replaces the active tab with a saved patch snapshot, which is useful for comparing or reusing library patches without closing other tabs.
- Save the instrument to keep its graph, metadata and layout. Save Performance stores the engine settings. Instrument Save validates compilation first. Templates can be saved with incomplete graphs.
- \`New instrument\` creates a normal unsaved draft from a built-in or saved template. Template patches stay visible in Instrument Design, but are not available as Perform instruments.

### Action Differences

- \`Compile\` refreshes the generated ORC/CSD artifacts and compile status, but does not store the patch in the library.
- New instrument starts a fresh unsaved draft, while \`Clone\` creates another saved patch from the current one.
- While an instrument is uploading, editing the draft or switching tabs cancels the pending import. If the library has already accepted it, the new instrument stays in the library and the newer draft stays open. If the list is out of date, choose **Refresh list**.
- \`Export\` / \`Import\` move Orchestron instrument bundles, while \`Export CSD\` downloads the raw compiled Csound file for use outside the app.`,
    german: `### Workflow der Patch-Bibliothek

- Tabs sind lokale Arbeits-Slots. Beim Wechseln bleiben Entwuerfe offen, es wird aber nichts automatisch in der Backend-Bibliothek gespeichert.
- \`Load Patch\` ersetzt den aktiven Tab durch einen gespeicherten Patch-Snapshot. Das ist praktisch, um Library-Patches zu vergleichen oder wiederzuverwenden, ohne andere Tabs zu schliessen.
- Speichern sichert Graph, Metadaten und Layout des Instruments. Performance speichern sichert die Engine-Einstellungen. Beim Speichern des Instruments wird die Kompilierung geprüft. Templates dürfen unvollständige Graphen enthalten.
- \`Neues Instrument\` erzeugt einen normalen ungespeicherten Entwurf aus einem integrierten oder gespeicherten Template. Template-Patches bleiben im Instrument-Design sichtbar, sind aber nicht als Perform-Instrumente verfuegbar.

### Unterschiede der Aktionen

- \`Compile\` aktualisiert die erzeugten ORC/CSD-Artefakte und den Compile-Status, speichert den Patch aber nicht in der Bibliothek.
- Neues Instrument startet einen neuen ungespeicherten Entwurf, waehrend \`Clone\` einen zweiten gespeicherten Patch aus dem aktuellen erzeugt.
- Wenn du während des Hochladens den Entwurf änderst oder den Tab wechselst, wird der ausstehende Import abgebrochen. Hat die Bibliothek das Instrument bereits gespeichert, bleibt es dort verfügbar und dein neuerer Entwurf bleibt geöffnet. Wenn die Liste veraltet ist, wähle **Liste aktualisieren**.
- \`Export\` / \`Import\` bewegen Orchestron-Instrument-Bundles; \`Export CSD\` laedt die rohe kompilierte Csound-Datei fuer die Nutzung ausserhalb der App herunter.`,
    french: `### Workflow de la bibliotheque de patchs

- Les onglets sont des espaces de travail locaux. Changer d'onglet conserve chaque brouillon ouvert, mais ne sauvegarde rien dans la bibliotheque backend.
- \`Load Patch\` remplace l'onglet actif par un snapshot de patch sauvegarde ; c'est pratique pour comparer ou reutiliser des patchs de la bibliotheque sans fermer les autres onglets.
- Enregistrer sauvegarde le graphe, les métadonnées et la disposition de l’instrument. Enregistrer la performance conserve les réglages du moteur. L’enregistrement de l’instrument vérifie la compilation. Les modèles peuvent contenir des graphes incomplets.
- \`Nouvel instrument\` crée un brouillon normal non sauvegardé à partir d'un template intégré ou enregistré. Les patchs template restent visibles dans Instrument Design, mais ne sont pas disponibles comme instruments Perform.

### Differences entre les actions

- \`Compile\` rafraichit les artefacts ORC/CSD generes et l'etat de compilation, mais n'enregistre pas le patch dans la bibliotheque.
- Nouvel instrument demarre un nouveau brouillon non sauvegarde, tandis que \`Clone\` cree un deuxieme patch sauvegarde a partir du patch courant.
- Si vous modifiez le brouillon ou changez d’onglet pendant le transfert, l’importation en attente est annulée. Si la bibliothèque a déjà enregistré l’instrument, il y reste disponible et votre brouillon le plus récent reste ouvert. Si la liste n’est pas à jour, choisissez **Actualiser la liste**.
- \`Export\` / \`Import\` deplacent des bundles d'instrument Orchestron, alors que \`Export CSD\` telecharge le fichier Csound compile brut pour une utilisation hors de l'app.`,
    spanish: `### Flujo de biblioteca de patches

- Las pestanas son espacios de trabajo locales. Cambiar de pestana mantiene cada borrador abierto, pero no guarda nada por si solo en la biblioteca del backend.
- \`Load Patch\` reemplaza la pestana activa con un snapshot guardado del patch; esto sirve para comparar o reutilizar patches de la biblioteca sin cerrar otras pestanas.
- Guardar conserva el grafo, los metadatos y la disposición del instrumento. Guardar performance conserva los ajustes del motor. Al guardar el instrumento se comprueba la compilación. Las plantillas admiten grafos incompletos.
- \`Nuevo instrumento\` crea un borrador normal sin guardar a partir de un template integrado o guardado. Los patches template siguen visibles en Instrument Design, pero no estan disponibles como instrumentos en Perform.

### Diferencias entre acciones

- \`Compile\` actualiza los artefactos ORC/CSD generados y el estado de compilacion, pero no guarda el patch en la biblioteca.
- Nuevo instrumento inicia un borrador nuevo sin guardar, mientras que \`Clone\` crea otro patch guardado a partir del actual.
- Si editas el borrador o cambias de pestaña durante la carga, se cancela la importación pendiente. Si la biblioteca ya guardó el instrumento, seguirá disponible allí y tu borrador más reciente quedará abierto. Si la lista está desactualizada, selecciona **Actualizar lista**.
- \`Export\` / \`Import\` mueven bundles de instrumento de Orchestron, mientras que \`Export CSD\` descarga el archivo Csound compilado en bruto para usarlo fuera de la app.`
  },
  instrument_opcode_catalog: {
    english: `### Search And Discovery

- Search matches opcode name, category, tags, and description, so functional terms such as \`filter\`, \`midi\`, or \`reverb\` are enough to find relevant nodes.
- Icon and category labels mirror the graph editor's visual grouping, which helps identify generators, filters, MIDI utilities, and similar signal roles before insertion.
- Click insertion is fastest for rough sketching; drag-and-drop is better when node placement already matters.

### Catalog Help vs Opcode Docs

- This help explains how to find and place supported opcodes inside VisualCSound.
- Technical opcode details open from the placed node's \`?\` button and include ports, syntax, tags, and the direct Csound reference link.
- Only opcodes with app support appear here, so search results reflect what the graph editor and compiler can render end-to-end.`,
    german: `### Suche und Orientierung

- Die Suche gleicht Opcode-Name, Kategorie, Tags und Beschreibung ab, daher reichen Funktionsbegriffe wie \`filter\`, \`midi\` oder \`reverb\`, um passende Nodes zu finden.
- Icon und Kategorie spiegeln die visuelle Gruppierung des Graph Editors wider und helfen schon vor dem Einfuegen bei Generatoren, Filtern, MIDI-Helfern und aehnlichen Signalrollen.
- Klick-Einfuegen ist am schnellsten fuer grobe Skizzen; Drag-and-drop ist besser, wenn die Node-Position bereits wichtig ist.

### Katalog-Hilfe vs. Opcode-Dokumentation

- Diese Hilfe erklaert, wie unterstuetzte Opcodes in VisualCSound gefunden und platziert werden.
- Technische Opcode-Details oeffnen ueber die \`?\`-Taste eines platzierten Nodes und enthalten Ports, Syntax, Tags sowie den direkten Csound-Referenzlink.
- Hier erscheinen nur Opcodes mit App-Unterstuetzung; die Suchergebnisse entsprechen also dem, was Graph Editor und Compiler Ende-zu-Ende verarbeiten koennen.`,
    french: `### Recherche et reperage

- La recherche couvre le nom d'opcode, la categorie, les tags et la description ; des termes fonctionnels comme \`filter\`, \`midi\` ou \`reverb\` suffisent donc pour trouver les bons nœuds.
- Les icones et categories reprennent le regroupement visuel de l'editeur de graphe et aident a identifier generateurs, filtres, utilitaires MIDI et roles similaires avant insertion.
- Le clic pour inserer est le plus rapide pour esquisser un patch ; le glisser-deposer est preferable quand le placement du nœud compte deja.

### Aide du catalogue vs documentation opcode

- Cette aide explique comment trouver et placer les opcodes pris en charge dans VisualCSound.
- Les details techniques d'un opcode s'ouvrent depuis le bouton \`?\` du nœud place et incluent ports, syntaxe, tags et lien direct vers la reference Csound.
- Seuls les opcodes pris en charge par l'application apparaissent ici ; les resultats de recherche correspondent donc a ce que l'editeur de graphe et le compilateur savent rendre de bout en bout.`,
    spanish: `### Busqueda y orientacion

- La busqueda coincide con nombre de opcode, categoria, etiquetas y descripcion, asi que terminos funcionales como \`filter\`, \`midi\` o \`reverb\` bastan para encontrar nodos relevantes.
- El icono y la categoria reflejan la agrupacion visual del editor de grafos y ayudan a identificar generadores, filtros, utilidades MIDI y roles similares antes de insertar.
- Insertar con clic es lo mas rapido para esbozar; arrastrar y soltar funciona mejor cuando la posicion del nodo ya importa.

### Ayuda del catalogo vs documentacion de opcode

- Esta ayuda explica como encontrar y colocar opcodes compatibles dentro de VisualCSound.
- Los detalles tecnicos del opcode se abren desde el boton \`?\` del nodo colocado e incluyen puertos, sintaxis, etiquetas y el enlace directo a la referencia de Csound.
- Aqui solo aparecen opcodes con soporte de la app, asi que los resultados de busqueda reflejan lo que el editor de grafos y el compilador pueden procesar de extremo a extremo.`
  },
  instrument_graph_editor: {
    english: `### Working In The Graph

- Use the horizontal and vertical canvas scrollbars to navigate large patches, including expanded branch frames, even with Patch details closed. Drag a scrollbar or focus it with Tab and use the arrow keys. Scrolling preserves node positions and selection and stays synchronized with pan, zoom, and Fit.
- The canvas stores node positions, input-formula metadata, and other UI layout details with the patch, so reopening a saved patch restores the last arranged view.
- Connections should follow compatible port types, but the backend compiler remains the final source of truth for missing inputs, invalid formulas, and compile errors.
- The delete action only removes explicitly selected nodes or cables; casual socket interaction is intentionally prevented from tearing down existing wiring.
- Constant nodes expose inline value editing. Type complete numbers, including decimals such as .25, without refocusing the field between characters.

### Stored Values and Formulas

Bright-green inputs have an active stored value or formula, including stored zero or a value equal to the catalog default. Hover to see the source and value. Double-click with zero, one or multiple connections to edit. The field follows: formula → connected signals → stored value → catalog default → unset. An overridden stored value is labelled as an inactive fallback.

**Save input** stores unconnected numeric literals (including scientific notation) as values; arithmetic and connected expressions as formulas. **Reset input** removes both the formula and stored value, preserving cables. **After reset** previews the result. **Cancel** changes nothing. Literal-only inputs, text inputs, stereo names and coefficient lists retain their specialized editors and restrictions.

### Combining Multiple Signals On One Input

If multiple signals are connected to the **same input** of an opcode:

1. Select the opcode node.
2. Double-click the input connector of that target input.
3. The **Input Formula Assistant** opens.
4. Define how the signals are combined (for example \`in1 + in2\`, or \`in1 * 0.6 + in2 * 0.4\`).
5. Save the formula.

| Token | Meaning |
| --- | --- |
| \`in1\`, \`in2\`, ... | Connected incoming signals |
| \`sr\` | Audio sample rate configured for the patch |
| \`+\`, \`-\`, \`*\`, \`/\` | Arithmetic operators |
| \`(\`, \`)\` | Grouping / precedence |
| \`abs()\`, \`ceil()\`, \`floor()\`, \`ampdb()\`, \`dbamp()\` | Unary functions |

Select text and choose a function to wrap it. The fastest referenced input sets the result rate. Use I/K for comparisons, logic, conditions, limit bounds and pow exponents. Both branches can carry audio. Zero is false. Comparisons return 1 or 0.

\`% < <= > >= == != && || !\` \`in1 > 0 ? in2 : 0\` \`min(x,y,…)\` \`max(x,y,…)\` \`limit(x,lo,hi)\` \`pow(x,y)\` \`round frac sqrt exp log sin cos\``,
    german: `### Arbeiten im Graph Editor

- Mit den horizontalen und vertikalen Scrollleisten erreichst du alle Bereiche großer Patches, einschließlich aufgeklappter Zweigrahmen, auch bei eingeklappten Patch-Steuerelementen. Ziehe eine Scrollleiste oder fokussiere sie mit Tab und nutze die Pfeiltasten. Scrollen erhält Node-Positionen und Auswahl und bleibt mit Verschieben, Zoom und Einpassen synchron.
- Die Canvas speichert Node-Positionen, Input-Formula-Metadaten und weitere UI-Layout-Details zusammen mit dem Patch, sodass ein gespeicherter Patch wieder in der zuletzt angeordneten Ansicht oeffnet.
- Verbindungen sollten kompatiblen Port-Typen folgen, aber der Backend-Compiler bleibt die letzte Instanz fuer fehlende Eingänge, ungueltige Formeln und Compile-Fehler.
- Die Delete-Aktion entfernt nur explizit ausgewaehlte Nodes oder Kabel; lockere Socket-Interaktionen sollen bestehendes Wiring bewusst nicht versehentlich zerreissen.
- Constant-Nodes erlauben Inline-Wertbearbeitung. Gib vollständige Zahlen einschließlich Dezimalzahlen wie .25 ein, ohne das Feld zwischen Zeichen erneut anzuklicken.

### Gespeicherte Werte und Formeln

Hellgrüne Eingänge haben einen aktiven gespeicherten Wert oder eine Formel, auch bei null oder einem Wert gleich dem Katalogstandard. Beim Überfahren erscheinen Quelle und Wert. Doppelklick öffnet den Editor mit null, einer oder mehreren Verbindungen. Es gilt: Formel → verbundene Signale → gespeicherter Wert → Katalogstandard → nicht gesetzt. Überschriebene Werte erscheinen als inaktive gespeicherte Ersatzwerte.

**Eingang speichern** speichert unverbundene Zahlen (auch in wissenschaftlicher Schreibweise) als Werte, arithmetische und verbundene Ausdrücke als Formeln. **Eingang zurücksetzen** entfernt Formel und Wert und erhält die Kabel. **Nach dem Zurücksetzen** zeigt das Ergebnis vorab. **Abbrechen** ändert nichts. Eingänge für feste Zahlen, Texteingänge, Stereonamen und Koeffizientenlisten behalten ihre speziellen Editoren und Einschränkungen.

### Mehrere Signale auf demselben Eingang kombinieren

Wenn mehrere Signale mit **demselben Eingang** eines Opcodes verbunden sind:

1. Den Opcode-Node auswählen.
2. Den Eingangs-Connector dieses Eingangs doppelklicken.
3. Der **Input Formula Assistant** wird geöffnet.
4. Definieren, wie Signale kombiniert werden (z.B. \`in1 + in2\` oder \`in1 * 0.6 + in2 * 0.4\`).
5. Formel speichern.

| Token | Bedeutung |
| --- | --- |
| \`in1\`, \`in2\`, ... | Verbundene Eingangssignale |
| \`sr\` | Im Patch konfigurierte Audio-Sample-Rate |
| \`+\`, \`-\`, \`*\`, \`/\` | Arithmetische Operatoren |
| \`(\`, \`)\` | Gruppierung / Priorität |
| \`abs()\`, \`ceil()\`, \`floor()\`, \`ampdb()\`, \`dbamp()\` | Unäre Funktionen |

Markiere Text und wähle eine Funktion, um ihn als Argument einzusetzen. Der schnellste verwendete Eingang bestimmt die Ergebnisrate. Vergleiche, Logik, Bedingungen, limit-Grenzen und pow-Exponenten erfordern I/K. Beide Zweige können Audio liefern. Null ist falsch. Vergleiche ergeben 1 oder 0.

\`% < <= > >= == != && || !\` \`in1 > 0 ? in2 : 0\` \`min(x,y,…)\` \`max(x,y,…)\` \`limit(x,lo,hi)\` \`pow(x,y)\` \`round frac sqrt exp log sin cos\``,
    french: `### Travailler dans l'editeur de graphe

- Les barres de défilement horizontale et verticale permettent de parcourir les grands patchs, y compris les cadres de branches dépliés, même lorsque les commandes du patch sont repliées. Faites glisser une barre ou sélectionnez-la avec Tab, puis utilisez les touches fléchées. Le défilement conserve les positions des nœuds et la sélection et reste synchronisé avec le déplacement, le zoom et l’ajustement du graphe.
- Le canevas stocke les positions des nœuds, les metadonnees de formule d'entree et d'autres details de mise en page UI avec le patch ; rouvrir un patch sauvegarde restaure donc la derniere vue organisee.
- Les connexions doivent suivre des types de ports compatibles, mais le compilateur backend reste l'autorite finale pour les entrees manquantes, les formules invalides et les erreurs de compilation.
- L'action de suppression ne retire que les nœuds ou cables explicitement selectionnes ; une interaction normale avec les sockets ne doit pas casser le cablage existant par accident.
- Les nœuds constants permettent de saisir directement des nombres complets, y compris des décimales comme .25, sans recliquer dans le champ entre les caractères.

### Valeurs et formules enregistrées

Les entrées vert vif ont une valeur ou une formule enregistrée active, y compris zéro ou une valeur égale à celle du catalogue. Survolez pour voir la source et la valeur. Double-cliquez avec zéro, une ou plusieurs connexions pour modifier. Priorité : formule → signaux connectés → valeur enregistrée → valeur par défaut du catalogue → non défini. Une valeur remplacée apparaît comme valeur de repli inactive.

**Enregistrer l’entrée** stocke les nombres sans connexion (notation scientifique comprise) comme valeurs, et les expressions arithmétiques ou connectées comme formules. **Réinitialiser l’entrée** supprime formule et valeur, en conservant les câbles. **Après réinitialisation** indique le résultat à l’avance. **Annuler** ne change rien. Les entrées littérales, textes, noms stéréo et listes de coefficients conservent leurs éditeurs et restrictions spécifiques.

### Combiner plusieurs signaux sur la même entrée

Si plusieurs signaux sont connectés à **la même entrée** d'un opcode :

1. Sélectionnez le nœud opcode.
2. Double-cliquez le connecteur d'entrée cible.
3. L'**Input Formula Assistant** s'ouvre.
4. Définissez la formule de combinaison (ex. \`in1 + in2\` ou \`in1 * 0.6 + in2 * 0.4\`).
5. Enregistrez la formule.

| Token | Signification |
| --- | --- |
| \`in1\`, \`in2\`, ... | Signaux entrants connectés |
| \`sr\` | Fréquence d'échantillonnage audio configurée pour le patch |
| \`+\`, \`-\`, \`*\`, \`/\` | Opérateurs arithmétiques |
| \`(\`, \`)\` | Groupement / priorité |
| \`abs()\`, \`ceil()\`, \`floor()\`, \`ampdb()\`, \`dbamp()\` | Fonctions unaires |

Sélectionnez du texte puis une fonction pour utiliser la sélection comme argument. Le signal utilisé le plus rapide détermine le taux du résultat. Utilisez I/K pour les comparaisons, la logique, les conditions, les bornes de limit et les exposants de pow. Les deux branches acceptent un signal audio. Zéro signifie faux. Les comparaisons renvoient 1 ou 0.

\`% < <= > >= == != && || !\` \`in1 > 0 ? in2 : 0\` \`min(x,y,…)\` \`max(x,y,…)\` \`limit(x,lo,hi)\` \`pow(x,y)\` \`round frac sqrt exp log sin cos\``,
    spanish: `### Trabajo en el editor de grafos

- Las barras de desplazamiento horizontal y vertical permiten recorrer los patches grandes, incluidos los marcos de ramas expandidos, incluso con los controles del patch contraídos. Arrastra una barra o enfócala con Tab y usa las teclas de flecha. El desplazamiento conserva las posiciones de los nodos y la selección y se sincroniza con el movimiento del lienzo, el zoom y el ajuste del grafo.
- El lienzo guarda posiciones de nodos, metadatos de formulas de entrada y otros detalles de layout de la UI junto con el patch, asi que al reabrir un patch guardado se recupera la ultima disposicion.
- Las conexiones deben seguir tipos de puerto compatibles, pero el compilador del backend sigue siendo la referencia final para entradas faltantes, formulas invalidas y errores de compilacion.
- La accion de borrar solo elimina nodos o cables seleccionados de forma explicita; una interaccion casual con sockets no debe romper el cableado existente por accidente.
- Los nodos constantes permiten escribir números completos, incluidos decimales como .25, sin volver a enfocar el campo entre caracteres.

### Valores y fórmulas guardados

Las entradas de color verde brillante tienen un valor o fórmula guardado activo, incluido cero o un valor igual al predeterminado del catálogo. Pasa el cursor para ver la fuente y el valor. Haz doble clic con cero, una o varias conexiones para editar. Prioridad: fórmula → señales conectadas → valor guardado → valor predeterminado del catálogo → sin definir. Un valor reemplazado aparece como respaldo guardado inactivo.

**Guardar entrada** guarda números sin conexión (incluida la notación científica) como valores, y expresiones aritméticas o conectadas como fórmulas. **Restablecer entrada** elimina fórmula y valor, conservando los cables. **Después de restablecer** muestra el resultado previsto. **Cancelar** no cambia nada. Las entradas literales, textos, nombres estéreo y listas de coeficientes mantienen sus editores y restricciones específicos.

### Combinar múltiples señales en la misma entrada

Si múltiples señales están conectadas a **la misma entrada** de un opcode:

1. Selecciona el nodo opcode.
2. Haz doble clic en el conector de esa entrada.
3. Se abre el **Input Formula Assistant**.
4. Define la fórmula de combinación (por ejemplo \`in1 + in2\` o \`in1 * 0.6 + in2 * 0.4\`).
5. Guarda la fórmula.

| Token | Significado |
| --- | --- |
| \`in1\`, \`in2\`, ... | Señales entrantes conectadas |
| \`sr\` | Frecuencia de muestreo de audio configurada en el patch |
| \`+\`, \`-\`, \`*\`, \`/\` | Operadores aritméticos |
| \`(\`, \`)\` | Agrupación / precedencia |
| \`abs()\`, \`ceil()\`, \`floor()\`, \`ampdb()\`, \`dbamp()\` | Funciones unarias |

Selecciona texto y elige una función para usarlo como argumento. La entrada utilizada más rápida determina la tasa del resultado. Usa I/K para comparaciones, lógica, condiciones, límites de limit y exponentes de pow. Ambas ramas admiten audio. Cero significa falso. Las comparaciones devuelven 1 o 0.

\`% < <= > >= == != && || !\` \`in1 > 0 ? in2 : 0\` \`min(x,y,…)\` \`max(x,y,…)\` \`limit(x,lo,hi)\` \`pow(x,y)\` \`round frac sqrt exp log sin cos\``
  },
  instrument_runtime_panel: {
    english: `### Live Test Workflow

- The MIDI input selector binds external hardware or DAW input to the active runtime session of the current patch. It is session-specific, so changing sessions can change the available binding.
- Compile output shows the generated ORC used for runtime, which is useful when checking how formulas, GEN data, and meta-opcodes were rendered.
- Session events list recent backend/runtime messages so start, stop, compile, and error transitions can be verified without leaving the patch page.

### Audio Mode Details

- Runtime audio always uses browser-clock mode. A dedicated worker owns the PCM socket and refill loop, AudioWorklet consumes the shared queue, and the panel reports queue depth, pending render work, underruns, overruns, and render/audio ratio.
- If the panel is collapsed, the graph header can show it again with \`Show runtime\`.`,
    german: `### Workflow fuer Live-Tests

- Der MIDI-Input-Selector bindet externe Hardware- oder DAW-Eingaben an die aktive Runtime-Session des aktuellen Patches. Die Bindung ist sessionspezifisch; ein Session-Wechsel kann also auch die Zuweisung aendern.
- Der Compile-Output zeigt das erzeugte ORC, das die Runtime wirklich benutzt. Das hilft beim Pruefen, wie Formeln, GEN-Daten und Meta-Opcodes gerendert wurden.
- Session-Events listen juengste Backend-/Runtime-Meldungen auf, sodass Start-, Stop-, Compile- und Fehler-Uebergaenge direkt auf der Patch-Seite nachvollzogen werden koennen.

### Details zum Audio-Modus

- Die Runtime nutzt immer den Browser-Clock-Modus. Ein dedizierter Worker besitzt PCM-Socket und Refill-Schleife, AudioWorklet verbraucht die gemeinsame Queue, und das Panel zeigt Queue-Tiefe, ausstehendes Rendering, Underruns, Overruns und Render-/Audio-Verhaeltnis.
- Ist das Panel eingeklappt, kann es ueber \`Show runtime\` in der Kopfzeile des Graph Editors wieder eingeblendet werden.`,
    french: `### Workflow de test live

- Le selecteur d'entree MIDI relie le materiel externe ou l'entree DAW a la session runtime active du patch courant. Cette liaison est propre a la session ; changer de session peut donc changer l'affectation disponible.
- La sortie de compilation montre l'ORC genere utilise par la runtime, ce qui aide a verifier comment les formules, donnees GEN et meta-opcodes ont ete rendus.
- Les evenements de session listent les messages backend/runtime recents afin de verifier les transitions de demarrage, d'arret, de compilation et d'erreur sans quitter la page du patch.

### Details du mode audio

- L'audio runtime utilise toujours le mode browser-clock. Un worker dedie gere le socket PCM et le remplissage, AudioWorklet consomme la file partagee, et le panneau affiche la profondeur de file, le rendu en attente, les sous-alimentations, les depassements et le ratio rendu/audio.
- Si le panneau est replie, l'en-tete du graphe peut le rouvrir via \`Show runtime\`.`,
    spanish: `### Flujo de prueba en vivo

- El selector de entrada MIDI enlaza hardware externo o entrada de DAW con la sesion runtime activa del patch actual. La vinculacion es especifica de la sesion, asi que al cambiar de sesion puede cambiar tambien la asignacion disponible.
- La salida de compilacion muestra el ORC generado que usa el runtime, lo que ayuda a comprobar como se renderizaron formulas, datos GEN y meta-opcodes.
- Los eventos de sesion listan mensajes recientes del backend/runtime para verificar transiciones de inicio, parada, compilacion y error sin salir de la pagina del patch.

### Detalles del modo de audio

- El audio runtime usa siempre el modo browser-clock. Un worker dedicado gestiona el socket PCM y el rellenado, AudioWorklet consume la cola compartida y el panel muestra profundidad de cola, render pendiente, subdesbordamientos, desbordamientos y relacion render/audio.
- Si el panel esta colapsado, el encabezado del editor de grafos puede volver a mostrarlo con \`Show runtime\`.`
  },
};

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["instrument_patch_toolbar", "instrument_graph_editor", "instrument_runtime_panel"] as const) {
    const appendix = instrumentHelpAppendices[id];
    if (appendix) appendix[language] = (appendix[language] ?? "") + "\n\n" + audioDesignHelp[language];
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  for (const id of ["instrument_graph_editor", "instrument_opcode_catalog", "instrument_patch_toolbar"] as const) {
    const appendix = instrumentHelpAppendices[id] ?? (instrumentHelpAppendices[id] = { english: "", german: "", french: "", spanish: "" });
    appendix[language] = (appendix[language] ?? "") + "\n\n" + controlFlowHelp[language];
  }
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  instrumentHelpAppendices.instrument_graph_editor![language] += "\n\n" + performanceControllerHelp(language, "design");
  instrumentHelpAppendices.instrument_opcode_catalog![language] += "\n\n" + performanceControllerHelp(language, "design");
}

for (const language of ["english", "german", "french", "spanish"] as const) {
  instrumentHelpDocuments.instrument_patch_toolbar[language].markdown += "\n\n" + collapsiblePanelHelp[language].design;
  instrumentHelpDocuments.instrument_runtime_panel[language].markdown += "\n\n" + collapsiblePanelHelp[language].runtime;
}

const instrumentTypeHelp = {
  english: "### Types and patch search\n\nLoad Patch opens collapsed type groups with counts and alphabetically sorted patches. Type at least four characters to search names and descriptions across all groups; results update after a 500 ms typing pause. Shorter queries restore browsing. Up/Down navigates, Enter selects or expands, and Escape closes. Closing resets search. Already-open patches are excluded.\n\nTypes survive save, clone, templates, restored tabs and instrument/performance JSON/ZIP export and import. Older always-on patches become Continuous; other types are inferred from names, then descriptions, with Melody as the fallback. You can correct the type; renaming does not reclassify it. Audio effects that must run continuously belong to Continuous, while Drones and Effects / Noise use MIDI notes.",
  german: "### Typen und Patch-Suche\n\nPatch laden öffnet eingeklappte Typgruppen mit Anzahl und alphabetisch sortierten Patches. Mindestens vier Zeichen durchsuchen Namen und Beschreibungen aller Gruppen; Ergebnisse erscheinen nach 500 ms Tipp-Pause. Kürzere Eingaben zeigen wieder die Gruppen. Auf/Ab navigiert, Enter wählt oder klappt auf, Escape schließt. Schließen setzt die Suche zurück. Bereits geöffnete Patches werden ausgeblendet.\n\nTypen bleiben beim Speichern, Klonen, bei Vorlagen, wiederhergestellten Tabs und Instrument-/Performance-Import und -Export als JSON/ZIP erhalten. Alte immer aktive Patches werden Kontinuierlich; andere Typen werden aus Namen, danach Beschreibungen abgeleitet, mit Melodie als Standard. Der Typ ist korrigierbar; Umbenennen ändert ihn nicht. Dauerhafte Audioeffekte gehören zu Kontinuierlich, Drones und Effekte / Geräusche verwenden MIDI-Noten.",
  french: "### Types et recherche de patchs\n\nCharger patch ouvre des groupes de types repliés avec leur nombre de patchs, triés alphabétiquement. Saisissez au moins quatre caractères pour rechercher dans les noms et descriptions de tous les groupes ; les résultats apparaissent après une pause de 500 ms. Une saisie plus courte rétablit les groupes. Haut/Bas navigue, Entrée sélectionne ou déplie, Échap ferme. Fermer réinitialise la recherche. Les patchs déjà ouverts sont exclus.\n\nLes types sont conservés lors de l’enregistrement, du clonage, des modèles, de la restauration des onglets et des imports/exports JSON/ZIP d’instruments ou de performances. Les anciens patchs toujours actifs deviennent Continu ; les autres types sont déduits des noms puis des descriptions, avec Mélodie par défaut. Vous pouvez corriger le type ; renommer ne le modifie pas. Les effets audio permanents utilisent Continu, tandis que Bourdons et Effets / Bruit utilisent les notes MIDI.",
  spanish: "### Tipos y búsqueda de patches\n\nCargar patch abre grupos de tipos plegados con recuentos y patches ordenados alfabéticamente. Escribe al menos cuatro caracteres para buscar nombres y descripciones en todos los grupos; los resultados aparecen tras una pausa de 500 ms. Una consulta más corta restaura los grupos. Arriba/Abajo navega, Intro selecciona o expande y Escape cierra. Cerrar restablece la búsqueda. Se excluyen los patches ya abiertos.\n\nLos tipos se conservan al guardar, clonar, usar plantillas, restaurar pestañas e importar/exportar instrumentos o interpretaciones en JSON/ZIP. Los antiguos patches siempre activos pasan a Continuo; los demás tipos se deducen primero de los nombres y luego de las descripciones, con Melodía por defecto. Puedes corregir el tipo; renombrar no lo cambia. Los efectos de audio permanentes usan Continuo, mientras Drones y Efectos / Ruido usan notas MIDI."
};
for (const language of ["english", "german", "french", "spanish"] as const) {
  instrumentHelpDocuments.instrument_patch_toolbar[language].markdown += "\n\n" + instrumentTypeHelp[language];
}
