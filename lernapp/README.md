# Klausurampel

Mobile Lern-App: eigene Unterlagen hochladen, daraus automatisch Fragen üben und an einer Ampel ablesen, wie gut man auf die Klausur vorbereitet ist.

## Starten

Voraussetzung: Node.js ab 22.13.

```bash
cd lernapp
npm install
cp .env.example .env     # ANTHROPIC_API_KEY eintragen (https://platform.claude.com)
npm run build
npm start                # http://localhost:3000
```

Entwicklung: `npm run dev` (Vite auf Port 5173, im WLAN auch vom Handy erreichbar). Prüfen: `npm test`, `npm run lint`.

### KI ausprobieren

`npm run ki-test` schickt ein kurzes Beispielskript und eine Beispielklausur an die echte KI und zeigt alle Fragen mit Lösungen. Eigene Dateien: `npm run ki-test -- mein-skript.pdf meine-altklausur.pdf`. Der Test kostet Geld auf dem Konto des API-Schlüssels. Die automatischen Tests (`npm test`) benutzen dagegen einen nachgebauten KI-Server und sagen nichts über die Qualität der Fragen aus.

## Online stellen

Die App ist ein Node-Server mit SQLite-Datei und braucht eine **dauerhafte Festplatte**. Geeignet sind Render, Railway, Fly.io oder ein eigener Server, jeweils mit dem `Dockerfile` und einem Volume auf `/data`. Vercel und Netlify eignen sich nicht, dort gehen Dateien verloren.

`REGISTRATION_CODE` setzen, sonst kann jede Person ein Konto anlegen und den KI-Schlüssel mitbenutzen. HTTPS ist Pflicht, damit das Sitzungs-Cookie geschützt ist.

## Was funktioniert

| Bereich | Stand |
|---|---|
| Konto, Login, getrennte Daten je Person, Konto löschen | fertig |
| Upload PDF, PPTX, DOCX, TXT, MD, Bilder (bis 20 MB) | fertig, Bilder und Scans nur mit KI |
| Theorie → Themen, Fragen (6 Formate), Formeln | mit KI; ohne KI nur Definitionsfragen (Level 1–2) |
| Altklausur → Schrittaufgaben, Klausurstil | nur mit KI |
| Lernmodus, 5 Level, adaptiv, Fehler üben, Quelle anzeigen | fertig |
| Ampel, Wiederholungsplan, XP, Serie, Tagesziel, Erfolge | fertig |
| Prüfungsmodus mit Zeit, Punkten, Note, Auswertung | fertig; Freitexte darin nur mit KI |
| Taschenrechner (auch wissenschaftlich, Speicher) | fertig |

Noch nicht eingebaut: Passwort zurücksetzen und E-Mail-Bestätigung, Push-Nachrichten (Ersatz: täglicher Kalendertermin im Profil), Lernen ohne Internet, alte Formate `.ppt`/`.doc`, neue Varianten bestehender Altklausur-Aufgaben.

## Wie die Ampel rechnet

`server/learning.js`, Funktion `readiness`. Der Prozentwert setzt sich zusammen aus:

| Anteil | Bestandteil |
|---|---|
| 45 % | Beherrschte Themen: Richtigkeit × aktuelle Erinnerung × Festigung, gewichtet nach Schwierigkeit und Klausurrelevanz |
| 25 % | Klausurniveau: Altklausur-Aufgaben, Level 4–5, letzte drei Probeklausuren |
| 15 % | Themenabdeckung |
| 10 % | Langzeitgedächtnis |
| 5 % | Antwortsicherheit |

Wiederholte Fehler ziehen bis zu 8 Punkte ab. Gelb ab 45 %, Grün ab 75 %. Grün gibt es nur, wenn mindestens 70 % des Stoffs bearbeitet sind, kein wichtiges Thema unter 40 % liegt und das Wissen über mehrere Tage gefestigt ist. Einmal pauken reicht also höchstens für Gelb. Die Gewichte sind begründete Startwerte, nicht an echten Klausurergebnissen geeicht.

## Schutz vor erfundenen Inhalten

- Jede Theoriefrage braucht ein wörtliches Zitat. Der Server sucht es im Dokument, korrigiert die Seitenzahl und kennzeichnet nicht auffindbare Zitate als „unbestätigt“.
- Rechenergebnisse rechnet der Server mit einer mitgelieferten Formel nach; Abweichungen werden verworfen. Das prüft die Rechnung, nicht den Ansatz.
- Unklare Aufgaben tragen einen Hinweis. Fehlt eine Musterlösung, steht dabei, dass die KI die Lösung berechnet hat.

Fehler bleiben möglich. Fragen lassen sich im Lernmodus ausblenden.

## Aufbau

```
server/  app.js Routen · processing.js Verarbeitung · ai.js KI-Aufrufe · heuristics.js Basis-Modus
         extract.js Dateien lesen, Zitate prüfen · learning.js Lernlogik · grading.js Bewertung
         exams.js Prüfungen · study.js Datenbank ↔ Lernlogik · db.js Schema
shared/  calc.js Rechner (Frontend und Nachrechnen)
client/  React-Oberfläche
test/    Lernlogik, API-Ablauf, nachgebauter KI-Server
```

## Datenschutz und Kosten

Mit KI werden hochgeladene Dateien und Freitextantworten an die Claude-API von Anthropic übertragen und dort 30 Tage aufbewahrt. Die Kosten trägt der Inhaber des API-Schlüssels. Nur Unterlagen hochladen, die du verwenden darfst.
