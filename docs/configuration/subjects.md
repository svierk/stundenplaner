---
description: Alle Einstellungen eines Fachs und ihre Wirkung auf den Stundenplan.
---

# Fächer

Unter _Fächer_ legen Sie fest, was in welcher Klassenstufe wie oft unterrichtet wird und welche Regeln dabei gelten.

![Liste der Fächer mit Klassenstufen und Kategorie](/images/subjects.webp){.window}

## Grundangaben

### Kategorie

<span class="strictness rule">Feste Regel</span>

| Kategorie     | Wirkung                                                                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hauptfach** | Die App verteilt Hauptfächer möglichst gleichmäßig auf die Lehrkräfte, weil sie mehr Vorbereitung brauchen.                                                                                  |
| **Nebenfach** | Keine Besonderheit.                                                                                                                                                                          |
| **AG**        | Liegt am Anfang oder Ende des Schultags und zählt nicht zur [Mindestzahl](/configuration/classes#unterrichtsstunden-pro-klassenstufe) an Stunden pro Tag, weil nicht alle Kinder teilnehmen. |

### Klassenstufen & Wochenstunden

<span class="strictness rule">Feste Regel</span>

So viele Stunden plant die App pro Woche für jede Klasse der Stufe. Stufen ohne Häkchen oder mit 0 Stunden haben das Fach nicht.

In der Spalte _Kategorie_ kann eine Stufe von der Kategorie des Fachs abweichen. So ist Englisch zum Beispiel in Klasse 3 und 4 ein Nebenfach, in Klasse 1 und 2 aber eine AG. „Standard“ übernimmt die Kategorie des Fachs.

Alle Stunden eines Fachs in einer Klasse gibt möglichst dieselbe Lehrkraft.

### Doppelstunde bevorzugt

<span class="strictness wish">Wunsch</span>

Die Stunden des Fachs liegen in dieser Stufe möglichst zu zweit direkt hintereinander, zum Beispiel für Kunst. Die Auswahl ist gesperrt, solange „Keine Doppelstunden“ oder „Nicht mehrfach am gleichen Tag“ angekreuzt ist.

Auch ohne diese Einstellung gilt: Hat eine Klasse ein Fach zweimal am selben Tag, legt die App die Stunden möglichst nebeneinander. Mit der Einstellung sorgt sie zusätzlich dafür, dass möglichst keine Stunde des Fachs allein liegt.

## Zeiten

### Erlaubte Wochentage

<span class="strictness always">Wird immer eingehalten</span>

Das Fach liegt nur an den angekreuzten Tagen. Ist kein Tag angekreuzt, gilt das wie „alle Tage“.

### Erlaubte Unterrichtsstunden

<span class="strictness always">Wird immer eingehalten</span>

Das Fach liegt nur in den angekreuzten Stunden. Ohne Auswahl ist jede Stunde erlaubt.

- Stunden oberhalb der Höchstzahl einer Stufe bleiben ungenutzt: Ist nur die 6. Stunde erlaubt und die Klasse hat höchstens 5 Stunden am Tag, lässt sich das Fach nicht einplanen.
- Hat eine AG sowohl eingeschränkte Tage als auch eingeschränkte Stunden, gilt diese Vorgabe anstelle der Randstunde.

::: tip
Rechnen Sie nach, ob die Auswahl reicht: Ein Fach mit 3 Wochenstunden, das höchstens einmal am Tag liegen darf, braucht mindestens drei erlaubte Tage.
:::

## Einschränkungen

![Formular für das Fach Sport](/images/subject-form.webp){.form}

### Keine Doppelstunden

<span class="strictness rule">Feste Regel</span>

Zwei Stunden des Fachs liegen in einer Klasse nie direkt hintereinander. Zweimal am selben Tag ist weiterhin möglich, wenn anderer Unterricht dazwischen liegt.

### Doppelbesetzung nur nachrangig

<span class="strictness wish">Wunsch</span>

Lehrkräfte mit übrigen Stunden kommen als zweite Lehrkraft in den Unterricht anderer. Fächer mit dieser Einstellung sind dabei zuletzt an der Reihe: erst, wenn die Stunden in keinem anderen Fach mehr unterzubringen sind.

Ganz ausgeschlossen ist eine Doppelbesetzung damit nicht. Begleitung, Hospitation und Anleitung einer [LiV](/configuration/trainees) finden unabhängig davon statt.

### Nicht mehrfach am gleichen Tag

<span class="strictness rule">Feste Regel</span>

Jede Klasse hat das Fach höchstens einmal am Tag. Typisch für Sport oder Englisch. Doppelstunden sind damit ebenfalls ausgeschlossen.

### Muss Randstunde sein

<span class="strictness rule">Feste Regel</span>

Das Fach liegt in der ersten oder letzten Stunde, die die Klasse an diesem Tag hat. Sinnvoll, wenn ein Teil der Kinder das Fach nicht besucht und später kommen oder früher gehen kann. Für AGs gilt das automatisch.

### Kein Parallelunterricht (klassenübergreifend)

<span class="strictness rule">Feste Regel</span>

Das Fach findet nie in zwei Klassen gleichzeitig statt. Typisch, wenn es einen Raum nur einmal gibt, etwa die Turnhalle.

Ist die Einstellung aktiv, können Sie unter _Auch nicht parallel zu_ weitere Fächer ausschließen, die denselben Raum brauchen. Das gilt automatisch in beide Richtungen.

Klassen, die [gemeinsam unterrichtet](#gemeinsamer-unterricht-mehrerer-klassen) werden, zählen als eine Klasse.

::: tip
Bei fünf Tagen mit je sechs Stunden passen höchstens 30 Stunden eines solchen Fachs in die Woche. Zählen Sie die Stunden aller Klassen zusammen.
:::

## Klassen

### Findet nicht statt in

<span class="strictness always">Wird immer eingehalten</span>

Nimmt einzelne Klassen aus, obwohl ihre Stufe Wochenstunden für das Fach hat. Beispiel: Alle vierten Klassen haben eine zusätzliche Förderstunde, nur die 4c nicht.

## Parallelunterricht

Die beiden Einstellungen klingen ähnlich, lösen aber verschiedene Aufgaben:

|                    | Gemeinsamer Unterricht                        | Partnerfächer                                     |
| ------------------ | --------------------------------------------- | ------------------------------------------------- |
| **Worum geht es?** | **Mehrere Klassen** haben zusammen Unterricht | **Eine Klasse** teilt sich auf mehrere Fächer auf |
| **Lehrkräfte**     | eine für alle Klassen                         | eine je Fach                                      |
| **Beispiel**       | Chor-AG für 3a und 3b                         | Religion und Philosophie                          |

![Formular für das Fach Philosophie, das parallel zu Religion stattfindet](/images/subject-form-partners.webp){.form}

### Gemeinsamer Unterricht mehrerer Klassen

<span class="strictness always">Wird immer eingehalten</span>

In der App: _Wird für folgende Klassen gleichzeitig von derselben Lehrkraft unterrichtet_.

Die angekreuzten Klassen haben das Fach zur selben Zeit bei derselben Lehrkraft. Für sie zählt das als eine Stunde. Klassen, die das Fach ebenfalls haben, aber nicht angekreuzt sind, bekommen eigene Stunden.

### Findet parallel zu folgenden Fächern statt

<span class="strictness rule">Feste Regel</span>

Die Fächer liegen in einer Klasse zur selben Zeit, jedes mit eigener Lehrkraft. Nur so verbundene Fächer dürfen in einer Klasse gleichzeitig liegen. Es genügt, die Verbindung in einem der Fächer anzukreuzen.

Haben die Fächer unterschiedlich viele Stunden, liegen alle Stunden des kleineren Fachs parallel zum größeren.

::: details Beide Einstellungen zusammen: Förderung parallel zu Deutsch
In der [Beispielschule](/example-school) verlassen einige Kinder der 1a und 1b den Deutschunterricht für eine gemeinsame Förderstunde. Dafür hat das Fach „Förderung“ gemeinsamen Unterricht für 1a und 1b **und** das Partnerfach Deutsch. Dann haben beide Klassen zur selben Zeit Deutsch, während die Förderung läuft.

Liegt ein gemeinsames Fach einmal nicht parallel zu seinem Partnerfach, erscheint dafür keine Warnung.
:::
