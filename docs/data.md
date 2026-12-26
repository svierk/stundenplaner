---
description: Wo die Daten liegen, wie Sie sie sichern und auf ein anderes Gerät bringen.
---

# Datenschutz und Sicherung

## Wo die Daten liegen

Alle Eingaben und Stundenpläne liegen in einer einzigen Datei auf Ihrem Gerät. Die App braucht kein Konto, überträgt nichts ins Internet und funktioniert vollständig offline.

| Betriebssystem | Pfad                                                                                 |
| -------------- | ------------------------------------------------------------------------------------ |
| Windows        | `%APPDATA%\com.sebastianoschwarz.stundenplaner\stundenplaner.db`                     |
| macOS          | `~/Library/Application Support/com.sebastianoschwarz.stundenplaner/stundenplaner.db` |
| Linux          | `~/.config/com.sebastianoschwarz.stundenplaner/stundenplaner.db`                     |

Die Datei ist nicht verschlüsselt. Sie enthält Namen, Arbeitszeiten und gegebenenfalls Gründe für Ermäßigungen Ihres Kollegiums. Das gilt auch für Sicherungen: Bewahren Sie sie entsprechend geschützt auf.

## Daten sichern

_Einstellungen_ → _Datenbank exportieren_ speichert alles in einer Datei. Sinnvoll ist das vor jedem Update, vor jedem Import und nach größeren Änderungen.

## Sicherung einspielen

_Einstellungen_ → _Datenbank importieren_ liest eine Sicherung ein. Danach startet die App neu.

::: danger Der Import ersetzt alles
Alle vorhandenen Fächer, Klassen, Lehrkräfte und Stundenpläne werden überschrieben. Exportieren Sie vorher den aktuellen Stand.
:::

Sicherungen aus einer älteren Version lassen sich einspielen. Stammt die Datei aus einer neueren Version, aktualisieren Sie zuerst die App.

## Auf ein anderes Gerät umziehen

1. Auf dem alten Gerät die Datenbank exportieren.
2. Auf dem neuen Gerät die App [installieren](/installation) und die Datei dort importieren.

Soll nur ein einzelner Plan auf ein anderes Gerät, geht das über [Weitergeben](/timetable/#an-ein-anderes-gerat-weitergeben).
