---
description: Was die Warnungen über dem Stundenplan bedeuten und was dagegen hilft.
---

# Warnungen

Kann die App nicht alles einhalten, steht über dem Plan ein gelber Kasten. Ein Klick zeigt die einzelnen Meldungen.

![Stundenplan mit einer Warnung: Klasse 3a hat donnerstags nur 4 Stunden](/images/timetable-warnings.webp){.window}

## Zuerst: noch einmal generieren

Bei wenigen Warnungen lohnt ein zweiter Versuch, denn jeder Plan entsteht neu. Kommt dieselbe Meldung immer wieder, liegt es meist an der Konfiguration.

## Stunden fehlen

Die Meldung beginnt mit „Klasse …, Fach …: … Stunde(n) nicht einplanbar“. Danach steht der Grund:

| Grund                                                       | Was hilft                                                                                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keine Lehrkraft für dieses Fach konfiguriert                | Das Fach ist allen Lehrkräften verboten. Mindestens einer Lehrkraft erlauben.                                                                          |
| Lehrkraft-Kapazität erschöpft                               | Die genannten Lehrkräfte haben keine Stunden mehr. Weiteren Lehrkräften das Fach erlauben oder Wochenstunden prüfen.                                   |
| Keine erlaubten Wochentage mehr verfügbar                   | Die erlaubten Tage sind voll. Weitere Tage erlauben oder die [Höchstzahl](/configuration/classes#unterrichtsstunden-pro-klassenstufe) pro Tag erhöhen. |
| Kein Wochentag hat genug Pflicht-Stunden für AG-Platzierung | Eine AG liegt nur an Tagen, die auch ohne sie die Mindestzahl erreichen. Der Klasse fehlen Stunden, oder die Mindestzahl ist zu hoch.                  |
| Alle erlaubten Unterrichtsstunden … sind bereits belegt     | Beim Fach weitere Stunden oder Tage erlauben.                                                                                                          |
| Lehrkraft … zur selben Zeit in einer anderen Klasse         | Das Fach auf mehr Lehrkräfte verteilen oder freie Tage und freie Stunden prüfen.                                                                       |
| … freie Slots durch Parallelunterricht blockiert            | „Kein Parallelunterricht“ lässt keine freie Zeit übrig. Mehr Zeiten erlauben oder die Regel lockern.                                                   |

## Der Schultag ist zu kurz

> Klasse „3a“, Donnerstag: nur 4 Stunde(n) geplant — Minimum für Klassenstufe 3 ist 5.

Die Klasse hat zu wenige Wochenstunden für die Mindestzahl, oder sie ließen sich nicht passend verteilen. Rechnen Sie nach: Mindestzahl mal fünf Tage. AGs zählen nicht mit, parallele Fächer nur einmal.

Steht „für alle Kinder“ dabei, liegen Fächer wie Religion und Philosophie so, dass ein Teil der Kinder an diesem Tag zu wenig Unterricht hat.

## Eine Regel ist verletzt

| Meldung                                              | Zugehörige Einstellung                                                                                                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Freistunde im Tagesablauf                            | [Freistunden erlauben](/configuration/classes#freistunden-erlauben)                                                                                              |
| findet parallel in mehreren Klassen statt            | [Kein Parallelunterricht](/configuration/subjects#kein-parallelunterricht-klassenubergreifend)                                                                   |
| dürfen nicht parallel stattfinden                    | „Auch nicht parallel zu“ beim selben Punkt                                                                                                                       |
| konnten nicht parallel eingeplant werden             | [Findet parallel zu folgenden Fächern statt](/configuration/subjects#findet-parallel-zu-folgenden-fachern-statt)                                                 |
| mehrfach am selben Tag bzw. als Doppelstunde geplant | [Nicht mehrfach am gleichen Tag](/configuration/subjects#nicht-mehrfach-am-gleichen-tag) oder [Keine Doppelstunden](/configuration/subjects#keine-doppelstunden) |
| mehr als zwei Stunden hintereinander                 | gilt [immer](/scheduling-rules#facher), ohne Einstellung                                                                                                         |
| liegt nicht in einer Randstunde                      | [Muss Randstunde sein](/configuration/subjects#muss-randstunde-sein) oder Kategorie AG                                                                           |

## Stunden einer LiV fehlen

| Meldung                                                     | Was hilft                                                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| EU-Stunde(n) übersteigen den Bedarf der gewählten Klasse(n) | Weitere EU-Klasse wählen oder weniger EU-Stunden eintragen.                                              |
| begleitete EU-Stunde … konnte nicht eingeplant werden       | Die Ausbildungslehrkraft hat keine Stunde übrig oder ist nie gleichzeitig frei.                          |
| nur … Stunde(n) Unterricht unter Anleitung eingeplant       | Die Ausbildungslehrkraft unterrichtet das Fach zu selten selbst. Ihr das Fach mit einer Klasse zuweisen. |
| nur … Hospitationsstunde(n) … eingeplant                    | Bei „Hospitation bei“ mehr Lehrkräfte auswählen oder die Auswahl leeren.                                 |
| keine Ausbildungslehrkraft konfiguriert                     | Die Lehrkraft wurde gelöscht. Im Formular der LiV eine neue auswählen.                                   |
