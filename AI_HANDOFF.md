# NexLevel – AI Handoff / Projektbriefing

> Diese Datei ist die zentrale Übergabe für ChatGPT, Claude, Gemini, Cursor oder andere KI-Assistenten. Vor jeder Änderung zuerst diese Datei und danach die betroffenen Quelldateien lesen.

## 1. Projektüberblick
- Projektname: **NexLevel**
- Aktuelle Basis: **v5.6 – Monochrome Liquid Edition**
- Typ: browserbasierter Gaming-Hub mit Node.js-Backend und Frontend in `public/`.
- Sprache der Benutzeroberfläche und der Nutzeranleitungen: Deutsch (Produkttexte können Englisch bleiben, wenn sie bereits so heißen).
- Start: `npm start` oder `node server.js`; lokal normalerweise `http://localhost:3000`.
- Node.js: mindestens Version 18.
- Es gibt keine externen npm-Abhängigkeiten laut aktuellem `package.json`.

## 2. Design-Leitlinie
- Grundstil: hochwertiges Schwarz-Weiß-/Graphit-Design.
- Hintergrund dunkel, Texte weiß/hellgrau, sekundäre Texte grau.
- Liquid Glass nur gezielt einsetzen: wichtige CTA-Buttons, ausgewählte Aktionsflächen und Highlights.
- Liquid Glass bedeutet transparente helle Verläufe, Blur/Backdrop-Filter, feine helle Kontur, subtile Innenreflexion und zurückhaltenden Schatten.
- Nicht jedes Element in Glas verwandeln. Lesbarkeit, Kontrast, klare Hierarchie und gute mobile Darstellung haben Vorrang.
- Animationen flüssig und dezent; `prefers-reduced-motion` respektieren.
- Keine ungefragte Rückkehr zu lila/blauen Akzentfarben.

## 3. Wichtige Dateien
- `server.js`: Node.js-Server, HTTP-Routen, Login/Sessions, Datenhaltung und Discord-OAuth.
- `public/index.html`: HTML-Grundgerüst.
- `public/styles.css`: Layout und visuelles Design.
- `public/online.js`: Online-Funktionen, API-Aufrufe, Settings-Erweiterungen, Account-Switcher und Discord-Verbindungs-UI.
- `public/games.js`: Spielekatalog.
- `public/assets/`: Spiel-Icons, Frames und weitere visuelle Assets.
- `.env.example`: Vorlage für Server-Umgebungsvariablen.
- `tests/api.test.js`: API-Tests.
- `tests/e2e.py`: Browser-End-to-End-Tests (Playwright erforderlich).

## 4. Bereits vorgesehene Funktionen (vor Änderungen prüfen)
- Serverbasierte Konten und Login.
- Sessions mit langlebigem Login-Cookie.
- Account-Switcher für mehrere Konten auf demselben Browser/Gerät; beim Wechsel Passwort erneut eingeben. Passwörter dürfen nicht in `localStorage` gespeichert werden.
- Teilbare öffentliche Profile.
- Spielekatalog und zugehörige lokale Assets.
- Settings mit Discord-Verbindungskarte.
- Discord OAuth2 mit Identitätsverknüpfung.
- Serverseitige Owner-Erkennung anhand der Discord User ID in `OWNER_DISCORD_ID`.
- Ein-Buchstaben-Usernames sind zulässig, sofern frei und nicht reserviert.

**Wichtig:** Das Vorhandensein einer UI-Karte beweist nicht, dass die Integration live konfiguriert ist. Discord OAuth benötigt gültige Zugangsdaten und eine öffentlich erreichbare HTTPS-Domain.

## 5. Discord OAuth2 und Owner Panel
Benötigte Umgebungsvariablen:
- `PUBLIC_URL`: öffentliche Basis-URL ohne abschließenden Slash, z. B. `https://nexlevel.example`.
- `DISCORD_CLIENT_ID`: Application Client ID aus dem Discord Developer Portal.
- `DISCORD_CLIENT_SECRET`: Client Secret aus dem Discord Developer Portal (GEHEIM; niemals committen oder in KI-Chats einfügen).
- `DISCORD_REDIRECT_URI`: exakt `PUBLIC_URL + /api/discord/oauth/callback`.
- `OWNER_DISCORD_ID`: persönliche Discord User ID des Projektinhabers.

Discord Developer Portal → Application → OAuth2 → Redirects muss exakt dieselbe Callback-URL enthalten.
OAuth-Scopes sollen minimal bleiben (für die Identitätsverknüpfung `identify`; keine unnötigen Berechtigungen anfordern).

Der Owner-Zugriff muss ausschließlich serverseitig geprüft werden. Niemals einen Client-Flag, localStorage-Wert, Profiltext oder URL-Parameter als Owner-Nachweis akzeptieren. Niemals einen öffentlichen Owner-Bypass oder ein Standardpasswort einbauen.

### Einrichtung
1. Betreiber erstellt/öffnet die Discord Application.
2. Trägt die exakte Redirect-URL im Developer Portal ein.
3. Setzt die fünf Werte im geheimen Environment-Variable-Bereich des Hosters (nicht in Frontend-Dateien).
4. Hinterlegt `OWNER_DISCORD_ID` mit der eigenen Discord User ID.
5. Startet den Server neu.
6. Meldet sich in NexLevel an und verbindet Discord in Settings.
7. Prüft, dass nur das verifizierte Owner-Konto das Owner Panel erhält.

## 6. Persistenz und Datensicherheit
- `DATA_DIR` muss auf einer persistenten Festplatte liegen (z. B. `/data`).
- `db.json`, `secret.key` und `media/` müssen bei Deployments erhalten bleiben und regelmäßig gesichert werden.
- Vor jeder Datenbank- oder Migrationsänderung Backup erstellen.
- Niemals den bestehenden `DATA_DIR` löschen oder durch einen leeren Ordner ersetzen, um ein Update einzuspielen.
- `.env`, `secret.key`, Datenbankdateien, Session-Cookies, Passwörter und Discord-Secrets niemals in Git/ZIP-öffentliche Releases einchecken.
- `SESSION_SECRET` muss stabil bleiben, wenn bestehende Sessions erhalten bleiben sollen.

## 7. Arbeitsregeln für zukünftige KI-Assistenten
1. Zuerst ZIP/Projektstruktur und diese Übergabe lesen; keine Funktionen aufgrund eines früheren Chat-Zusammenfassungs-Textes als vorhanden annehmen.
2. Vorhandene Implementierung und tatsächliche Tests untersuchen. Nicht behaupten, etwas sei getestet, wenn der Test nicht ausgeführt wurde.
3. Vor dem Bearbeiten eine Sicherung/Arbeitskopie anlegen.
4. Nur gezielt ändern und bestehende Spiele, Profile, Konten, Assets, APIs und Datenformate erhalten.
5. Keine bestehenden Funktionen entfernen oder umbenennen, ohne ausdrücklich danach gefragt zu werden.
6. Backend-Validierung und Berechtigungsprüfung serverseitig durchführen; Frontend-Checks sind keine Sicherheit.
7. Secrets niemals erfragen, ausgeben, in Dateien committen oder in eine ZIP packen. Stattdessen sichere Platzhalter und klare Anweisungen verwenden.
8. Nach Änderungen Syntaxprüfung und passende Tests tatsächlich ausführen; Ergebnisse und nicht ausgeführte Tests ehrlich dokumentieren.
9. Ein vollständiges, startbares Projektpaket liefern und die geänderten Dateien sowie nötige Umgebungsvariablen nennen.
10. Bei fehlenden Angaben eine konkrete Rückfrage stellen, statt Domain, IDs, Hostinganbieter oder Credentials zu erfinden.

## 8. Copy-Paste-Prompt für eine andere KI

Du übernimmst die Weiterentwicklung des bestehenden Projekts NexLevel. Lies zuerst vollständig `AI_HANDOFF.md`, danach `README.md`, `package.json` und die Dateien, die du ändern musst. Arbeite direkt auf dem bereitgestellten Projekt, nicht auf einer neu erfundenen Ersatz-App.

Halte dich an die Design-Leitlinie: hochwertiges Schwarz-Weiß-/Graphit-Design, Liquid Glass nur für ausgewählte wichtige Buttons und Aktionen, klare Lesbarkeit, responsive Layouts und dezente flüssige Animationen. Erhalte bestehende Konten, Daten, Spiele, Assets und Funktionen. Vor Änderungen Backup anlegen. Prüfe den tatsächlichen Code und führe passende Tests wirklich aus. Behaupte keine Testergebnisse, die du nicht selbst ausgeführt hast. Halte Secrets aus Quellcode, Git und ZIP-Dateien heraus. Owner-Berechtigungen müssen serverseitig geprüft werden. Wenn Zugangsdaten oder Hostinginformationen fehlen, frage danach oder liefere sichere Platzhalter – erfinde niemals Werte. Liefere am Ende ein vollständiges startbares ZIP, eine kurze Änderungsübersicht und klare Update-/Deployment-Schritte.

## 9. Offene Betreiberangaben
Diese Werte müssen vom Projektinhaber selbst im Hosting-Dashboard eingetragen werden:
- öffentliche NexLevel-Domain (`PUBLIC_URL`)
- Discord Application Client ID
- Discord Application Client Secret (geheim)
- persönliche Discord User ID (`OWNER_DISCORD_ID`)
- persistenter Speicherpfad (`DATA_DIR`)

Ohne diese echten Angaben kann keine KI eine echte Discord-Verbindung oder den Owner-Zugriff live aktivieren.
