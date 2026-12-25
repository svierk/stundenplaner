---
description: Alle Regeln, nach denen die App den Stundenplan erstellt, und wie sie dabei vorgeht.
---

# Regelwerk

Nach diesen Regeln erstellt die App den Stundenplan. Manche gelten immer, andere stellen Sie in der [Konfiguration](/configuration/) selbst ein.

**Möglichst** bedeutet: ein Wunsch, für den es keine Warnung gibt. Alle anderen Regeln hält die App ein oder [meldet](/timetable/warnings), wo es nicht gelingt.

## Klassen

Einstellungen: [Klassen und Schultag](/configuration/classes)

- Für jede Klassenstufe gilt eine Mindest- und eine Höchstzahl an Stunden pro Tag. AGs zählen nicht zur Mindestzahl, aber zur Höchstzahl.
- Die Mindestzahl gilt für jedes Kind. Liegen Religion und Philosophie nicht gleichzeitig, hat ein Teil der Klasse in einer dieser Stunden keinen Unterricht. Solche Stunden zählen deshalb nur, soweit am selben Tag jedes Kind eine davon hat.
- Klassen haben keine Freistunden, außer es ist für die Klasse ausdrücklich erlaubt.
- Jede Klasse beginnt möglichst höchstens zweimal pro Woche erst zur 2. Stunde und möglichst nie später.

## Fächer

Einstellungen: [Fächer](/configuration/subjects)

- Ein Fach liegt höchstens zweimal direkt hintereinander.
- Hat eine Klasse dasselbe Fach zweimal am Tag, liegen die Stunden möglichst als Doppelstunde direkt hintereinander. Das gilt auch, wenn zwei Lehrkräfte sie unterrichten, zum Beispiel eine LiV und die Klassenleitung.
- Je Fach lässt sich zusätzlich festlegen:
  - erlaubte Wochentage und Stunden
  - keine Doppelstunden
  - nicht mehrfach am selben Tag
  - nur in einer Randstunde, also am Anfang oder Ende des Schultags
  - nicht gleichzeitig in mehreren Klassen oder nicht gleichzeitig mit bestimmten anderen Fächern
  - gleichzeitig mit einem Partnerfach; andere Fächer liegen in einer Klasse nie gleichzeitig
  - gemeinsamer Unterricht mehrerer Klassen; alle übrigen Klassen mit diesem Fach haben eigene Stunden
  - Doppelbesetzung nur nachrangig
  - je Klassenstufe: Doppelstunde bevorzugt (ein Wunsch, keine Pflicht)
- AGs liegen in einer Randstunde, außer Tag und Stunde sind fest vorgegeben.

## Lehrkräfte

Einstellungen: [Lehrkräfte](/configuration/teachers)

- Wochenstunden (abzüglich Ermäßigungsstunden), freie Tage, gesperrte Stunden und nicht erlaubte Fächer werden immer eingehalten.
- Für jedes Fach einer Klasse wird in dieser Reihenfolge gesucht:
  1. Lehrkräfte, die für das Fach in dieser Klasse vorgesehen sind
  2. Lehrkräfte, die das Fach allgemein unterrichten
  3. als Notlösung alle, denen das Fach nicht verboten ist
- Alle Stunden eines Fachs in einer Klasse gibt möglichst dieselbe Lehrkraft.
- Freistunden der Lehrkräfte werden möglichst vermieden, auch bei der Verteilung der Doppelbesetzungen, und Hauptfächer möglichst gleichmäßig verteilt.
- Lehrkräfte mit mindestens 21 Wochenstunden (abzüglich Ermäßigungsstunden) haben an jedem Arbeitstag möglichst mindestens 4 Stunden. Doppelbesetzungen zählen mit. Sind an einem Tag weniger als 4 Stunden für die Lehrkraft offen, gelten entsprechend weniger.
- Mehr als zwei Stunden desselben Fachs an einem Tag werden für die Klassen möglichst vermieden.

## Doppelbesetzung

- Hat eine Lehrkraft nach der Planung noch Stunden übrig, wird sie als zweite Lehrkraft eingesetzt, sofern sie verfügbar ist und das Fach unterrichten darf.
- Zuerst kommen alle Fächer ohne Einschränkung an die Reihe.
- Bevorzugt werden Stunden, die eine Freistunde der Lehrkraft füllen oder direkt an ihren Unterricht anschließen, sowie Tage, an denen eine Lehrkraft mit mindestens 21 Wochenstunden noch keine 4 Stunden hat.
- Fächer mit „Doppelbesetzung nur nachrangig" werden erst doppelt besetzt, wenn die übrigen Stunden der Lehrkraft in keinem anderen Fach mehr unterzubringen sind.

## Lehrkräfte im Vorbereitungsdienst (LiV)

Einstellungen: [LiV](/configuration/trainees)

- LiV unterrichten eigenverantwortlich nur ihre Ausbildungsfächer in den festgelegten Klassen.
- Je Ausbildungsfach begleitet die Ausbildungslehrkraft eine dieser Stunden.
- Dazu kommen Hospitationen und Unterricht unter Anleitung im eingestellten Umfang.
- Je Ausbildungsfach lässt sich festlegen, bei welchen Lehrkräften die LiV hospitiert. Ohne Auswahl kommt jede Lehrkraft infrage, die das Fach unterrichtet.
- Diese Stunden werden vor den übrigen Doppelbesetzungen vergeben.

## So entsteht der Plan

1. Stunden, die zusammengehören, werden zu Paketen verbunden, zum Beispiel Religion mit Philosophie oder eine gemeinsame Förderstunde mit den Deutschstunden der beteiligten Klassen. Die begleiteten Stunden, Hospitationen und Anleitungen der LiV werden von Anfang an mitgeplant.
2. Aus einem groben Startplan entsteht durch viele kleine Änderungen Schritt für Schritt ein besserer: Stunden verschieben, Stunden tauschen, Lehrkräfte wechseln. Verletzte Regeln wiegen dabei immer schwerer als Wünsche wie wenige Freistunden für Lehrkräfte.
3. Bleiben nach zwei Durchläufen Warnungen übrig, probiert die App zusätzlich bis zu 1000 zufällige Reihenfolgen und nimmt den besten Plan.
4. Zum Schluss werden übrige Stunden der Lehrkräfte als Doppelbesetzung verteilt.

## Wenn nicht alles gleichzeitig möglich ist

Was die App nicht einhalten kann, steht als Warnung am Stundenplan. Am schwersten wiegen:

1. nicht eingeplante Stunden, verletzte Klassen- und Fachregeln sowie zu kurze Schultage (je fehlender Stunde)
2. fehlende LiV-Stunden
3. Partnerfächer, die nicht gleichzeitig liegen

Nicht gemeldet wird, wenn ein gemeinsam unterrichtetes Fach wie eine Förderstunde nicht gleichzeitig mit seinem Partnerfach liegt.
