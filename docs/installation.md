---
description: Stundenplaner für macOS, Windows und Linux herunterladen, installieren und aktualisieren.
---

# Installation

## Download

Alle Pakete stehen auf der Seite der [neuesten Version](https://github.com/svierk/stundenplaner/releases/latest) unter „Assets“. Weitere Programme sind nicht nötig.

| Betriebssystem                      | Datei                           | Installation                                        |
| ----------------------------------- | ------------------------------- | --------------------------------------------------- |
| Windows (64 Bit)                    | `Stundenplaner_…_x64-setup.exe` | Ausführen, Administratorrechte sind nicht nötig     |
| macOS ab 13.3 (Apple-Chip, ab M1)   | `Stundenplaner_…_aarch64.dmg`   | Öffnen und die App in den Ordner _Programme_ ziehen |
| Linux (64 Bit), z. B. Debian/Ubuntu | `Stundenplaner_…_amd64.deb`     | Mit der Paketverwaltung installieren                |
| Linux (64 Bit), z. B. Fedora        | `Stundenplaner-….x86_64.rpm`    | Mit der Paketverwaltung installieren                |

## Der erste Start

Die Pakete sind nicht mit einem kostenpflichtigen Zertifikat signiert. Windows und macOS fragen deshalb nach, bevor sie die App zum ersten Mal öffnen.

### Windows

Es erscheint „Der Computer wurde durch Windows geschützt“. Klicken Sie auf _Weitere Informationen_ und dann auf _Trotzdem ausführen_.

### macOS

1. Öffnen Sie die App einmal. macOS verhindert den Start.
2. Öffnen Sie _Systemeinstellungen_ → _Datenschutz & Sicherheit_.
3. Klicken Sie weiter unten auf _Dennoch öffnen_.

Nach einem Update, das Sie selbst herunterladen, ist das erneut nötig. Bei einem Update aus der App heraus nicht.

## Aktualisieren

Ab Version 1.2.0 sucht die App bei jedem Start nach einer neuen Version. Gibt es eine, steht unten links _Update verfügbar_. Von Hand geht das unter _Einstellungen_ → _Nach Updates suchen_. Dort lässt sich die Suche beim Start auch abschalten.

- **Windows und macOS:** Klicken Sie auf _Herunterladen_ und danach auf _Installieren und neu starten_. Die App sichert vorher Ihre Daten.
- **Linux:** Die App öffnet die Download-Seite. Installieren Sie das neue Paket mit der Paketverwaltung.

Ihre Daten liegen getrennt von der App und bleiben erhalten.

### Von Hand aktualisieren

Ältere Versionen suchen nicht selbst nach Updates. Laden Sie die neue Version herunter, beenden Sie die App und installieren Sie die neue Version über die alte.

::: tip
Legen Sie vorher unter _Einstellungen_ → _Datenbank exportieren_ eine [Sicherung](/data#daten-sichern) an.
:::

Als Nächstes: [Der erste Stundenplan](/quick-start)
