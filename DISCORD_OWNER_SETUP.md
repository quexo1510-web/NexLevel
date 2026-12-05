# Discord verbinden & Owner Panel aktivieren

## Vorab
Du brauchst eine veröffentlichte NexLevel-Instanz mit HTTPS und Zugriff auf die Environment Variables deines Hosters. Die Discord-Verbindung kann nicht vollständig lokal in einer ZIP-Datei aktiviert werden.

## A. Discord Application
1. Öffne https://discord.com/developers/applications
2. Erstelle eine Application oder öffne deine NexLevel-Application.
3. Öffne **OAuth2**.
4. Füge bei **Redirects** exakt diese URL ein (Domain ersetzen):

   `https://DEINE-DOMAIN/api/discord/oauth/callback`

5. Speichere.
6. Kopiere die **Client ID**.
7. Erzeuge/kopiere das **Client Secret**. Behandle es wie ein Passwort.
8. Für NexLevel reicht für die hier implementierte Identitätsverknüpfung der Scope `identify`.

## B. Eigene Discord User ID
1. Discord öffnen → User Settings → Advanced → Developer Mode einschalten.
2. Rechtsklick auf dein eigenes Profil → **Copy User ID**.
3. Diese ID ist eine der IDs in `OWNER_DISCORD_IDS`. Für zwei Owner wiederholst du den Schritt mit dem zweiten Discord-Konto.

## C. Variablen beim Hoster setzen
Im geheimen Environment-/Variables-Bereich des Hosters folgende Werte setzen:

```dotenv
PUBLIC_URL=https://DEINE-DOMAIN
DISCORD_CLIENT_ID=DEINE_CLIENT_ID
DISCORD_CLIENT_SECRET=DEIN_CLIENT_SECRET
DISCORD_REDIRECT_URI=https://DEINE-DOMAIN/api/discord/oauth/callback
OWNER_DISCORD_IDS=ERSTE_DISCORD_USER_ID,ZWEITE_DISCORD_USER_ID
# Optionaler Legacy-Fallback für ältere Deployments:
OWNER_DISCORD_ID=
TRUST_PROXY=1
DATA_DIR=/data
```

`DATA_DIR=/data` nur verwenden, wenn dein Hoster dort tatsächlich eine persistente Disk eingehängt hat. Andernfalls den echten persistenten Pfad des Hosters eintragen. `TRUST_PROXY=1` nur setzen, wenn NexLevel hinter einem vertrauenswürdigen Reverse Proxy/Hoster-Proxy läuft.

## D. Neustart & Verbindung
1. Variablen speichern und den NexLevel-Service neu starten/redeployen.
2. Bei NexLevel einloggen.
3. Settings → **Connect Your Discord** → Discord verbinden.
4. Discord-Autorisierung bestätigen.
5. Zurück zu NexLevel. Der Server vergleicht die verbundene Discord-ID mit allen IDs aus `OWNER_DISCORD_IDS`. Beide eingetragenen Konten erhalten serverseitig Owner-Rechte. `OWNER_DISCORD_ID` wird weiterhin als Legacy-Fallback unterstützt.

## Sicherheit
- Client Secret niemals in `public/`, HTML, JavaScript, GitHub, Screenshots oder KI-Chats einfügen.
- Wenn ein Secret versehentlich veröffentlicht wurde: im Developer Portal regenerieren und beim Hoster ersetzen.
- Owner-Zugriff niemals über Browser-Konsole, localStorage oder ein Profilfeld aktivieren.
- `db.json`, `secret.key` und `media/` auf persistentem Speicher halten und sichern.


## Authorized owners

The server recognizes these two Discord user IDs as NexLevel owners:
- `1578836974255603873`
- `1060918980614815836`

Both accounts must connect the matching Discord account to their own NexLevel account. The server verifies the Discord ID from the OAuth connection and returns `isOwner: true`; a locally edited profile role is not sufficient. `OWNER_DISCORD_IDS` may be used to add further owners without changing code.
