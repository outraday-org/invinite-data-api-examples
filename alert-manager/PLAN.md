# Plan: Alert Manager

Status: Planung. Noch keine Implementierung, Installation oder Veröffentlichung.

## Ziel

Drittes Beispielprojekt unter `invinite-data-api-examples/alert-manager/`:
eine eigenständig startbare App, mit der Nutzer ihre Invinite-Data-API-Alerts
anlegen, ansehen, ändern, pausieren, fortsetzen und löschen können.
Dazu gehören Event-Historie, Webhook-Verwaltung und Zustellstatus.

Vorlage ist der vorhandene Alerts-Bereich in `../../invinite-data-api-dashboard/`.
Benötigte Komponenten und Verhalten extrahieren, kein neues Alert-System bauen.
Die Data API speichert und evaluiert Alerts; die Beispiel-App ist deren Oberfläche.
Keine lokale Alert-Engine, eigene Scheduler oder zusätzliche Datenbank.

## Terminal: Filing Radar mit Live-Feed

Der erste CLI-Ablauf öffnet den dokumentierten
[WebSocket](https://data.invinite.com/docs/realtime) unter `/v1/stream` mit einem
intern freigegebenen passenden Konto. Er zeigt `new_filing`-Frames, filtert lokal
nach Firmen-CIK und Form und druckt Uhrzeit, Firma, Form und SEC-Link. Deduplizierung
über Accession, begrenztes REST-Nachholen bei einer Unterbrechung und sichtbare
Status für verbunden, reconnecting und Replay gehören zur ersten Demo. Beim
Beenden die Verbindung schließen. Schlüssel lokal einlesen und weder die
Verbindungs-URL noch rohe Auth-Fehler ausgeben.

Danach auf derselben Verbindung ergänzen:

- **News:** den `news`-Kanal mit Watchlist-Filter abonnieren. Titel, Quelle und Zeit
  anzeigen. Nach Reconnect erneut abonnieren. Eine mögliche Lücke sichtbar machen.
- **Alarme:** den kontogebundenen `alerts`-Kanal abonnieren. Einen sichtbaren
  Test- oder echten Event anhand der Event-ID zeigen, sofern der konkrete Event
  im Kanal erscheint. Reconnect mit `after`, Deduplizierung per Event-ID und
  REST-Pull-Feed bei `replay_truncated` nach dem dokumentierten Vertrag.
  Socket-Empfang und Webhook-Zustellung haben getrennte Zustände.
- **Später:** Makro-Releases und Live-Earnings erst dazunehmen, wenn ein konkreter
  Anwendungsfall ihre eigenen Resume-Regeln rechtfertigt.

Der Web-Alert-Manager bleibt die Oberfläche für Regeln, Event-Historie und
Webhook-Zustellung. Für die Abnahme zuerst einen markierten Replay prüfen, dann
einen freigegebenen internen Live-Lauf getrennt aufnehmen. Einen echten Event vor
dem Clip gegen die SEC-Quelle oder den passenden Account-Event prüfen.

## Stack und gemeinsame Architektur

Wie die anderen Beispiele: TypeScript, React 19, Vite 7, TanStack Start mit
file-based TanStack Router, TanStack Query, Tailwind CSS v4, Shadcn/Base UI,
Zustand und typisiertes `openapi-fetch`. Versionen an der Dashboard-Vorlage ausrichten.

Eigener Projektordner mit `package.json`, README, `.env.example`, Konfiguration und
freiem Dev-Port. Start aus dem gemeinsamen pnpm-Workspace; kein Dashboard-Checkout nötig.

Gemeinsame API-Verträge, Client-/Server-Grenzen, Fehlerbehandlung, Key-Eingabe,
Firmensuche und UI-Primitives aus `shared/` nutzen bzw. dort einmal extrahieren.
Vorher vorhandenen Shared-Code prüfen. Alert-Editor, Actions, Formmodelle und
fachliche Alert-Helfer bleiben im Projekt, solange kein anderes Beispiel sie braucht.
Keine Server-Secrets über Client-Exports aus Shared-Paketen erreichbar machen.
Keine Implementierung der ersten beiden Projekte voraussetzen; es liegen bisher Pläne vor.

## Oberfläche

Kompakter App-Header mit „Alert Manager“, Key-Einstellungen und Navigation:

- Alerts: Liste, Filter und neue Alerts.
- Events: Ereignisprotokoll mit Details und Filter auf einen Alert.
- Webhooks: Endpunkte verwalten und Zustellungen prüfen.

Keine allgemeine Dashboard-Sidebar, Account-/Usage-/Billing-Seite oder Login.
Englische Oberfläche und README wie bei den anderen öffentlichen Beispielen.

### Alerts-Liste

Alerts des aktuellen Keys mit Typ, Ziel, Status, relevanter Bedingung, letztem
Auslösen und Aktionen anzeigen. Vorhandene API-Filter und Cursor-Pagination nutzen;
kein globaler Such- oder Trefferzahlanspruch über nur eine geladene Seite.

Klick öffnet die Detailansicht. Pause/Fortsetzen als direkte Einzelaktionen,
Duplizieren übernimmt die Konfiguration in einen neuen, noch ungespeicherten Entwurf.
Löschen verlangt Bestätigung. Mehrfachauswahl mit Pause/Fortsetzen/Löschen und
sichtbaren Resultaten je Eintrag; API-Batch-Grenze der Vorlage beachten.

### Erstellen und Bearbeiten

Vorhandenen Editor extrahieren: Alert-Typ, geeignetes Ziel, Bedingungen,
Trigger-/Zeitoptionen, optionale Webhooks und unterstützte Metadaten.
Formularfelder und Validierung aus dem gepinnten API-Vertrag bzw. generierten
Alert-Typ-Metadaten beziehen. Keine frei erfundenen Typen oder Bedingungen.

Firmensuche für firmenbezogene Alerts anbieten. Der vorhandene Subject-Picker
bleibt maßgeblich: Manche Typen benötigen andere Ziele oder kein Unternehmen.
Nur passende Picker pro Typ anzeigen; kein pauschales Ticker-Pflichtfeld.
Für symbolbezogene Typen das kanonische Suchergebnis statt ungeprüften Freitext speichern.

Alle Alert-Typen, die die extrahierte Vorlage mit vorhandenem API-Vertrag unterstützt,
übernehmen. Typen mit noch nicht extrahierter Script-Verwaltung nur anbieten,
wenn die benötigte Auswahl bestehender Ressourcen funktioniert; sonst explizit
als nicht unterstützt kennzeichnen und nicht als funktionierenden Create-Flow darstellen.
Verfügbare eingebaute Indicator-Templates aus der API laden.

Bedingungen und Trigger verständlich zusammenfassen. Zeitzonen und aktive Zeitfenster
wie in der Vorlage behandeln. Typwechsel darf keine ungültigen alten Felder mitsenden.
Ungespeicherte Änderungen beim Verlassen schützen; Speichern während eines laufenden
Requests sperren. Duplizieren übernimmt keine ID, Statushistorie oder Idempotency-ID.

### Alert-Detail

Gespeicherte Konfiguration, Status samt Deaktivierungsgrund, Version, Zeitstempel,
Auslöseanzahl, Ziel, Bedingungen, Trigger und Webhook-Zuordnung anzeigen.
Aktionen: Bearbeiten, Duplizieren, Pause, Fortsetzen, Löschen, Test-Event.
Event-Historie direkt bzw. über einen vorgefilterten Link erreichbar machen.

Ein Test-Event ist kein lokaler Dry Run: Es kann echte Requests an zugeordnete
Webhooks auslösen. Vor Versand konkret Zielanzahl und Wirkung bestätigen lassen.
Akzeptierte/queued Antwort nicht als erfolgreiche Zustellung darstellen.

### Events

Globaler Feed und Alert-bezogene Historie mit vorhandenen Filtern und Pagination.
Event-Detail mit Typ, Zeitpunkt, Alert-Bezug, Test-Kennzeichnung und strukturiertem
Payload. Gelöschte Alerts dürfen weiterhin lesbare historische Events haben;
fehlenden Alert-Bezug nicht als verlorenes Event behandeln.

Erste Version mit manuellem Refresh und Query-Invalidierung nach Aktionen.
Keine Voraussetzung für WebSocket-/Live-Stream-Infrastruktur. Live-Events später
optional anhand `src/lib/live/use-live-alerts.ts` ergänzen.

### Webhooks und Zustellungen

Liste, Erstellen, Bearbeiten, Löschen, Test und Secret-Rotation aus der Vorlage
übernehmen. Webhooks beim Erstellen/Bearbeiten eines Alerts auswählen können.
Delivery-Historie mit API-Status, Versuchen, Zeitpunkten und Fehlern zeigen.
Keine Retry-/Replay-Funktion anbieten, wenn der Vertrag dafür keine Operation hat.

Webhook-Signing-Secrets nur unmittelbar nach Erstellen/Rotation anzeigen und
kopierbar machen, wie in `secret-once-dialog.tsx`; nie als wieder abrufbar ausgeben.
Keine Secrets persistieren, loggen oder in Query-Caches/URLs ablegen.
Secret-Rotation, Löschen und Webhook-Tests bestätigen, jeweils mit konkreter Wirkung.
Beeinträchtigungen referenzierender Alerts anhand des API-Vertrags erklären;
keine unbestätigten Kaskaden oder automatische Ersatz-Zuordnungen durchführen.

## Verifizierte Extraktionsquellen

Alle Pfade relativ zu `../../invinite-data-api-dashboard/`:

| Bereich | Quelle |
| --- | --- |
| Routen | `src/routes/alerts/route.tsx`, `src/routes/alerts/index.tsx`, `src/routes/alerts/new.tsx`, `src/routes/alerts/$id.tsx`, `src/routes/alerts/events.tsx` |
| Alert-Liste und Details | `src/components/alerts/alerts-list-view.tsx`, `src/components/alerts/alert-detail-view.tsx`, `src/components/alerts/use-alert-actions.tsx` |
| Editor | `src/components/alerts/alert-editor.tsx`, `src/components/alerts/alert-form-view.tsx`, `src/components/alerts/alert-subject-picker.tsx`, `src/components/alerts/alert-form-pickers.tsx`, `src/components/alerts/template-list.tsx` |
| Formularlogik | `src/lib/alerts/alert-form.ts`, `src/lib/alerts/alert-contract.ts`, `src/lib/alerts/condition-fields.ts`, `src/lib/alerts/subject-selection.ts`, `src/lib/alerts/alert-form-summary.ts` |
| Events | `src/components/alerts/alert-events-view.tsx`, `src/components/alerts/use-event-list.ts` |
| Webhooks | `src/components/alerts/webhooks-list-view.tsx`, `src/components/alerts/webhook-detail-view.tsx`, `src/components/alerts/webhook-editor.tsx`, `src/components/alerts/use-webhook-actions.tsx` |
| Zustellungen und Secrets | `src/components/alerts/deliveries-view.tsx`, `src/components/alerts/secret-once-dialog.tsx` |
| Requests | `src/lib/api/alerts-requests.ts`, `src/lib/api/server-functions-alerts.ts`, `src/lib/api/webhooks-requests.ts`, `src/lib/api/server-functions-webhooks.ts` |
| Subjects | `src/lib/api/alert-subjects-requests.ts`, `src/lib/api/server-functions-alert-subjects.ts`, `src/lib/api/alert-subjects-metadata.gen.ts` |
| Gemeinsamer API-Vertrag | `src/lib/api/queries.ts`, `src/lib/api/mutations.ts`, `src/lib/api/types.ts`, `src/lib/api/schema.d.ts`, `src/lib/api/operations.gen.ts` |

Das Dashboard-Gate in `src/routes/alerts/route.tsx` hängt an `/me` und einer
Plan-Prüfung. Diesen Layout-Pfad nicht unverändert kopieren: Die Beispiel-App
zeigt API-Zugriffsfehler direkt, ohne Account-Abfragen vorauszusetzen.
Transitive Links auf Dashboard-Routen, Users, Scripts und Account-Seiten prüfen.

## API und Schreibverhalten

Benötigte, lokal im Vertrag geprüfte Operationen:

- `GET/POST /v1/alerts` und `GET/PATCH/DELETE /v1/alerts/{id}`.
- `POST /v1/alerts/{id}:pause`, `:resume`, `:test`.
- `POST /v1/alerts:batch` mit maximal 500 Einträgen je Request laut Vorlage.
- `GET /v1/alerts/{id}/events`, `/v1/alert-events`, `/v1/alert-events/{id}`.
- `GET /v1/alert-templates` und passende Subject-/Katalog-Abfragen.
- `GET/POST /v1/webhooks`, `GET/PATCH/DELETE /v1/webhooks/{id}`.
- `POST /v1/webhooks/{id}:rotate-secret`, `:test`.
- `GET /v1/webhooks/{id}/deliveries`.

Create-Idempotency aus der Vorlage erhalten: Ein Schlüssel pro logischem Versuch,
bei Retry desselben Versuchs wiederverwenden, für einen neuen Entwurf neu erzeugen.
Vorhandene Update-/Versionsbedingungen prüfen und unverändert übernehmen; Konflikte
nicht mit stillen Überschreibungen auflösen. Laufende Mutationen gegen Doppelklicks sperren.
Nicht-idempotente Aktionen nicht blind automatisch wiederholen.

Erst bestätigte Serverresultate anzeigen, danach betroffene Listen/Details/Events
invalidieren. Batch-Erfolge und -Fehler je Eintrag zeigen; Teilerfolg ist kein Gesamterfolg.
Key-Wechsel verwirft Auswahl, Entwürfe mit alten Resource-IDs, Dialoge und alte Cache-
Kontexte. Späte Antworten dürfen keine Aktionen im neuen Key-Kontext auslösen.

## Key-Konfiguration

Wie bei den anderen Beispielen:

```dotenv
INVINITE_DATA_API_URL=https://api.data.invinite.com
INVINITE_DATA_API_KEY=
```

Lokale `.env` ignorieren; nur Platzhalter in `.env.example`. UI-Key hat Vorrang,
Entfernen fällt auf den vorhandenen serverseitigen Env-Key zurück. Env-Key niemals
an den Browser liefern, nur sein Vorhandensein anzeigen. UI-Key lokal wie in der
Vorlage speichern, mit eigener Storage-Namensgebung und sichtbarer Entfernen-Aktion.
Key-behaftete Server Functions per POST, Upstream-Methoden gemäß API-Vertrag.
Keine Secrets in URLs, Logs, Exports oder Fehlermeldungen.

## Fehler, Sicherheit und Zugänglichkeit

401, 403, 404, Konflikte, Rate Limits und temporäre Fehler unterscheiden.
Ein ungültiger Key ist kein leerer Alert-Bestand. Nicht mehr vorhandene Ressourcen
verständlich behandeln. Payloads als strukturierte Daten rendern, niemals als HTML
oder ausführbaren Code. API ist die Autoritätsgrenze; keine Identitäten aus UI-Eingaben
als Zugriffserlaubnis behandeln. Ein Key verwaltet nur seine autorisierten Ressourcen.

Bestätigungen für destruktive und zustellende Aktionen erhalten. Die Implementierung
mit Mock-Requests prüfen; keine echten Alerts verändern oder Webhooks testen, um
die App ohne gesonderten Testauftrag zu verifizieren.
Responsive Listen, Tastaturbedienung, Fokusführung in Dialogen und klare Formularfehler.

## Umsetzungsschritte nach Freigabe

1. Shared-Bestand prüfen und eigenständiges Start-Projekt im Workspace einrichten.
2. Key-UI und ausgewählte API-/Mutation-Operationen extrahieren.
3. Alert-Liste, Filter, Detailansicht und Einzel-/Batch-Aktionen übernehmen.
4. Vertragsbasierten Editor, Subject-Picker und Template-Auswahl integrieren.
5. Event-Liste und -Details anbinden.
6. Webhook-Verwaltung, Einmal-Secrets und Delivery-Historie extrahieren.
7. Fremde Dashboard-Verweise entfernen; README mit Start und Auswirkungen von
   Create/Test/Delete/Rotation ergänzen, Root-README um das Projekt erweitern.
8. Relevante Tests übernehmen und den Browser-Ablauf mit gemockter API abnehmen.

## Abnahme und geplante Prüfungen

- Start aus dem Examples-Repository ohne Dashboard oder Account-Login möglich.
- Beide Key-Varianten und Kontextwechsel funktionieren, keine Secret-Leaks.
- Alerts anlegen, bearbeiten, duplizieren, pausieren, fortsetzen und löschen.
- Bedingungsfelder entsprechen dem Vertrag; Typwechsel entfernt inkompatible Felder.
- Firmenbezogene Alerts nutzen Firmensuche; andere Subjects bleiben korrekt bedienbar.
- Bestätigte Test-Events zeigen echte Zustellwirkung und bleiben als Test erkennbar.
- Batch-Teilfehler, Update-Konflikte und verspätete Responses korrekt behandeln.
- Events, Webhooks und Delivery-Historie sind erreichbar und korrekt paginiert.
- Webhook-Secrets nur einmal sichtbar, nach Schließen aus dem UI-State entfernen.
- Keine `/me`-, Billing- oder allgemeine Dashboard-Navigation erforderlich.
- Vorhandene Tests aus `src/routes/-tests/alerts-list.test.tsx`,
  `src/routes/-tests/alerts-form.test.tsx`, `src/routes/-tests/alerts-events.test.tsx`,
  `src/routes/-tests/webhooks-secret.test.tsx` sowie relevante Request-/Formtests
  aus der Vorlage gezielt übernehmen; Mock-Tests für reale Mutationseffekte ergänzen.
- Keine echten Mutationen oder externen Zustellungen während der Planerstellung.
- Typecheck, Lint und Produktionsbuild nur auf ausdrückliche Anforderung im
  jeweiligen Umsetzungsturn. Für diesen Plan wurden keine solchen Checks gestartet.

## Späterer Ausbau

Externe Endnutzer-Verwaltung (`/v1/alert-users`), eigene Script-Verwaltung,
Live-Events in der Web-Oberfläche und umfangreiche Webhook-Payload-Dokumentation
bleiben separate Erweiterungen.
Bestehende Zuordnungen zu Endnutzern/Scripts in Alerts korrekt anzeigen und bei
Updates erhalten; fehlende Verwaltungsseiten dürfen keine unbemerkten Datenverluste
verursachen. Hosting und Deployment sind nicht Teil dieses Plans.
