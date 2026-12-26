---
description: Wo die Daten liegen, wie Sie sie sichern und auf ein anderes Gerät bringen.
---

# Datenschutz und Sicherung

## Wo die Daten liegen

Alle Eingaben und Stundenpläne liegen in einer einzigen Datei auf Ihrem Gerät. Die App braucht kein Konto, überträgt Ihre Daten nicht ins Internet und funktioniert vollständig offline.

| Betriebssystem | Pfad                                                                                 |
| -------------- | ------------------------------------------------------------------------------------ |
| Windows        | `%APPDATA%\com.sebastianoschwarz.stundenplaner\stundenplaner.db`                     |
| macOS          | `~/Library/Application Support/com.sebastianoschwarz.stundenplaner/stundenplaner.db` |
| Linux          | `~/.config/com.sebastianoschwarz.stundenplaner/stundenplaner.db`                     |

Die Datei ist nicht verschlüsselt. Sie enthält Namen, Arbeitszeiten und gegebenenfalls Gründe für Ermäßigungen Ihres Kollegiums. Das gilt auch für Sicherungen: Bewahren Sie sie entsprechend geschützt auf.

## Die Suche nach Updates

Ab Version 1.2.0 fragt die App beim Start bei GitHub nach der neuesten Version. Das ist die einzige Verbindung, die sie von sich aus aufbaut. Ihre Eingaben werden dabei nicht übertragen, GitHub sieht aber wie bei jedem Seitenaufruf die IP-Adresse.

Unter _Einstellungen_ → _Nach Updates suchen_ können Sie die Suche beim Start abschalten. Ohne Internetverbindung entfällt sie einfach.

## Daten sichern

_Einstellungen_ → _Datenbank exportieren_ speichert alles in einer Datei. Sinnvoll ist das vor jedem Import, vor einem Update von Hand und nach größeren Änderungen.

Vor einem Update über _Installieren und neu starten_ legt die App selbst eine Sicherung an. Sie liegt im Ordner `backups` neben der Datenbank und lässt sich wie jede andere Sicherung einspielen. Die letzten fünf bleiben erhalten.

::: warning Gelöschte Daten
Sicherungen enthalten auch Lehrkräfte, die Sie seitdem gelöscht haben. Müssen Daten endgültig entfernt werden, löschen Sie auch die Dateien im Ordner `backups` und eigene Exporte.
:::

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
