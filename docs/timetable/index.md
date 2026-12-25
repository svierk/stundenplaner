---
description: Stundenpläne generieren, ansehen, von Hand ändern, verwalten und weitergeben.
---

# Erstellen und bearbeiten

## Generieren

Unter _Stundenplan_ tragen Sie das Schuljahr ein und klicken auf _Stundenplan generieren_. Das Schuljahr dient nur der Beschriftung.

Die App speichert jeden Plan. Sie können also mehrmals generieren und die Ergebnisse vergleichen: Weil der Zufall mitspielt, sieht jeder Plan etwas anders aus. Wie er entsteht, steht im [Regelwerk](/scheduling-rules#so-entsteht-der-plan).

::: info Wenn es länger dauert
Findet die App keinen Plan ohne Warnungen, probiert sie viele weitere Möglichkeiten. Das Fenster reagiert in dieser Zeit nicht. Bitte warten Sie, bis der Plan erscheint.
:::

## Ansehen

![Stundenplan der Klasse 1a](/images/timetable.webp){.window}

Oben links wechseln Sie zwischen _Klassen_ und _Lehrkräfte_, daneben wählen Sie einen einzelnen Plan aus. Zeigen Sie mit der Maus auf eine Stunde, erscheinen die Einzelheiten.

| Darstellung     | Im Klassenplan                                           | Im Plan einer Lehrkraft                |
| --------------- | -------------------------------------------------------- | -------------------------------------- |
| Blau            | eine Lehrkraft                                           | eigener Unterricht                     |
| Grün            | mit zweiter Lehrkraft                                    | zweite Lehrkraft im Unterricht anderer |
| „+ KEL“         | KEL ist zweite Lehrkraft                                 | KEL kommt als zweite Lehrkraft dazu    |
| „bei KEL“       | –                                                        | der Unterricht gehört KEL              |
| Geteilte Kachel | zwei Fächer gleichzeitig, z. B. Religion und Philosophie | –                                      |
| (M), (H), (A)   | Begleitung einer LiV, Hospitation, Anleitung             | ebenso                                 |

## Stunden tauschen

Im Klassenplan ziehen Sie eine Stunde mit der Maus auf eine andere. Beim Ziehen sind die Stunden umrandet, mit denen ein Tausch möglich ist.

![Beim Ziehen einer Mathematikstunde sind die möglichen Ziele blau umrandet](/images/timetable-swap.webp){.window}

Getauscht werden kann nur

- innerhalb einer Klasse,
- zwischen zwei Stunden **derselben Lehrkraft**,
- wenn in beiden Stunden nur ein Fach liegt,
- wenn erlaubte Tage und Stunden, Parallelunterricht, „Keine Doppelstunden“ und „Nicht mehrfach am gleichen Tag“ eingehalten bleiben.

::: warning Nach dem Tauschen prüfen
Eine zweite Lehrkraft bleibt in ihrer Zeit und ist danach im anderen Fach dabei. Prüfen Sie das besonders bei Stunden mit einer LiV. „Muss Randstunde sein“ prüft die App beim Tauschen nicht, und die Warnungen über dem Plan ändern sich nicht mit.
:::

## Verwalten

Der Knopf rechts neben der Auswahl der Stundenpläne öffnet die Verwaltung. Dort können Sie Pläne umbenennen, weitergeben und mehrere auf einmal löschen.

![Fenster „Stundenpläne verwalten“](/images/timetable-manage.webp){.form}

## An ein anderes Gerät weitergeben

1. In der Verwaltung beim gewünschten Plan auf das Symbol zum Weitergeben klicken. Es entsteht eine Datei mit der Endung `.stundenplan`.
2. Auf dem anderen Gerät unter _Stundenplan_ auf das Symbol mit dem Pfeil nach oben klicken und die Datei auswählen.

Die Datei enthält den Plan mit den beteiligten Klassen, Fächern und Lehrkräften. Beim Import zeigt die App, was neu hinzukommt. Vorhandene Einträge bleiben unverändert: Klassen und Fächer erkennt sie am Namen, Lehrkräfte am Kürzel.

Den gesamten Datenbestand übertragen Sie über die [Datenbank](/data#auf-ein-anderes-gerat-umziehen).
