---
description: In fünf Schritten von der leeren App zum fertigen Stundenplan.
---

# Der erste Stundenplan

In fünf Schritten von der leeren App zum fertigen Plan. Die Reihenfolge spart Wege, denn Fächer und Lehrkräfte verweisen auf Klassen.

::: tip Erst einmal ausprobieren?
Mit der [Beispielschule](/example-school) haben Sie in einer Minute eine vollständige Konfiguration und können direkt generieren.
:::

## 1. Klassen anlegen

Unter _Klassen_ → _Neue Klasse_ Bezeichnung und Klassenstufe eintragen, zum Beispiel „3a“ und „Klasse 3“.

Prüfen Sie danach unter _Einstellungen_, wie viele Stunden pro Tag jede Stufe mindestens und höchstens hat. Voreingestellt sind 4 bis 5 Stunden in Klasse 1 und 2 sowie 5 bis 6 Stunden in Klasse 3 und 4.

Mehr dazu: [Klassen und Schultag](/configuration/classes)

## 2. Fächer anlegen

Unter _Fächer_ → _Neues Fach_ den Namen, die Kategorie und die Wochenstunden je Klassenstufe eintragen. Setzen Sie Regeln zunächst nur dort, wo sie wirklich nötig sind, zum Beispiel „Kein Parallelunterricht“ für Sport bei nur einer Turnhalle.

Mehr dazu: [Fächer](/configuration/subjects)

## 3. Lehrkräfte anlegen

Unter _Lehrkräfte_ → _Neue Lehrkraft_ Name, Kürzel und Wochenstunden eintragen, dazu freie Tage und die erlaubten Fächer. Kreuzen Sie bei der Klassenleitung die Fächer zusammen mit ihrer Klasse an: Damit legen Sie fest, was sie in der eigenen Klasse unterrichtet.

Mehr dazu: [Lehrkräfte](/configuration/teachers) und [LiV](/configuration/trainees)

::: details Reicht die Stundenzahl?
Die Wochenstunden der Lehrkräfte (abzüglich Ermäßigung) müssen zusammen mindestens so hoch sein wie der Bedarf aller Klassen. Parallele Fächer wie Religion und Philosophie zählen dabei beide, eine gemeinsame Stunde mehrerer Klassen nur einmal. Was darüber hinausgeht, wird zur Doppelbesetzung.
:::

## 4. Stundenplan generieren

Unter _Stundenplan_ das Schuljahr prüfen und auf _Stundenplan generieren_ klicken. Die Beispielschule mit acht Klassen braucht dafür wenige Sekunden.

![Fertiger Stundenplan der Klasse 1a mit Doppelbesetzungen in Grün](/images/timetable.webp){.window}

## 5. Prüfen und ausgeben

Erscheint über dem Plan ein gelber Kasten, konnte die App nicht alles einhalten. Was die Meldungen bedeuten und was hilft, steht unter [Warnungen](/timetable/warnings).

Passt der Plan, geben Sie ihn als [Excel oder PDF](/timetable/export) aus.
