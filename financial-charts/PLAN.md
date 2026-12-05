# Plan: Financial Charts

Status: Planung. Keine Implementierung, Installation oder Veröffentlichung.

## Ziel

Das zweite Beispielprojekt in `invinite-data-api-examples/financial-charts/` zeigt,
wie sich mit der Invinite Data API Finanz-Charts erstellen lassen: Firma suchen,
Template wählen, Zeitraum einstellen und Chart ansehen oder exportieren.
Statements, Ratios, Growth, CAGR und Dividenden sollen darstellbar sein.

Stack und Gestaltung orientieren sich am vorhandenen `invinite-data-api-dashboard`:
React 19, TypeScript, TanStack Start/Router, TanStack Query, Vite 7, Tailwind CSS v4,
Shadcn/Base UI, Recharts, Zustand und typisiertes `openapi-fetch`.
Versionen aus dem Dashboard übernehmen; nur benötigte Abhängigkeiten installieren.
Keine Account-Übersicht, Anmeldung, Billing oder eigene Datenbank.

## Terminal: schneller Finanzvergleich

Die erste Terminal-Ansicht ordnet Jahresumsatz und operative Marge eines Tickers
nach Fiskalperiode nebeneinander an. Pro Zeile Periode, Einheit und die beiden
Werte zeigen. Balken sind optional und bekommen je Kennzahl eine eigene Skala.
Datenlücken sichtbar lassen. Die CLI und die Web-Vorlage benutzen dieselben
Metrikdefinitionen und Datenreihen.

Für die erste Aufnahme dasselbe auffällige Quartal im Terminal markieren und im
Web-Tooltip öffnen. Der Dividenden-Check folgt als zweiter CLI-Ablauf, sobald ein
verifizierter Split- oder Sonderdividendenfall mit nachvollziehbarer Aktienbasis
vorliegt. Zuerst prüfen, welche Reads `invd` oder der vorhandene API-Client schon
abdecken.

## Repository und Shared-Code

Jedes Beispiel bleibt ein eigener Projektunterordner mit eigenem Startkommando,
Konfiguration und README. Gemeinsame Teile dürfen im Root unter `shared/` liegen.
„Separat startbar“ bedeutet aus dem gemeinsamen Repository, nicht als isoliert
kopierter Ordner ohne seine Shared-Abhängigkeiten.

Geplanter Aufbau:

```text
invinite-data-api-examples/
  shared/
    api/                 # Vertrag, Typen, Client, Fehler, gemeinsame Operationen
    components/          # Firmensuche, API-Key-Eingabe, benötigte UI-Primitives
    financials/          # gemeinsame Perioden-/Einheiten-/Formatierungshilfen
  financial-statements/
    PLAN.md
  financial-charts/
    PLAN.md
    README.md
    package.json
    .env.example
    src/                 # Routen, Chart-Renderer, Templates und Datenadapter
```

Vor Implementierung vorhandene Dateien und Pläne erneut prüfen. Shared-Code anhand
konkreter gemeinsamer Nutzung extrahieren, keine parallelen API-Clients oder Suchen.
Mit einem schlanken pnpm-Workspace lokale Shared-Pakete explizit verknüpfen; Export-
Maps für Client- und Server-Einstiegspunkte trennen. React nicht mehrfach installieren.
Keine Server-Module oder Env-Secrets über einen gemeinsamen Client-Export erreichbar
machen. Chart-Templates und Chart-spezifische Datenadapter bleiben im Chart-Projekt.

Den Plan von `financial-statements` bei der Umsetzung an diese gemeinsame Architektur
anpassen: Er wurde vor der Shared-Entscheidung geschrieben. Keine Implementierung
oder Funktionen des ersten Projekts stillschweigend voraussetzen.

## Oberfläche und Ablauf

1. Key aus `.env` nutzen oder in derselben schlanken Key-UI wie im ersten Beispiel eingeben.
2. Firma per Ticker oder Name suchen, mit entprellter Anfrage und Tastaturbedienung.
   Aktien-Suche aus dem Dashboard extrahieren, keine globale Dashboard-Suche.
3. Nach Auswahl Chart-Seite mit Firmenname, Ticker, Template-Auswahl und Zeitraum zeigen.
4. Jahres-, Quartals- oder TTM-Ansicht nur anbieten, wenn Datenquelle und Template sie
   unterstützen. Growth zusätzlich mit YoY/QoQ, CAGR mit verfügbaren Horizonten.
5. Chart mit Legende, ein-/ausblendbaren Reihen und präzisen Tooltips anzeigen.
6. Unter dem Chart kurze Erklärung, Kennzahlen, Einheiten, Datenbasis und aufklappbare
   Datentabelle anbieten. Ladeumfang und unvollständige Abdeckung sichtbar machen.
7. Chart als PNG/SVG und angezeigte Daten als CSV exportieren.

Default: Revenue & Earnings, jährliche Daten, letzte fünf verfügbare Geschäftsjahre.
Template- und Firmenwechsel dürfen keine alten Reihen im neuen Kontext anzeigen.
Firma, Template, Zeitraum und Custom-Auswahl in validiertem URL-Zustand halten;
API-Key nie in die URL schreiben. Eine geteilte URL enthält nur Einstellungen,
keinen Datenzugriff für den Empfänger.

## Template-Katalog

Die folgenden Templates werden vorgesehen; die erste Ausbaustufe ist ausdrücklich
markiert. Kennzahlen-IDs und tatsächliche Verfügbarkeit vor Umsetzung gegen den
gepinnnten API-Vertrag und `/v1/catalog/metrics` prüfen, keine IDs erraten.

| Template | Darstellung und Inhalt | Stufe |
| --- | --- | --- |
| Revenue & Earnings | Umsatz als Balken, Nettogewinn als Linie; gleiche Währung/Skala | 1 |
| Growth Trends | Umsatz-, Gewinn- und FCF-Wachstum, soweit geliefert, als Prozentlinien; YoY/QoQ auswählbar | 1 |
| Margin Trends | Brutto-, operative und Nettomarge aus Ratios als Prozentlinien | 1 |
| Cash Flow Quality | Nettogewinn, operativer Cashflow und Free Cashflow als gruppierte Balken | 1 |
| Dividend History | Tatsächliche Ausschüttungen je Aktie, einzeln oder nach Kalenderquartal/-jahr aggregiert | 1 |
| Custom Chart | Verfügbare Statement-, Ratio- oder Growth-Kennzahlen auswählen; Linie/Balken pro Reihe | 1 |
| CAGR Comparison | Verfügbare Kennzahlen für einen gewählten CAGR-Horizont als Prozentbalken oder Zeitreihe | 2 |
| Capital Allocation | Capex, Dividenden und Aktienrückkäufe auf konsistenter Gesamtbasis | 2 |
| Balance Sheet | Cash und Verschuldung im Zeitverlauf | 2 |
| Returns on Capital | Verfügbare ROE-/ROIC- oder andere Kapitalrenditekennzahlen als Linien | 2 |
| Dividend Growth | Vergleich vollständiger Jahressummen; Wachstumsrate nur bei vergleichbarer Datenbasis | 2 |
| Dividend Coverage | Ausschüttungen und Gewinn/FCF auf derselben Gesamt- oder Pro-Aktie-Basis; Deckung/Payout, soweit belegbar | 2 |
| Per-Share Performance | EPS, FCF je Aktie und Aktienanzahl in separaten, zeitlich ausgerichteten Panels | 2 |

Stufe 1 ist die erste vollständige Lieferung. Stufe 2 ist dokumentierter Ausbau,
kein Bestandteil ihrer Abnahme. Eine Kennzahl kann je Unternehmen fehlen; dann
Hinweis und Lücke statt erfundener Daten. Kein Template enthält einen leeren Platzhalter
für eine noch nicht implementierte Funktion.

## Templates und Rendering

Templates als typisierte Konfigurationen statt als duplizierte Seiten definieren:
stabile ID, Titel, Beschreibung, Datenquellen, Kennzahl-IDs, unterstützte Perioden,
Darstellungsart, Reihen, Einheiten, Formatierung und Verfügbarkeitsregeln.

Gemeinsamer Renderer mit Recharts für Balken-, Linien- und kombinierte Charts.
Templates dürfen mehrere Panels definieren. Custom Chart startet mit maximal vier
Reihen und kompatiblen Perioden. Unterschiedliche Einheiten in getrennten Panels
anzeigen; keine unbeschrifteten Doppelachsen oder Mischung inkompatibler Währungen.
Bei inkompatibler Auswahl erklärt die UI die Einschränkung.

Reihen erhalten stabile Farben, verständliche Namen und explizite Einheiten.
Negative Werte und Nullwerte korrekt zeigen; Geldbeträge kompakt auf der Achse,
präziser im Tooltip. Fehlende Werte standardmäßig nicht mit Linien überbrücken.
Zeitachse chronologisch von alt nach neu; Daten nicht anhand sichtbarer Labels joinen.
Bar-Charts mit nachvollziehbarer Nullbasis, keine irreführenden abgeschnittenen Skalen.

## Datenquellen und fachliche Regeln

Geprüfte Endpunkte im OpenAPI-Vertrag des Dashboards:

- `/v1/instruments`: Firmen-/Aktiensuche.
- `/v1/financials/standardized`: Standardbasis für vergleichbare Statement-Reihen.
- `/v1/financials/as-reported`: später optional für Custom Chart; eigene XBRL-Konzepte
  nicht stillschweigend mit standardisierten Kennzahlen gleichsetzen.
- `/v1/metrics/ratios`: Margen und weitere verfügbare Ratios.
- `/v1/metrics/growth`: gelieferte YoY-/QoQ-Wachstumswerte.
- `/v1/metrics/cagr`: gelieferte CAGR-Werte und unterstützte Horizonte.
- `/v1/dividends`: Dividendenereignisse.
- `/v1/catalog/metrics`, `/v1/catalog/dividend-types`: benötigte Metadaten.

Nur für das aktive Template und den sichtbaren Zeitraum laden; wiederverwendbare
Query-Caches zwischen Templates nutzen. Alle benötigten Cursor-Seiten laden oder
Teilabdeckung ausdrücklich kennzeichnen. Firmen-, Key- und Filterkontext im Cache
trennen; verspätete Antworten dürfen den aktiven Chart nicht überschreiben.

Reihen über kanonische Periodenschlüssel, Periodenende und Periodentyp ausrichten.
Geschäftsjahre nicht mit Kalenderjahren gleichsetzen. Annual/Quarterly/TTM nicht
mischen, Flussgrößen und Bilanz-Stichtagswerte unterscheiden. API-Einheiten prüfen:
Bruchteile nur einmal in Prozent umrechnen; kein pauschales Multiplizieren sämtlicher
Ratios mit 100. Wachstumswerte bevorzugt von der API beziehen, nicht neu berechnen.

Dividenden: In der Vorlage wird `cash_amount` nach `ex_dividend_date` aggregiert,
nicht über die Ausschüttungsfrequenz annualisiert. Diesen Bezug sichtbar beibehalten.
Währungen und Dividend Types getrennt behandeln; Sonderdividenden kennzeichnen und
nur filtern, wenn der Vertrag ihre Identifikation erlaubt. Historische Split-Anpassung
vor Wachstumsvergleichen prüfen und dokumentieren. Unvollständige aktuelle Jahre
als partial markieren, nicht mit vollständigen Jahren als normales Wachstum vergleichen.
Fehlende Ausschüttungsdaten sind kein belegter Nullwert. Für Coverage-Templates
Kalenderdividenden nicht ungeprüft mit abweichenden Geschäftsjahreswerten verbinden.

## Vorhandene Quellen zur Wiederverwendung

Pfade relativ zu `../../invinite-data-api-dashboard/`:

- `src/components/metric-chart/metric-chart-dialog.tsx`: bestehende Recharts-
  Darstellung, Formatierung und chronologische Umordnung; als Seitenrenderer
  erweitern statt einen Dialog unverändert einzubauen. `connectNulls` bewusst abschalten.
- `src/components/charts/chart-parts.tsx`: gemeinsame Chart-Darstellung.
- `src/components/charts/dividend-history.tsx` und `src/lib/dividends/history.ts`:
  Dividenden-Chart und Aggregation; fachliche Grenzen oben berücksichtigen.
- `src/components/financials-pages/ratios.tsx`, `growth.tsx`, `cagr.tsx` im selben
  Ordner: API-Anbindung und Perioden-Mapping.
- `src/lib/financials/statements.ts`: Perioden und vollständige Gruppen;
  insbesondere mehrere Growth-Bases nicht durch eine Cursor-Grenze zerschneiden.
- `src/components/search/ticker-search.tsx`, `src/lib/instrument-search.ts`:
  Aktien-Suche und Ranking für Shared-Extraktion.
- `src/lib/api/queries.ts`, `server-functions.ts`, `types.ts`, `schema.d.ts` im selben
  Ordner sowie `src/lib/api/client.server.ts`: benötigten API-Ausschnitt übernehmen.
- `src/components/api-key/api-key-input.tsx`, `src/components/api-key/api-key-dialog.tsx`,
  `src/lib/stores/api-key-store.ts`, `src/lib/env.ts`: gemeinsame Key-Funktion.

Keine pauschale Kopie der monolithischen API-Dateien, Dashboard-Navigation,
Account-/Plan-Abhängigkeiten oder unbenutzter Chart-/Medienfunktionen.
API-Typen und Vertrag aus demselben Stand übernehmen und Herkunft dokumentieren.

## Key und Sicherheit

Serverseitige Variablen in einer ignorierten lokalen `.env`; `.env.example` enthält:

```dotenv
INVINITE_DATA_API_URL=https://api.data.invinite.com
INVINITE_DATA_API_KEY=
```

UI-Key hat Vorrang, Entfernen fällt auf den vorhandenen Env-Key zurück. Env-Key
niemals an den Browser ausliefern; nur seine Konfiguration als Boolean anzeigen.
UI-Key lokal wie im Dashboard speichern, Speicherung und Entfernen erklären.
Gemeinsame Shared-Komponente verwenden, aber pro Beispiel einen eigenen Storage-
Namensraum: keine unbemerkte Kopplung der Key-Auswahl zwischen Projekten.
Key-behaftete Server Functions verwenden POST, Upstream-Reads GET.
Keine Keys in URL, Export, Logs, Fehlermeldungen oder Client-Env-Präfixen.
Kein `/me`-Request als Voraussetzung für Charts; 403 direkt am Datenzugriff erklären.
Ein gehosteter öffentlicher Demo-Server mit Betreiber-Key braucht eine eigene
Zugriffs-/Budgetentscheidung und ist nicht Teil dieses lokalen Beispielplans.

## Export

PNG und SVG zeigen Firma, Charttitel, Zeitraum, Periodentyp, Einheiten, Legende und
Quellenangabe „Invinite Data API“. Nur tatsächlich angezeigte Reihen exportieren;
Lücken und Hinweise zur Teilabdeckung erhalten. Styles/Fonts für einen eigenständigen
SVG-Export auflösen; PNG aus demselben Exportbild erzeugen. Keine zusätzliche
Screenshot-Bibliothek ohne Bedarf einführen. Export sperren, solange Daten laden.

CSV enthält kanonische Periode, Kennzahl-ID, Label, Wert, Einheit und Datenbasis.
Nullwerte bleiben leere Felder; keine lokalisierte Anzeigeformatierung als Rohwert.
Felder korrekt escapen und textuelle Tabellenformeln im CSV-Export entschärfen.

## Fehler und Zugänglichkeit

Key fehlt/ungültig, Zugriff verweigert, Rate Limit, temporärer Fehler, fehlende
Kennzahl und echte leere Antwort getrennt zeigen. Pending/partial-Coverage aus dem
API-Vertrag erhalten; keine unbegrenzten automatischen Retries.

Responsive Layout, Tastaturbedienung, sichtbarer Fokus und beschriftete Controls.
Charts nicht nur über Farben erklären; Datentabelle als zugängliche Alternative.
Keine Animation, die Datenwechsel verschleiert; Export mit verständlichem Fehlerzustand.

## Umsetzungsschritte nach Freigabe

1. Shared-Grenzen mit dem ersten Projekt abstimmen und dessen Plan aktualisieren.
2. Workspace und eigenständig startbares Chart-Projekt mit freiem Dev-Port aufsetzen.
3. Gemeinsame Key-Auflösung, API-Typen und Firmensuche extrahieren.
4. Perioden-/Einheitenmodell, Datenadapter und Template-Registry implementieren.
5. Gemeinsamen Renderer und die sechs Templates aus Stufe 1 umsetzen.
6. URL-Zustand, Custom-Auswahl, Coverage und Datentabelle ergänzen.
7. PNG-/SVG-/CSV-Export integrieren.
8. README mit Start, Key-Varianten, Templates, Datenregeln und Grenzen schreiben;
   Projekte und Shared-Struktur im Repository-README dokumentieren.
9. Gezielte Tests und Browser-Abnahme durchführen.

## Abnahme und geplante Prüfungen

- Separater Start aus dem Repository; kein Dashboard-Checkout oder Benutzerkonto nötig.
- Env-Key/UI-Key, Vorrang, Entfernen und Firmenwechsel funktionieren korrekt.
- Alle sechs Templates aus Stufe 1 liefern echte API-Daten und eindeutige Einheiten.
- Ratios und Growth stimmen mit API-Werten überein; Prozentdarstellung ist korrekt.
- Perioden chronologisch, keine Duplikate oder abgeschnittenen Growth-Gruppen.
- Fehlende Werte bleiben Lücken; negative Werte und echte Nullwerte korrekt.
- Dividendenaggregation mit Fixtures für Sonderzahlungen, Währungen, fehlende und
  unvollständige Perioden prüfen; keine behauptete Split-Bereinigung ohne Beleg.
- Custom Chart verhindert inkompatible Einheiten/Perioden und erhält Reihenfarben.
- Exportdateien lassen sich öffnen, stimmen mit Chart/Datentabelle überein und
  enthalten weder Secrets noch verlorene Coverage-Hinweise.
- Browser-Ablauf inklusive Tastatur, kleiner Bildschirmbreite und Fehlerfällen prüfen.
- Relevante bestehende Tests übernehmen und Datenadapter/Export gezielt testen;
  keine reinen Implementierungs-Spiegeltests.
- Typecheck, Lint und Produktionsbuild nur bei ausdrücklicher Anforderung im
  jeweiligen Umsetzungsturn. Für die Planung keine solchen Befehle ausführen.

## Bewusste Grenzen

Zunächst ein Unternehmen pro Chart. Peer-Vergleiche, Kurs-/Bewertungs-Charts,
freie Formelsprache, gespeicherte Accounts und Deployments sind spätere Vorhaben.
CAGR und weitere Templates sind in Stufe 2 vorgesehen. As-Reported-Wertdetails
mit Filing-Highlight bleiben die Aufgabe des ersten Beispielprojekts.
