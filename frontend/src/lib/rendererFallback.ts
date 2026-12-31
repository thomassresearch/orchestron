import type { GuiLanguage } from "../types";

function message(english: string, german: string, french: string, spanish: string) {
  return { english, german, french, spanish };
}

const opcode = message(
    "An opcode has not been verified for parallel playback.", "Ein Opcode wurde für die parallele Wiedergabe nicht geprüft.",
    "Un opcode n’a pas été validé pour la lecture parallèle.", "Un opcode no se ha validado para la reproducción paralela.");

const asset = message(
    "The engine cannot verify how to safely duplicate a sound asset in memory.", "Die Engine kann nicht sicherstellen, dass sich eine Klangdatei gefahrlos im Speicher duplizieren lässt.",
    "Le moteur ne peut pas garantir la duplication d’une ressource audio en mémoire.", "El motor no puede garantizar que sea seguro duplicar un recurso de audio en memoria.");

const table = message(
    "The engine cannot verify that the renderers can use separate Csound tables safely.", "Die Engine kann die sichere Nutzung getrennter Csound-Tabellen nicht bestätigen.",
    "Le moteur ne peut pas garantir que les moteurs utilisent des tables Csound séparées en toute sécurité.", "El motor no puede garantizar el uso seguro de tablas Csound separadas.");

const explanations: Record<string, Record<GuiLanguage, string>> = {
  opcode_unclassified: opcode,
  opcode_definition_changed: opcode,
  asset_memory_unknown: asset,
  asset_state_unqualified: asset,
  ftgenonce_ownership_unknown: table,
  table_generator_state_unknown: table,
  sample_table_alias_unknown: table,
  private_table_alias_unknown: table,
  resource_scope_unclassified: message(
    "The engine cannot determine which resources the renderers must share.", "Die Engine kann nicht ermitteln, welche Ressourcen die Renderer gemeinsam nutzen müssen.",
    "Le moteur ne peut pas déterminer les ressources à partager.", "El motor no puede determinar qué recursos se deben compartir."),
  capacity_unknown: message(
    "The server could not determine how much CPU or memory is available for parallel playback.",
    "Der Server konnte die verfügbare CPU-Leistung oder den freien Speicher für die parallele Wiedergabe nicht ermitteln.",
    "Le serveur n’a pas pu déterminer les ressources CPU ou la mémoire disponibles pour la lecture parallèle.",
    "El servidor no pudo determinar la capacidad de CPU o la memoria disponible para la reproducción paralela."),
  insufficient_cpu_capacity: message(
    "Too little CPU capacity remains after reserving resources for the server and other sessions.",
    "Nach Abzug der Reserven für den Server und andere Sitzungen bleibt zu wenig CPU-Leistung.",
    "La capacité CPU restante après réservation pour le serveur et les autres sessions est insuffisante.",
    "Queda poca capacidad de CPU tras reservar recursos para el servidor y otras sesiones."),
  insufficient_memory_capacity: message(
    "The server has too little free memory to run the renderers together.",
    "Der Server hat zu wenig freien Arbeitsspeicher für mehrere Renderer.",
    "Le serveur manque de mémoire libre pour exécuter plusieurs moteurs.",
    "El servidor no tiene suficiente memoria libre para ejecutar varios motores."),
  insufficient_shared_memory_capacity: message(
    "There is too little shared memory in /dev/shm to exchange audio between renderers.",
    "In /dev/shm ist zu wenig gemeinsamer Speicher für den Audioaustausch zwischen den Renderern frei.",
    "La mémoire partagée dans /dev/shm est insuffisante pour échanger l’audio entre les moteurs.",
    "Falta memoria compartida en /dev/shm para intercambiar audio entre motores."),
  insufficient_descriptor_capacity: message(
    "The server has too few file descriptors available to start multiple renderers.",
    "Der Server hat zu wenige freie Dateideskriptoren für mehrere Renderer.",
    "Le serveur manque de descripteurs de fichiers libres pour démarrer plusieurs moteurs.",
    "El servidor no dispone de suficientes descriptores de archivo para iniciar varios motores."),
  recent_render_pressure: message(
    "The server recently detected overload or CPU throttling. Try starting the instruments again in 30 seconds.",
    "Der Server hat eine Überlastung oder CPU-Drosselung erkannt. Starte die Instrumente in 30 Sekunden erneut.",
    "Le serveur a détecté une surcharge ou une limitation du CPU. Relancez les instruments dans 30 secondes.",
    "El servidor detectó sobrecarga o limitación de CPU. Vuelva a iniciar los instrumentos en 30 segundos."),
  previous_parallel_failure: message(
    "Parallel playback failed earlier in this session. Further starts use a single renderer.",
    "Die parallele Wiedergabe ist in dieser Sitzung bereits fehlgeschlagen. Weitere Starts verwenden einen Renderer.",
    "La lecture parallèle a déjà échoué dans cette session. Les prochains démarrages utilisent un seul moteur.",
    "La reproducción paralela ya falló en esta sesión. Los siguientes inicios usan un solo motor."),
  native_backend_unavailable: message(
    "The native Csound engine is unavailable on this server.", "Die native Csound-Engine ist auf diesem Server nicht verfügbar.",
    "Le moteur Csound natif est indisponible sur ce serveur.", "El motor nativo de Csound no está disponible en este servidor."),
  parallel_prepare_failed: message(
    "The engine could not prepare the performance for parallel playback.", "Die Engine konnte die Performance nicht für die parallele Wiedergabe vorbereiten.",
    "Le moteur n’a pas pu préparer la performance pour la lecture parallèle.", "El motor no pudo preparar la interpretación para la reproducción paralela."),
  parallel_start_failed: message(
    "The engine could not start the parallel renderers.", "Die Engine konnte die parallelen Renderer nicht starten.",
    "Le moteur n’a pas pu démarrer les processus de rendu parallèle.", "El motor no pudo iniciar los procesos de renderizado paralelo."),
  parallel_not_qualified: message(
    "Parallel playback has not been verified for this setup.", "Die parallele Wiedergabe wurde für diese Konfiguration nicht bestätigt.",
    "La lecture parallèle n’a pas été validée pour cette configuration.", "No se ha validado la reproducción paralela para esta configuración."),
  qualification_build_changed: message(
    "The engine version changed since validation.", "Die Engine-Version hat sich seit der Prüfung geändert.",
    "La version du moteur a changé depuis la validation.", "La versión del motor ha cambiado desde la validación."),
  qualification_capacity_changed: message(
    "Fewer CPUs are available than the verified setup requires.", "Es sind weniger CPUs verfügbar als für die geprüfte Konfiguration erforderlich.",
    "Il y a moins de CPU disponibles que prévu pour la configuration validée.", "Hay menos CPU disponibles de las que requiere la configuración validada."),
  invalid_resource_estimate: message(
    "The engine could not verify the resources needed for parallel playback.", "Die Engine konnte den Ressourcenbedarf der parallelen Wiedergabe nicht bestätigen.",
    "Le moteur n’a pas pu vérifier les ressources nécessaires à la lecture parallèle.", "El motor no pudo verificar los recursos necesarios para la reproducción paralela."),
  sample_table_capacity_exceeded: message(
    "Copies of the sample tables would exceed the memory limit.", "Kopien der Sample-Tabellen würden das Speicherlimit überschreiten.",
    "Les copies des tables d’échantillons dépasseraient la limite de mémoire.", "Las copias de las tablas de muestras superarían el límite de memoria."),
  insufficient_capacity: message(
    "Parallel playback needs at least three renderer slots.", "Die parallele Wiedergabe benötigt mindestens drei Renderer-Plätze.",
    "La lecture parallèle nécessite au moins trois places pour les moteurs.", "La reproducción paralela necesita espacio para al menos tres motores."),
  insufficient_concurrency: message(
    "The instruments and effects form fewer than two groups that can run independently.",
    "Die Instrumente und Effekte lassen sich nicht in mindestens zwei unabhängige Gruppen aufteilen.",
    "Les instruments et effets ne forment pas deux groupes pouvant fonctionner indépendamment.",
    "Los instrumentos y efectos no forman al menos dos grupos que puedan funcionar de forma independiente."),
  colocation_closure: message(
    "Some connected stages must run together to avoid a routing cycle.", "Einige verbundene Stufen müssen zusammen laufen, um eine Routingschleife zu vermeiden.",
    "Certaines étapes liées doivent rester ensemble pour éviter une boucle de routage.", "Algunas etapas conectadas deben ejecutarse juntas para evitar un bucle de enrutamiento."),
  boundary_budget_exceeded: message(
    "Splitting the audio routing would require too many buses or too much shared audio memory.",
    "Eine Aufteilung des Routings würde zu viele Busse oder zu viel gemeinsamen Audiospeicher benötigen.",
    "Répartir le routage audio demanderait trop de bus ou de mémoire audio partagée.",
    "Dividir el enrutamiento de audio requeriría demasiados buses o demasiada memoria de audio compartida."),
  insufficient_estimated_benefit: message(
    "The expected speed gain is too small to justify parallel playback.", "Der erwartete Geschwindigkeitsgewinn ist für die parallele Wiedergabe zu gering.",
    "Le gain de vitesse prévu est trop faible pour justifier la lecture parallèle.", "La mejora de velocidad prevista es demasiado pequeña para justificar la reproducción paralela."),
  legacy_compile_path: message(
    "This performance uses legacy routing without an explicit mixer graph.", "Diese Performance verwendet älteres Routing ohne expliziten Mixergraphen.",
    "Cette performance utilise un ancien routage sans graphe de mixage explicite.", "Esta interpretación usa enrutamiento antiguo sin un grafo de mezcla explícito."),
  engine_channels_unqualified: message(
    "Parallel playback requires stereo output.", "Die parallele Wiedergabe erfordert eine Stereoausgabe.",
    "La lecture parallèle nécessite une sortie stéréo.", "La reproducción paralela requiere salida estéreo."),
  soundfont_handle_unknown: message(
    "Connect sfload directly to the ifilhandle input of sfinstr3.", "Verbinde sfload direkt mit dem ifilhandle-Eingang von sfinstr3.",
    "Reliez directement sfload à l’entrée ifilhandle de sfinstr3.", "Conecte sfload directamente a la entrada ifilhandle de sfinstr3."),
  soundfont_handle_escape: message(
    "A SoundFont handle is used outside its local player.", "Ein SoundFont-Handle wird außerhalb des lokalen Players verwendet.",
    "Un identifiant SoundFont est utilisé hors de son lecteur local.", "Se usa un identificador de SoundFont fuera de su reproductor local."),
  grain3_seed_unproven: message(
    "grain3 needs a predictable positive seed for parallel playback.", "grain3 benötigt für die parallele Wiedergabe einen vorhersehbaren positiven Startwert.",
    "grain3 nécessite une graine positive prévisible pour la lecture parallèle.", "grain3 necesita una semilla positiva predecible para la reproducción paralela."),
  sample_local_score_reference: message(
    "A sampler expression uses a local instrument number or table index.", "Ein Sampler-Ausdruck verwendet eine lokale Instrumentennummer oder einen Tabellenindex.",
    "Une expression de l’échantillonneur utilise un numéro d’instrument local ou un indice de table.", "Una expresión del muestreador usa un número de instrumento local o un índice de tabla."),
  expression_state_unknown: message(
    "An expression may depend on shared Csound state.", "Ein Ausdruck hängt möglicherweise vom gemeinsamen Csound-Zustand ab.",
    "Une expression peut dépendre de l’état partagé de Csound.", "Una expresión puede depender del estado compartido de Csound."),
  unbounded_table_allocation: message(
    "Creating a table for each note could use unbounded memory.", "Eine neue Tabelle pro Note kann unbegrenzt Speicher belegen.",
    "Créer une table par note pourrait consommer une quantité illimitée de mémoire.", "Crear una tabla por nota podría consumir memoria sin límite.")
};

const unknown = message(
  "The engine reported the following restriction on parallel playback.", "Die Engine meldet folgende Einschränkung für die parallele Wiedergabe.",
  "Le moteur signale la restriction suivante pour la lecture parallèle.", "El motor indica la siguiente restricción para la reproducción paralela.");

export function rendererFallback(reason: string, language: GuiLanguage) {
  // Planner codes are comma-separated. Preparation and startup errors carry free-form detail after a colon.
  const codes = reason.split(":", 1)[0].split(",").map(code => code.trim());
  const messages = codes.map(code => explanations[code]?.[language] ?? unknown[language]);
  return [...new Set(messages)].join(" ");
}
