# NexLevel v54 – Gaming Hub (online-fähig)

Konten, Freunde, Direktnachrichten, Lobby-/Gruppen-/Spiele-Chats (live), Clans, Rangliste und teilbare Profile
laufen jetzt über einen echten Server. **Keine externen Abhängigkeiten** – nur Node.js ≥ 18.

## Lokal starten
```
node server.js        # oder: npm start
```
Dann http://localhost:3000 öffnen (nicht die index.html per Doppelklick – ohne Server gibt es keine Konten/Chats).
Tests: `node tests/api.test.js` (API) und `python3 tests/e2e.py` (echter Browser, 2 Nutzer, braucht Playwright).

## Online stellen
Du brauchst einen Hoster, der **Node.js dauerhaft laufen lässt** und eine **persistente Festplatte** bietet
(Render, Railway, Fly.io, ein VPS …). Reines Webspace-/GitHub-Pages-Hosting reicht NICHT.
1. Projektordner hochladen (Git oder Docker – `Dockerfile` liegt bei).
2. Startbefehl: `node server.js`
3. Umgebungsvariablen: `TRUST_PROXY=1`, `DATA_DIR=/data` (Pfad der persistenten Disk), optional `PUBLIC_URL=https://deine-domain.de`
4. HTTPS-Domain aktivieren (machen die genannten Hoster automatisch). Cookies werden dann automatisch „Secure“. Für dauerhaftes Login müssen DATA_DIR (inkl. secret.key und db.json) auf einer persistenten Disk liegen; andernfalls werden Konten und Login-Signaturen nach einem Neustart des Hosters unbrauchbar.
5. Datensicherung: Ordner `DATA_DIR` regelmäßig kopieren (`db.json` + `media/`).

Bei Nginx als Proxy für Live-Chats: `proxy_buffering off;` für `/api/events` setzen.

## Discord (optional)
Developer-Portal → OAuth2 → Redirect: `https://deine-domain.de/api/discord/oauth/callback`.
Dann `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `OWNER_DISCORD_ID`, `PUBLIC_URL` setzen.
Die Owner-Erkennung passiert jetzt serverseitig (nicht mehr fälschbar).

## Spiele & Logos
Katalog: `public/games.js` (Stand 3.12.2026). Jedes Spiel zeigt `public/assets/games/<slug>.svg`.
Die mitgelieferten Logos sind eigene NexLevel-Motive. Wenn du offizielle Logos nutzen willst, ersetze die Datei
(oder ändere `img` auf eine .png/.webp) – beachte dabei die Nutzungsrechte der Hersteller.

## Wichtig vor dem Livegang
* **Schriftarten:** `index.html` lädt Google Fonts. In Deutschland ist das ohne Einwilligung datenschutzrechtlich riskant –
  lade die Schriften herunter, lege sie in `public/fonts/` ab und binde sie lokal ein.
* **Impressum & Datenschutzerklärung** sind Pflicht (Konten + E-Mail werden gespeichert). Konto löschen & Passwort ändern gibt es in den Einstellungen.
* **Tokens/XP/Premium/Shop/Quests sind weiterhin Spielerei im Browser** (werden synchronisiert, aber nicht serverseitig geprüft).
  Rangliste und Clan-Punkte lassen sich dadurch manipulieren. Verkaufe kein echtes Geld-Premium, bevor das serverseitig ist.
* **Passwort vergessen:** gibt es noch nicht (braucht einen E-Mail-Dienst, z. B. SMTP).
* Speicher: eine JSON-Datei – gut für einige Hundert bis wenige Tausend Konten. Danach auf SQLite/Postgres umziehen.
* Bei mehreren Server-Instanzen funktionieren Live-Chats nicht (Zustand liegt im Arbeitsspeicher) – eine Instanz betreiben.


## Login & Benutzernamen (v54)
Die Anmeldung bleibt bis zu 365 Tage aktiv, sofern der Browser Cookies nicht löscht und die Server-Daten erhalten bleiben.
Wichtig: `DATA_DIR` muss auf einer persistenten Festplatte liegen. Dort werden `db.json`, `secret.key` und hochgeladene Medien gespeichert.
Wenn du den Hoster wechselst oder die Disk löschst, müssen diese Daten mitgenommen werden, sonst können bestehende Konten nicht wiederhergestellt werden.
Benutzernamen akzeptieren jetzt 1–16 Zeichen (`a-z`, `0-9`, `_`); ein einzelner Buchstabe ist möglich, sofern er noch frei und nicht reserviert ist.

## NexLevel 5.5 – Account Switcher & Signature UI

- Settings now includes an Account Switcher for up to eight linked accounts on the current browser/device.
- Add another account with its email and password; switching accounts asks for the password again. Passwords are never stored in localStorage.
- The active account is marked in the settings list. Accounts can be removed from the local switch list without deleting the actual NexLevel account.
- Settings received a new glass/neon identity panel, account cards, responsive controls, and refined hover treatments.
- One-character usernames remain supported by the server validation.

Account links are device-local. To use the same accounts on another device, sign in there once and link them in Settings.


## NexLevel 5.6 – Monochrome Liquid Edition
- Black/white/graphite visual system with selective liquid-glass action buttons.
- Settings now includes a Discord OAuth2 connection card with live configured/connected status and unlink action.
- Discord callback is verified after returning from OAuth; the server remains the source of truth for owner access.

### Discord verbinden und Owner Panel aktivieren
1. In Discord Developer Portal → Applications eine App erstellen/öffnen.
2. OAuth2 → Redirects: exakt `https://DEINE-DOMAIN/api/discord/oauth/callback` eintragen.
3. Server-Variablen setzen: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `PUBLIC_URL` und optional `DISCORD_REDIRECT_URI` (muss exakt derselbe Callback sein).
4. Für den Owner zusätzlich `OWNER_DISCORD_ID` auf deine persönliche Discord User ID setzen. Discord Developer Mode aktivieren, auf dein Profil rechtsklicken und „Copy User ID“ wählen.
5. Server neu starten, bei NexLevel anmelden und in Settings „Discord verbinden“ drücken.
6. Nach erfolgreicher OAuth-Verbindung erkennt der Server die Owner-ID und zeigt das Owner Panel an. Die Owner-Berechtigung wird nicht aus Browserdaten oder einem selbst gesetzten Profilfeld übernommen.

Ohne konfigurierte OAuth2-Zugangsdaten zeigt die Discord-Karte an, dass der Betreiber die Integration erst einrichten muss.
