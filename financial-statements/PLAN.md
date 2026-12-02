# Plan: Financial Statements (As Reported)

Status: Planung. Noch keine Implementierung, Installation oder Veröffentlichung.

## Ziel

Ein eigenständig startbares, öffentliches Beispielprojekt für die Invinite Data API
unter `invinite-data-api-examples/financial-statements/`.

Nutzer suchen eine Aktie, öffnen ihre As-Reported Financial Statements und klicken
auf einen Tabellenwert. Die Detailansicht erklärt den Wert, seine Herkunft und –
bei abgeleiteten Werten – die Formel samt Operanden. Das zugehörige Filing lässt
sich als HTML öffnen und an der belegten Stelle markieren.

Die bestehende Implementierung aus `../../invinite-data-api-dashboard/` ist die
Vorlage für Verhalten, Darstellung und Stack. Es wird der benötigte Teil extrahiert,
kein zweites Dashboard gebaut. Das Beispiel läuft ohne Checkout des Quell-Dashboards.

## Terminal: Statement Lookup

Ein lesender CLI-Einstieg im selben Projekt beantwortet eine Frage pro Aufruf:
Firma und Kennzahl eingeben, Wert, Einheit, Berichtsperiode und Filing-Quelle als
kompakte Ausgabe erhalten. Beispiel für den ersten Lauf: AAPL und eine gemeldete
Umsatzzeile. Danach einen berechneten Q4-Wert mit Formel und berichteten Operanden
demonstrieren, wenn die API beide bereitstellt. Fehlende Werte und Quellen
ausdrücklich anzeigen. Einen JSON-Modus für Shell- und Notebook-Workflows ergänzen.

Vor der Umsetzung prüfen, welche Abfragen der vorhandene
[`invd`-CLI](https://github.com/outraday-org/invinite-data-cli) bereits abdeckt.
Vorhandene API-Verträge und Datenauswertung mit der Web-Ansicht teilen. Bei der
Demo muss derselbe Wert mit derselben Periode und Quelle in CLI und Web erscheinen.

## Umfang und Nutzerablauf

1. API-Key aus lokaler `.env` verwenden oder über die UI eingeben, ändern und entfernen.
2. Aktien nach Ticker oder Unternehmensname suchen; Auswahl per Maus und Tastatur.
   Suche entprellen (Vorlage: 300 ms), keine leeren Suchanfragen senden.
   Keine Suche nach Personen, Fonds, Institutionen oder Dashboard-Seiten übernehmen.
3. Nach Auswahl direkt die Financial-Statements-Tabelle zeigen, inklusive Ticker,
   Unternehmensname, Währung und Perioden. Keine zusätzliche Unternehmensübersicht.
4. Income Statement, Balance Sheet und Cash Flow umschalten; die vorhandenen
   Periodenoptionen übernehmen. Neueste Perioden zuerst, ältere per Cursor nachladen.
5. Für die erste Version die flache **Detailed**-Ansicht als Standard verwenden:
   Sie liefert die Lineage für den gewünschten Klickablauf. Die Dashboard-Vorlage
   startet dagegen normalerweise mit Presentation; diese Baumansicht sowie der
   Summary-/Detailed-/Presentation-Umschalter sind für das Beispiel nicht nötig.
6. Auf einen Wert klicken: Originalwert, Caption, XBRL-Konzept, Periode, Einheit,
   Filed/Computed-Status, Quellen und vorhandene Restatement-/Split-Hinweise zeigen.
   Fehlende Werte bleiben fehlend; keine Umwandlung in Null.
7. Bei berechneten Werten die gelieferte Formel und ihre Operanden mit Perioden und
   Werten anzeigen. Operanden können ihre eigene Quelle öffnen. Formeln niemals
   erfinden oder als JavaScript ausführen; bestehende Parser und View-Models nutzen.
8. Filing im Dialog öffnen und zusätzlich einen Link zum Original in neuem Tab anbieten.
   Direkt gemeldeter Wert: `html_tag_id` markieren und dorthin scrollen.
   Abgeleiteter Wert: Tabelle eines belegten Operanden im selben Filing markieren,
   ohne vorzutäuschen, der berechnete Wert selbst stünde im Filing.
   Fehlende Element-ID: Dokument ohne präzise Markierung mit verständlichem Hinweis.

Nicht enthalten: Login, Account-/Plan-/Usage-Übersicht, Billing, Dashboard-Sidebar,
standardisierte Statements, Ratios, Segmente, Charts, Earnings, allgemeine Filing-Suche,
Point-in-Time-UI und eine eigene Datenbank. Keine `/me`-Anfragen für Plan-Prüfungen;
eine API-Ablehnung wird direkt als Zustand der angefragten Funktion dargestellt.
Historische Filed Values/Vintages sind eine mögliche spätere Erweiterung und werden
nicht als versteckte Abhängigkeit der Detailansicht übernommen.

## Verifizierte Quellen für die Extraktion

Alle folgenden Pfade sind relativ zu `../../invinite-data-api-dashboard/`:

| Bereich | Vorhandene Quellen | Anpassung |
| --- | --- | --- |
| Suche | `src/components/search/ticker-search.tsx`, `src/lib/instrument-search.ts` | Aktien-Auswahl und Ranking extrahieren, globale Navigation entfernen |
| Statements-Seite | `src/components/financials-pages/as-reported.tsx` | Auf Detailed, Statement- und Periodenwahl reduzieren |
| Tabelle | `src/components/financials-presentation/financials-statements-view.tsx`, `src/components/financials-presentation/financials-flat-table.tsx`, `src/lib/financials/statements.ts` | As-Reported-Pfad, Periodenköpfe und Formatierung übernehmen |
| Details | `src/components/financials-presentation/as-reported-explain-dialog.tsx`, `src/components/financials-presentation/explain-parts.tsx` | Formeln, Quellen und Operandennavigation behalten; Vintages-/Plan-Abhängigkeiten entfernen |
| Lineage | `src/lib/financials/as-reported-explanation.ts`, `src/lib/financials/value-ref.ts`, `src/lib/financials/formula-terms.ts`, `src/lib/financials/fact-explanation.ts` | Benötigte View-Models und Parser übernehmen |
| Filing | `src/components/sec/filing-document-dialog.tsx`, `src/lib/sec/parity.ts`, `src/lib/sec/source.ts` | Primäres HTML-Dokument anhand Filing-Antwort auflösen |
| HTML | `src/components/html/html-viewer.tsx`, `src/hooks/use-html-document-processing.ts`, `src/hooks/use-get-html-storage-content.ts`, `src/lib/storage-html.ts` | Laden, Aufbereitung, Scrollen und Highlights übernehmen |
| API | `src/lib/api/client.server.ts`, `src/lib/api/server-functions.ts`, `src/lib/api/queries.ts`, `src/lib/api/types.ts`, `src/lib/api/schema.d.ts` | Nur benötigte Operationen und Hilfen extrahieren, keine monolithischen Dashboard-Dateien kopieren |
| Key-UI | `src/components/api-key/api-key-input.tsx`, `src/components/api-key/api-key-dialog.tsx`, `src/lib/stores/api-key-store.ts`, `src/lib/env.ts` | Key-Eingabe ohne Account-Abfragen; eigene Storage-Namensgebung |

Die Quelle bietet zusätzlich Summary, Presentation, Filed Values und Plan-Badges.
Deren Existenz ist kein Grund, diese Funktionen in das Beispiel hineinzuziehen.
Vor dem Kopieren jede transitive Abhängigkeit prüfen und nur benötigte UI-Primitives,
Styles, Fonts, Fehler- und Coverage-Helfer übernehmen.

## Stack und Projektaufbau

- TypeScript, React 19, Vite 7, TanStack Start mit file-based TanStack Router.
- TanStack Query für Requests, Cache und Cursor-Pagination; TanStack Table dort,
  wo die extrahierte Tabelle es benötigt.
- Tailwind CSS v4, bestehende Shadcn/Base-UI-Primitives, Lucide und Dashboard-Typografie.
- `openapi-fetch` mit generierten OpenAPI-Typen und validierten Server-Function-Inputs;
  Zustand für die clientseitige Key-Eingabe, wie in der Vorlage.
- Versionen aus dem vorhandenen Dashboard übernehmen; Medien-, Chart-, PDF-,
  Dashboard-Devtools- und Hosting-Abhängigkeiten nur bei tatsächlichem Bedarf.
- Eigenes `package.json`, Lockfile, Vite-/TypeScript-Konfiguration, `src/`, README,
  `.env.example` und `.gitignore` im Projektordner. Kein Monorepo-Umbau erforderlich.
- Eigener freier Dev-Port, damit Dashboard und Beispiel gleichzeitig laufen können.
- Oberfläche und README auf Englisch, entsprechend der öffentlichen Beispiel-Zielgruppe.

## API und Schlüssel

`.env.example` dokumentiert ausschließlich Platzhalter:

```dotenv
INVINITE_DATA_API_URL=https://api.data.invinite.com
INVINITE_DATA_API_KEY=
```

Wie im Dashboard hat ein nichtleerer UI-Key Vorrang vor dem serverseitigen Env-Key.
Der Env-Key bleibt ausschließlich auf dem Server, ohne `VITE_`-Präfix und ohne
Rückgabe an den Browser. Die UI darf lediglich erfahren, ob ein Env-Key konfiguriert
ist. Entfernen eines UI-Keys fällt auf den vorhandenen Env-Key zurück; das muss die
UI klar anzeigen. Ohne beide Schlüssel erscheint die Eingabe statt erfolgloser Calls.

UI-Key wie in der Vorlage lokal im Browser speichern, mit sichtbarer Entfernen-Aktion;
die lokale Speicherung dokumentieren. Separaten Storage-Key verwenden, damit keine
stillschweigende Kopplung an das Dashboard entsteht. Beim Wechsel Schlüssel-Kontext
und Query-Cache sauber trennen; laufende alte Antworten dürfen keine neue Auswahl
überschreiben. Keine Schlüssel in URLs, Logs, Fehlermeldungen oder Query-Devtools.
Server Functions mit Key im POST-Body; Upstream-Lesezugriffe bleiben GET.

Benötigte Aufrufe:

- `GET /v1/instruments`: Aktien-Suche nach Ticker/Name mit Vertrag der bestehenden Suche.
- `GET /v1/financials/as-reported/detailed`: Tabellenwerte und Lineage, gefiltert nach
  Unternehmen, Statement und Periode; Cursor für ältere Perioden.
- Dieselbe Detailed-Operation gezielt für noch nicht geladene Formel-Operanden,
  entsprechend `useReportedValueLookup` der Vorlage.
- `GET /v1/filings/{accession}?expand=documents`: HTML-Quelldokument bestimmen.
- Öffentliche HTML-Storage-URL laden, ohne API-Key oder andere Credentials mitzuschicken.

Vertrag und Typen aus demselben geprüften API-Stand übernehmen, Herkunft dokumentieren.
Keine Abhängigkeit auf private Dateipfade oder ein lokal laufendes Dashboard.

## HTML, Fehler und Robustheit

Die Vorlage hat bereits einen serverseitigen CORS-Fallback für öffentliche Storage-HTMLs.
Diesen mit HTTPS-Host-Allowlist, Redirect-Verbot und Größen-/Content-Type-Prüfung
übernehmen, damit localhost ebenfalls markieren kann; keinen offenen URL-Proxy bauen.
HTML als nicht vertrauenswürdig behandeln: bestehende Script-/Eventhandler-Bereinigung
prüfen, robuste Sanitization und eine passende iframe-Isolation vorsehen. Scrollen und
Element-IDs müssen dabei erhalten bleiben. Externe Links sicher öffnen.

Wenn nur ein fremd-origin iframe möglich ist, ist ein Fragment-Link kein garantiertes
Highlight. Diese Einschränkung explizit anzeigen. Fehlende HTML-Kopie, unbekannte
Element-ID, nicht auffindbare Quelle und Fehler bei Operandensuche unterscheiden.

Lade-, Leer-, Fehler- und Coverage-Zustände aus der Vorlage erhalten: insbesondere
401 (Key), 403 (Zugriff/Tarif), 429 (Limit), temporäre Ausfälle und pending/partial.
Unvollständige Abdeckung niemals als bewiesenes „keine Daten“ ausgeben. Pending-Polling
nur im aktiven Kontext entsprechend der Vorlage; permanente Fehler nicht endlos wiederholen.
Dialogs müssen mit Tastatur bedienbar sein, Fokus zurückgeben und auf kleinen Screens
nutzbar bleiben. Die breite Tabelle scrollt horizontal.

## Umsetzungsschritte nach Freigabe

1. Minimales eigenständiges Start/Vite-Projekt und benötigte Dashboard-Styles extrahieren.
2. API-Vertrag, ausgewählte Server Functions, Key-Auflösung und Key-Eingabe integrieren.
3. Aktien-Suche und ausgewähltes Unternehmen als schlanke Route mit URL-Zustand anbinden.
4. Detailed-Tabelle, Statement-/Periodenwahl und Pagination integrieren.
5. Wertdetails, Formel-Operanden und gezieltes Nachladen ihrer Quellen extrahieren.
6. Filing-Dialog, HTML-Laden, Sanitization, Highlight und sichere Fallbacks integrieren.
7. README mit Startanleitung, beiden Key-Varianten, benötigtem API-Zugriff und
   Einschränkungen ergänzen; Beispiel im Repository-README verlinken.
8. Gezielte Funktionsprüfungen und Browser-Abnahme durchführen.

## Abnahme und geplante Prüfungen

- Start aus diesem Unterordner ohne Dashboard-Checkout oder Benutzerkonto möglich.
- Env-Key und UI-Key funktionieren getrennt; Vorrang und Entfernen sind nachvollziehbar.
- Suche nach Name und Ticker führt zur richtigen Aktie; Wechsel verwirft alte Detailziele.
- Alle drei Statements und unterstützten Perioden funktionieren; ältere Perioden werden
  ohne doppelte Spalten geladen. Zahlen, Einheiten, Vorzeichen und Nullwerte bleiben korrekt.
- Filed-Zelle öffnet ihre belegte Quelle mit passendem Element-Highlight.
- Computed-Zelle zeigt echte Formel und Operanden; Operand öffnet sein eigenes Filing.
  Für den abgeleiteten Wert selbst wird nur die belegte Quelltabelle markiert.
- Fehlende Quellen, HTML-Kopien und IDs werden ehrlich und bedienbar dargestellt.
- Kein Account-/Usage-/Billing-UI und keine Account-Abfrage im Netzwerk.
- Keine Secrets im Repository, Client-Bundle, URL oder Server-Log.
- Übernommene relevante Tests für Tabellen-Mapping, Formula-/ValueRef-Auflösung und
  Highlight-IDs anpassen; Integrationsfälle für Key-Wechsel und Fehlerzustände ergänzen.
- Im Browser den gesamten Ablauf samt lokalem HTML-Highlight und Tastaturbedienung prüfen.
- Typecheck, Lint und Produktionsbuild nur auf ausdrückliche Anforderung im jeweiligen
  Umsetzungsturn ausführen. Für dieses Planungsdokument wurden keine Checks gestartet.

## Festgelegte Abgrenzung

„As reported“ schließt die vom API-Vertrag gelieferten abgeleiteten Periodenwerte ein;
sie bleiben ausdrücklich als Computed erkennbar. Keine eigene Finanzberechnungsschicht.
Initial ist Detailed die einzige Tabellenansicht, weil sie den gewünschten Quellen-
und Formelablauf direkt trägt. Weitere Ansichten und erweiterte Filter können später
gezielt ergänzt werden. Hosting und Deployment sind nicht Bestandteil dieses Plans.
