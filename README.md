# <img src="./src-tauri/icons/icon.svg" alt="" width="36" align="top"> Stundenplaner

[![Validation](https://github.com/svierk/stundenplaner/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/svierk/stundenplaner/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/svierk/stundenplaner?sort=semver)](https://github.com/svierk/stundenplaner/releases/latest)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=svierk_stundenplaner&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=svierk_stundenplaner)
[![codecov](https://codecov.io/gh/svierk/stundenplaner/branch/main/graph/badge.svg)](https://codecov.io/gh/svierk/stundenplaner)

**Dynamischer Stundenplan-Generator für Grundschulen**

Eine Desktop-Anwendung zur automatischen Erstellung von Wochenstundenplänen für Grundschulen. Fächer, Lehrkräfte und Klassen einmalig konfigurieren – die App erstellt einen optimierten Stundenplan und exportiert ihn nach Excel oder als PDF.

**[Dokumentation](https://svierk.github.io/stundenplaner/)** · [Erste Schritte](https://svierk.github.io/stundenplaner/quick-start) · [Alle Einstellungen](https://svierk.github.io/stundenplaner/configuration/) · [Regelwerk](https://svierk.github.io/stundenplaner/scheduling-rules) · [Video (28 Sekunden)](https://svierk.github.io/stundenplaner/#kurzvideo)

## Vorschau

<img src="./docs/public/images/timetable.webp" alt="Stundenplan der Klasse 1a einer erfundenen Beispielschule in der App" width="700">

## Funktionen

- **Fachverwaltung** – Fächer mit Kategorie (Hauptfach, Nebenfach, AG), klassenstufenspezifischen Wochenstunden, erlaubten Wochentagen und Stundenbeschränkungen konfigurieren; Einschränkungen wie Keine Doppelstunden, nachrangige Doppelbesetzung und Kein Parallelunterricht festlegen
- **Lehrkräfteverwaltung** – Lehrkraftprofile mit erlaubten Fächern (inkl. optionaler Klasseneinschränkung), nicht erlaubten Fächern, Wochenstunden, Ermäßigungsstunden, freien Tagen, freien Stunden und Klassenleitungszuweisungen (auch mehrere pro Klasse) pflegen
- **Klassenverwaltung** – Klassen mit Klassenstufe und Freistunden-Option anlegen; Min./Max.-Stunden pro Tag je Klassenstufe unter _Einstellungen_ festlegen
- **Lehrkräfte im Vorbereitungsdienst (LiV)** – Ausbildungsfächer mit eigenverantwortlichem Unterricht, Hospitation und Unterricht unter Anleitung einplanen
- **Hilfe an jeder Einstellung** – Ein Fragezeichen erklärt, wie sich die Einstellung auf den Stundenplan auswirkt
- **Suche** – Fächer, Lehrkräfte und Klassen in den Übersichten nach Name und weiteren angezeigten Angaben filtern, z. B. Kürzel, Klassenstufe oder Grund der Ermäßigung
- **Automatische Stundenplanerstellung** – Constraint-basierter Algorithmus, der alle konfigurierten Regeln berücksichtigt:
  - Lehrkraftverfügbarkeit und Fachkompetenz (priorisierte Zuordnung: designierte Klasse → allgemein erlaubt → Fallback)
  - Freitage- und Freistunden-Einschränkungen pro Lehrkraft
  - Min./Max.-Stunden pro Tag und Klasse
  - Fach-Wochentag- und Stundenbeschränkungen
  - Keine Doppelstunden und kein Parallelunterricht (auch fächerübergreifend)
  - Doppelbesetzung aus der Restkapazität der Lehrkräfte (pro Fach als nachrangig einstellbar)
  - Minimierung von Freistunden im Klassenprogramm
  - Alle Regeln im Detail: [Regelwerk](https://svierk.github.io/stundenplaner/scheduling-rules)
- **Excel- und PDF-Export** – Stundenpläne aller Klassen oder aller Lehrkräfte in einer Datei (ein Tabellenblatt oder eine Seite pro Plan, in Excel bei den Lehrkräften zusätzlich eine Auslastungsübersicht) sowie einzelne Pläne zum Verteilen; Darstellung wie in der App, jeder Plan passt auf eine A4-Seite im Querformat
- **Gesamtübersicht in Excel** – Fächerverteilung mit Stundenkonto der Lehrkräfte, Hauptstundenplan mit allen Klassen nebeneinander sowie Lehrer- und Klassenplanung mit dem Plan der jeweils ausgewählten Lehrkraft oder Klasse, zum Weiterarbeiten mit Formeln, Auswahllisten, Filter und farbiger Hervorhebung
- **Stunden tauschen** – Im Klassenplan Stunden mit der Maus tauschen; mögliche Ziele sind markiert
- **Stundenpläne verwalten und teilen** – Stundenpläne umbenennen, löschen und als Datei an ein anderes Gerät weitergeben; der Import legt fehlende Klassen, Fächer und Lehrkräfte an und lässt vorhandene unverändert
- **Datenbankimport/-export** – Vollständige SQLite-Datenbanksicherung und -wiederherstellung

---

## Datenschutz

Alle Daten werden **lokal auf Ihrem Gerät** in einer SQLite-Datenbank gespeichert. Die App braucht weder Konto noch Cloud und funktioniert vollständig offline.

Nur für die Suche nach Updates fragt sie beim Start bei GitHub nach der neuesten Version. Dabei werden keine Eingaben übertragen, GitHub sieht aber wie bei jedem Seitenaufruf die IP-Adresse. Die Suche beim Start lässt sich unter _Einstellungen_ → _Nach Updates suchen_ abschalten.

---

## Installation

Die Pakete stehen unter [Releases](https://github.com/svierk/stundenplaner/releases/latest) bereit. Weitere Programme sind nicht nötig.

| Betriebssystem | Datei | Installation |
|---|---|---|
| macOS ab 13.3 (Apple-Chip, ab M1) | `Stundenplaner_*_aarch64.dmg` | Öffnen und die App in den Ordner _Programme_ ziehen |
| Windows (64 Bit) | `Stundenplaner_*_x64-setup.exe` | Ausführen, Administratorrechte sind nicht nötig |
| Linux (64 Bit) | `Stundenplaner_*_amd64.deb` / `Stundenplaner-*.x86_64.rpm` | Mit der Paketverwaltung installieren |

> **Hinweis zu macOS:** Die App ist nicht mit einem Apple-Zertifikat signiert, deshalb verhindert macOS den ersten Start. Danach lässt sie sich unter _Systemeinstellungen_ → _Datenschutz & Sicherheit_ über _Dennoch öffnen_ freigeben. Das ist bei jedem selbst heruntergeladenen Update erneut nötig, bei einem Update aus der App heraus nicht.

> **Hinweis zu Windows SmartScreen:** Die Pakete sind nicht signiert. Windows zeigt beim ersten Start deshalb die Warnung „Der Computer wurde durch Windows geschützt“. Über _Weitere Informationen_ → _Trotzdem ausführen_ lässt sich die App starten.

### Update und Umzug auf ein anderes Gerät

Ab Version 1.2.0 sucht die App beim Start nach einer neuen Version und zeigt unten links _Update verfügbar_ an. Über _Einstellungen_ → _Nach Updates suchen_ geht das auch von Hand.

- **Windows und macOS:** Die App lädt das Update herunter, sichert die Daten, installiert es und startet neu.
- **Linux:** Die App öffnet die Download-Seite, installiert wird mit der Paketverwaltung.

Für ein Update von Hand die App beenden, die neue Version wie oben installieren und die alte dabei ersetzen. Die Daten liegen getrennt von der App und bleiben erhalten:

| Betriebssystem | Pfad |
|---|---|
| macOS | `~/Library/Application Support/com.sebastianoschwarz.stundenplaner/stundenplaner.db` |
| Windows | `%APPDATA%\com.sebastianoschwarz.stundenplaner\stundenplaner.db` |
| Linux | `~/.config/com.sebastianoschwarz.stundenplaner/stundenplaner.db` |

Die Sicherungen vor einem Update liegen dort im Unterordner `backups`. Es werden nur die letzten fünf aufbewahrt.

Auf ein anderes Gerät kommen die Daten über _Einstellungen_ → _Datenbank exportieren_ und dort _Datenbank importieren_. Der Import ersetzt den kompletten Datenbestand und startet die App neu.

---

## Technologie

| Ebene | Technologie |
|---|---|
| Desktop-Shell | [Tauri v2](https://v2.tauri.app/) (Rust) |
| Frontend | React 19 + TypeScript |
| Bundler | Vite |
| Styling | Tailwind CSS v4 |
| UI-Komponenten | Radix UI Primitives |
| Zustand | Zustand |
| Routing | React Router v7 |
| Datenbank | SQLite via `tauri-plugin-sql` |
| Excel-Export | Eigener XLSX-Writer auf Basis von fflate |
| PDF-Export | jsPDF |
| Schrift | [Roboto](https://github.com/googlefonts/roboto-3-classic) (SIL Open Font License), in der App und im PDF |
| Tests | Vitest + Testing Library |
| Linting | ESLint v9 Flat Config |

---

## Erste Schritte

### Voraussetzungen

- [Node.js](https://nodejs.org/) 26
- [Rust](https://rustup.rs/) (Stable Toolchain)
- macOS: Xcode Command Line Tools (`xcode-select --install`)
- Windows: Microsoft C++ Build Tools + WebView2

### Einrichtung

```bash
# JavaScript-Abhängigkeiten installieren
npm install

# Im Entwicklungsmodus starten
npm run tauri dev

# Produktions-Build erstellen
npm run tauri build
```

### Entwicklungsbefehle

| Befehl | Beschreibung |
|---|---|
| `npm run dev` | Nur Vite-Dev-Server starten |
| `npm run tauri dev` | Vollständige Tauri-Entwicklungsumgebung starten |
| `npm run build` | TypeScript-Prüfung + Vite-Build |
| `npm run tauri build` | Produktions-Desktop-App erstellen |
| `npm run test` | Unit-Tests ausführen (Watch-Modus) |
| `npm run test:run` | Unit-Tests einmalig ausführen |
| `npm run test:coverage` | Unit-Tests mit Testabdeckung ausführen, Bericht in `coverage/` |
| `npm run lint` | Code mit ESLint prüfen (`lint:fix` behebt Fehler automatisch) |
| `npm run prettier` | Formatierung mit Prettier prüfen (`prettier:fix` formatiert den Code) |
| `npm run docs:dev` | Dokumentation lokal anzeigen |
| `npm run docs:build` | Dokumentation bauen, meldet auch tote Links |
| `npm run docs:screenshots` | Bilder der Dokumentation und die Beispielschule neu erzeugen, benötigt Google Chrome |
| `npm run test:docs` | Skripte der Dokumentation testen |

### Dokumentation

Die [Dokumentation](https://svierk.github.io/stundenplaner/) entsteht mit [VitePress](https://vitepress.dev/) aus dem Ordner `docs/` und wird bei jedem Push auf `main` veröffentlicht. Ihre Bilder zeigen eine erfundene Beispielschule. Nach Änderungen an der Oberfläche erzeugt `npm run docs:screenshots` sie neu.

Die Hilfetexte der App stehen in `src/components/help/setting-help.ts`. Ein Test prüft, dass jede Einstellung mit Hilfe auch in der Dokumentation beschrieben ist.

### Release

1. Die Version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` und `src-tauri/Cargo.lock` erhöhen und den Pull Request mergen.
2. Die CI legt auf `main` einen Release-Entwurf für diese Version an und hängt alle Pakete an. Gibt es den Entwurf schon, tauscht sie nur die Pakete aus, der Text bleibt erhalten.
3. Sobald der Lauf abgeschlossen ist, den Text prüfen und das Release veröffentlichen. Ab dann bieten installierte Apps das Update an.

Ein veröffentlichtes Release ändert die CI nicht mehr. `latest.json` und `*.app.tar.gz` müssen am Release bleiben, weil die Apps das Update darüber finden und installieren.

Die Apps nehmen nur Updates an, die zum öffentlichen Schlüssel in `src-tauri/tauri.conf.json` passen. Der private Schlüssel liegt als Secret `TAURI_SIGNING_PRIVATE_KEY` im Repository. Geht er verloren, lassen sich installierte Apps nur noch von Hand aktualisieren.

### Qualitätsprüfungen

Vor jedem Commit prüft ein Git-Hook ([husky](https://github.com/typicode/husky) und [lint-staged](https://github.com/lint-staged/lint-staged)) Formatierung und Code. Er wird mit `npm install` eingerichtet.

Bei jedem Pull Request laufen in der CI Prettier, ESLint, die Tests von Frontend und Backend und der Build der Pakete für macOS, Windows und Linux. [SonarQube Cloud](https://sonarcloud.io/project/overview?id=svierk_stundenplaner) bewertet dort zusätzlich die Codequalität, [Codecov](https://codecov.io/gh/svierk/stundenplaner) die Testabdeckung.

---

## Arbeitsablauf

1. **Klassen konfigurieren** – Klassen anlegen und unter _Einstellungen_ die Min./Max.-Stunden pro Tag je Klassenstufe prüfen
2. **Fächer konfigurieren** – Alle Schulfächer mit Kategorie, Klassenstufenstunden und Einschränkungen anlegen
3. **Lehrkräfte konfigurieren** – Alle Lehrkräfte mit Fachkompetenzen, Verfügbarkeiten und Ermäßigungsstunden anlegen
4. **Stundenplan erstellen** – Auf „Stundenplan generieren" auf der Stundenplanseite klicken
5. **Prüfen & Exportieren** – Den erstellten Stundenplan prüfen und als Excel- oder PDF-Datei exportieren: über die Buttons oben rechts alle Pläne der gewählten Ansicht (Klassen oder Lehrkräfte), über die Buttons an einem Plan nur diesen

---

## Projektstruktur

```
stundenplaner/
├── src/                          # React-Frontend
│   ├── components/
│   │   ├── ui/                   # Wiederverwendbare UI-Primitives
│   │   ├── layout/               # App-Shell (Sidebar, Layout)
│   │   ├── subjects/             # Fachformular-Komponenten
│   │   ├── teachers/             # Lehrkraftformular-Komponenten
│   │   ├── classes/              # Klassenformular-Komponenten
│   │   ├── timetable/            # Stundenplan-Raster, Warnungen, Verwaltung
│   │   └── help/                 # Hilfe zu den Einstellungen
│   ├── pages/                    # Routen-Seitenkomponenten
│   ├── services/                 # Datenbankzugriffsschicht
│   ├── stores/                   # Zustand-Stores
│   ├── types/                    # TypeScript-Typen & Konstanten
│   └── utils/                    # Planungsalgorithmus, Excel- & PDF-Export
├── docs/                         # Dokumentation (VitePress)
│   ├── configuration/            # Alle Einstellungen
│   ├── timetable/                # Erstellen, Warnungen, Export
│   ├── scheduling-rules.md       # Regelwerk
│   └── public/                   # Bilder, Video und Beispielschule
├── scripts/docs/                 # Bilder der Dokumentation erzeugen
├── src-tauri/                    # Rust/Tauri-Backend
│   ├── src/
│   │   ├── lib.rs                # Tauri-App-Setup & Plugin-Registrierung
│   │   ├── backup.rs             # Import/Export der Datenbank
│   │   └── db.rs                 # DB-Migrationen
│   ├── Cargo.toml
│   └── tauri.conf.json
└── package.json
```

---

## Lizenz

MIT – siehe [LICENSE](LICENSE)
