# Alles gesagt? - A oder B

Eine kleine Web-App-Adaption des kommunikativen A-oder-B-Kartenspiels mit Socket.IO-Räumen, Hot-Seat-Runden, Punkten, Casual-Modus und Schlusswort-Abbruch.

## Start

```bash
npm install
npm run dev
```

Standard: `http://127.0.0.1:3000`

Wenn Port 3000 belegt ist:

```bash
PORT=3001 npm run dev
```

## Tests

```bash
npm run smoke
npm run smoke:socket
```

`smoke:socket` erwartet einen laufenden Server unter `APP_URL` oder standardmäßig `http://127.0.0.1:3001`.

## Spielablauf

- Host erstellt einen Raum mit Code und Punktelimit.
- In der Lobby kann der Host Question Packs, Kategorien und Schwierigkeitsgrade auswählen; die App zeigt live, wie viele Fragen dafür verfügbar sind.
- Der Host kann einen Auswahl-Timer einstellen: 15 Sekunden, 30 Sekunden, 45 Sekunden, 1 Minute oder kein Timer.
- Spieler treten per Code oder Link bei und vergeben ein Schlusswort.
- Ein zusätzlicher Zuschauer-Link öffnet einen Shared Screen für Laptop, Fernseher oder Beamer. Dieser Screen zeigt Timer, Optionen, Auflösung und Punktestand, spielt aber nicht mit.
- Im Modus `Einschätzen` wählt der Hot Seat geheim A oder B, alle anderen tippen die Entscheidung.
- Läuft der Auswahl-Timer ab, werden offene Stimmen automatisch geschlossen, damit die Runde weitergeht.
- Nach dem Reveal bekommen richtige Tipps einen Punkt.
- Im Casual-Modus wählen alle für sich selbst; die App zeigt die Gruppenverteilung.
- Wer sein Schlusswort über den Notfall-Button eingibt, beendet das Spiel sofort mit dem `Alles gesagt!`-Screen.

## Fragen

Die Fragen liegen in `question-packs/Question Pack 1.json`, `question-packs/Question Pack 2.json` und `question-packs/Question Pack 3.json`. Jedes Pack enthält `name`, `schemaVersion`, `source` und ein `questions`-Array mit `id`, `optionA`, `optionB`, `category` und `difficulty`.

Weitere Packs können später als eigene JSON-Dateien im selben Format ergänzt und in `server.js` unter `QUESTION_PACKS` geladen werden.
