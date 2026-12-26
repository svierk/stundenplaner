---
description: Klassen anlegen und die Zahl der Stunden pro Tag festlegen.
---

# Klassen und Schultag

## Klassen

Unter _Klassen_ legen Sie jede Klasse mit Bezeichnung und Stufe an. Die Bezeichnung muss eindeutig sein.

![Liste der Klassen mit Klassenleitung und Stufe](/images/classes.webp){.window}

Die Spalte _Klassenleitung_ füllt sich über die [Lehrkräfte](/configuration/teachers#kann-klassenleitung-sein). Eine Klasse kann mehrere Klassenleitungen haben.

### Klassenstufe

<span class="strictness always">Wird immer eingehalten</span>

Die Stufe bestimmt, welche Fächer die Klasse mit wie vielen Wochenstunden hat und wie lang ihr Schultag ist. Einzelne Ausnahmen legen Sie beim Fach unter [Findet nicht statt in](/configuration/subjects#findet-nicht-statt-in) fest.

### Freistunden erlauben

<span class="strictness rule">Feste Regel</span>

Ohne diese Einstellung liegt der Unterricht der Klasse jeden Tag lückenlos. Mit ihr darf der Plan Lücken zwischen zwei Stunden haben. Für Grundschulklassen bleibt sie in der Regel aus.

## Schultag

### Unterrichtsstunden pro Klassenstufe

<span class="strictness rule">Feste Regel</span>

Unter _Einstellungen_ steht für jede Stufe, wie viele Stunden ein Schultag mindestens und höchstens hat. Klicken Sie nach einer Änderung auf _Speichern_.

![Einstellungen mit den Stunden pro Tag je Klassenstufe](/images/settings.webp){.window}

| Klassenstufe | Mindestens (voreingestellt) | Höchstens (voreingestellt) |
| ------------ | --------------------------- | -------------------------- |
| 1 und 2      | 4                           | 5                          |
| 3 und 4      | 5                           | 6                          |

- **Die Höchstzahl** wird nie überschritten. AGs zählen mit.
- **Die Mindestzahl** gilt für jedes Kind. AGs zählen deshalb nicht dazu. Religion und Philosophie zählen nur, soweit am selben Tag jedes Kind eines der beiden Fächer hat.

::: tip Passt die Wochenstundenzahl?
Eine Klasse mit mindestens 5 Stunden pro Tag braucht mindestens 25 Wochenstunden ohne AGs. Parallele Fächer wie Religion und Philosophie zählen dabei einmal. Hat sie weniger, erscheint bei jedem Plan eine Warnung.
:::
