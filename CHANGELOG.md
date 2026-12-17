# Änderungen

Versionsnummern folgen dem Schema `Major.Minor.Patch`. Ändert sich das Datenformat, steht es hier dabei.

## 1.6.1 – 2026-12-17

Datenformat bleibt 1.

- Behoben: In der Board-Liste lag der Knopf „Duplizieren“ über dem Board-Namen. Ein Klick auf einen Namen hat deshalb das Board kopiert statt es zu öffnen, und die Namen waren nicht zu sehen. Der Fehler steckte schon seit 1.0.0 in der Liste.
- Lange Board-Namen werden in der Liste gekürzt, der volle Name steht im Hinweis beim Darüberfahren. Die Liste bleibt auch auf dem Handy ganz im Bild.
- Nach dem Duplizieren sagt ein Hinweis, dass jetzt die Kopie offen ist, und nennt ihren Namen.

## 1.6.0 – 2026-12-17

Datenformat bleibt 1. Zeichnungen sind die bekannten Elementtypen `shape`, `link` und `text` mit dem neuen optionalen Feld `sketch: true`. Dazu kommen optionale Stil-Felder: `stroke`, `fill`, `lw`, `line`, `rough`, `sharp`, `font` und `size` bei Formen, `lw`, `line`, `rough` und `bend` bei Pfeilen, `font` bei Texten. Ältere Versionen zeigen Zeichnungen im bisherigen glatten Stil.

- Zeichen-Modus wie in Excalidraw: Oben in der Werkzeugleiste schaltest du zwischen den Mindmap-Werkzeugen und den Zeichen-Werkzeugen um. Jedes Board merkt sich auf dem Gerät, womit du zuletzt gearbeitet hast.
- Werkzeuge: Rechteck (`R`), Raute (`D`), Ellipse (`O`), Pfeil (`A`), Linie (`L`), Stift (`P`), Text (`T`) und Bild (`B`). Wie in Excalidraw gehen auch die Zahlen `1` bis `9`.
- Formen und Pfeile ziehst du in der gewünschten Größe auf. Mit `⇧` werden Formen quadratisch oder rund, und Pfeile rasten in 15°-Schritten ein. Mit `⌥` wächst eine Form aus der Mitte. Ein Klick setzt eine Form in normaler Größe.
- Handgezeichneter Look: Linien sind leicht wackelig und doppelt gezogen, Füllungen schraffiert, Texte in Handschrift. Jede Zeichnung sieht auf allen Geräten gleich aus.
- Pfeile haften an Formen, Texten, Bildern, Haftnotizen und Mindmap-Themen und wandern beim Verschieben mit. Ein Rahmen zeigt vorher, woran ein Pfeil hängen bleibt. Ziehst du den Punkt in der Mitte eines Pfeils zur Seite, wird er zum Bogen.
- Stil-Leiste links, wie in Excalidraw: Strich- und Hintergrundfarbe, Füllung (schraffiert, kreuzschraffiert, voll), Strichstärke, Strichart (durchgezogen, gestrichelt, gepunktet), Linienführung (sauber bis sehr skizzenhaft), Ecken, Pfeilspitzen, Schrift und Schriftgröße. Sie gilt für die Auswahl und für alles, was du danach zeichnest. Auf dem Handy ist sie zuerst eingeklappt.
- Im Zeichen-Modus schreibt ein Doppelklick auf die freie Fläche einen Text. Ein Doppelklick in eine Form schreibt in die Form hinein. Die Form wächst mit, wenn der Text länger wird.
- Hohle Formen lassen sich nur an ihrer Linie anklicken, damit du darin weiter auswählen und zeichnen kannst. Ist eine hohle Form ausgewählt, ziehst du sie auch von innen. Die Größe änderst du an allen vier Ecken.
- Wird eine Form gelöscht, bleibt ein Pfeil daran stehen, und sein Ende bleibt an der alten Stelle. `⌘ Z` holt beides zurück.
- Im dunklen Look werden die Linienfarben heller angezeigt, damit sie sich vom Hintergrund abheben. Gespeichert bleibt die gewählte Farbe.
- Der PNG-Export zeichnet alles so wie auf dem Bildschirm, mit Handschrift.
- Behoben: In den Hinweisen an der Werkzeugleiste war der Buchstabe des Tastenkürzels kaum zu lesen.

## 1.5.0 – 2026-12-15

Datenformat bleibt 1. Neu sind nur die optionalen Felder `anki` und `dim` an Mindmap-Themen, alte Boards funktionieren unverändert.

- Anki-Zeichen: Mit dem Knopf mit dem Anki-Symbol in der Leiste über einem Thema markierst du es als „in Anki“, etwa wenn der Ablauf aus den Notizen schon als Karteikarten in Anki steht. Das Symbol erscheint dann klein am Thema, neben dem Notiz-Zeichen. Nochmal klicken entfernt die Markierung.
- Ausgrauen: Der Knopf mit dem halben Kreis graut ein Thema samt Unterthemen aus, etwa Details, die du nicht mehr lernen musst. Sie bleiben in der Mindmap, treten aber zurück.
- Der gleiche Knopf oben rechts zeigt alle ausgegrauten Themen vorübergehend normal, zum Beispiel für den Export. Ein zweiter Klick graut sie wieder aus. Er erscheint, sobald ein Thema ausgegraut ist.
- Mehrere ausgewählte Themen lassen sich auf einmal markieren oder ausgrauen.
- Der PNG-Export zeigt Anki-Symbole und ausgegraute Themen so, wie sie gerade auf dem Bildschirm stehen.

## 1.4.0 – 2026-12-14

Datenformat bleibt 1. Ein Zusatz-Ast ist eine Verbindung (`link`) mit dem neuen optionalen Feld `branch: true`: `a` ist das zweite Oberthema, `b` das Thema. Ältere Versionen zeigen ihn als einfache Linie ohne Pfeil.

- Zweites Oberthema: Ein Thema kann zusätzlich unter einem zweiten Oberthema hängen, etwa „Roadmapping“ unter „Produktstrategie“ und unter „Produktinnovation“. Ein Zusatz-Ast in der Farbe des zweiten Oberthemas verbindet die beiden.
- Anlegen: das Thema mit gedrückter `⌥`-Taste (Windows: `Alt`) auf das zweite Oberthema ziehen. Ohne Tastatur geht es über den Knopf „Zweites Oberthema“ über dem Thema und einen Tipp auf das Oberthema.
- Platz, Zuklappen und Löschen richten sich nach dem ersten Oberthema. Klappst du das zweite Oberthema zu, verschwindet nur der Zusatz-Ast. Schiebst du das Thema zwischen die beiden Gruppen, werden beide Äste kurz.
- Wird das erste Oberthema gelöscht, wandert das Thema samt seinen Unterthemen unter das zweite, statt mit gelöscht zu werden.
- Ziehst du das Thema auf sein zweites Oberthema, tauschen die beiden die Rollen: Das Thema hängt dann dort, und das bisherige Oberthema bekommt den Zusatz-Ast. Dasselbe macht der Knopf „Zum Hauptast machen“ am ausgewählten Zusatz-Ast.
- Entfernen: den Zusatz-Ast anklicken und `Entf` drücken.
- Das Notizfeld zeigt neben dem Pfad „auch unter …“. Ein Klick darauf springt zum zweiten Oberthema.
- Der PNG-Export zeichnet Zusatz-Äste mit.

## 1.3.0 – 2026-11-24

Datenformat bleibt 1. Neu sind der Elementtyp `image` und Bilder in Notizen (eine Zeile `![Bild](bild:…)`). Die Bilddateien liegen im Datenordner unter `images/`. Ältere Versionen behalten Bilder unverändert, zeigen sie aber nicht an.

- Bilder auf der Fläche: mit `⌘ V` einfügen, aus dem Finder oder der Fotomediathek hineinziehen oder über den Bild-Knopf (`B`) auswählen. Ziehen verschiebt ein Bild, die Ecke ändert die Größe, das Seitenverhältnis bleibt dabei erhalten. Ein Doppelklick zeigt das Bild groß.
- Bilder in den Notizen: Sie landen an der Schreibmarke, auch beim Hineinziehen oder über den Bild-Knopf im Notizfeld. Ein Klick zeigt das Bild groß. Entfernen geht mit `×` oder mit `Entf`, und `⌘ Z` holt das Bild zurück.
- Große Fotos werden vor dem Hochladen verkleinert (höchstens 2560 Pixel Kantenlänge). Bilder mit durchsichtigen Stellen behalten ihre Transparenz.
- Neuer Knopf „Nach hinten“ für Haftnotizen, Formen, Texte und Bilder.
- PNG-Export, JSON-Export und die komplette Sicherung enthalten die Bilder. Der Import überträgt sie wieder auf den Server.
- Aufräumen: Ein Bild, das weder ein Board noch eine Sicherung noch der Papierkorb braucht, löscht der Server nach 7 Tagen.

## 1.2.0 – 2026-11-24

Datenformat bleibt 1. Neu ist nur das optionale Feld `note` an Mindmap-Knoten, alte Boards funktionieren unverändert.

- Notizen zu jedem Thema: Ein Doppelklick auf ein Thema öffnet rechts ein Notizfeld, etwa für einen Verfahrensablauf. Auf dem Handy erscheint es unten.
- Das Notizfeld folgt der Auswahl. Ein Klick auf ein anderes Thema zeigt dessen Notizen, oben steht der Pfad dorthin.
- Themen mit Notizen tragen ein kleines Symbol. Ein Klick darauf öffnet die Notizen.
- Listen mit „1.“ oder „-“ setzt `Enter` von selbst fort.
- `⌘ Enter` (Windows: `Strg Enter`) springt zwischen Mindmap und Notizen hin und her.
- Geändert: Den Text eines Themas bearbeitest du jetzt mit `F2`, durch Lostippen oder oben im Notizfeld, weil der Doppelklick die Notizen öffnet. Bei Haftnotizen, Formen und Text bleibt der Doppelklick wie bisher.

## 1.1.0 – 2026-11-23

Datenformat bleibt 1. Neu ist nur das optionale Feld `dx`/`dy` an Mindmap-Knoten, alte Boards funktionieren unverändert.

- Mindmap-Äste lassen sich frei verschieben: Ins Leere ziehen setzt den Ast samt Unterthemen an die neue Stelle, die Verbindung bleibt
- Mit gedrückter Shift-Taste ins Leere ziehen löst den Ast wie bisher als eigene Mindmap
- Neuer Knopf „Anordnung zurücksetzen“ holt verschobene Äste an ihren automatischen Platz zurück, auf dem Hauptthema für die ganze Mindmap
- Mehrere ausgewählte Äste lassen sich gemeinsam verschieben, auch mit den Pfeiltasten

## 1.0.0 – 2026-11-23

Erste selbst gehostete Version. Datenformat 1.

- Eigener Server (Node.js, ohne Abhängigkeiten) speichert jedes Board als JSON-Datei in `data/`
- Live-Abgleich zwischen mehreren offenen Geräten
- Tägliche Sicherungen, Sicherung vor Datenmigrationen, Papierkorb für gelöschte Boards
- Komplette Sicherung herunterladen und wieder einspielen
- Optionaler Passwortschutz
- Docker-Image für x86 und ARM (Raspberry Pi)
- Portainer-Stack (`deploy/portainer.yml`), den der Release-Workflow bei jeder neuen Version automatisch aktualisiert
