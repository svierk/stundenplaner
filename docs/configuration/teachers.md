---
description: Alle Einstellungen einer Lehrkraft und ihre Wirkung auf den Stundenplan.
---

# Lehrkräfte

Unter _Lehrkräfte_ steht, wer wie viel, wann und was unterrichtet.

![Liste der Lehrkräfte mit Kürzel, Klasse und Wochenstunden](/images/teachers.webp){.window}

Die Kürzel in der Liste: **KL** steht für „Kann Klassenleitung sein“, **LiV** für eine Lehrkraft im Vorbereitungsdienst. Bei Ermäßigungsstunden steht die verbleibende Stundenzahl in Klammern.

![Formular einer Klassenleitung mit freier 1. Stunde und erlaubten Fächern](/images/teacher-form.webp){.form}

## Grundangaben

### Kürzel

<span class="strictness none">Ohne Einfluss</span>

Steht in den Klassenplänen und Exporten, höchstens fünf Zeichen lang und eindeutig. Beim [Import eines Stundenplans](/timetable/#an-ein-anderes-gerat-weitergeben) erkennt die App Lehrkräfte am Kürzel wieder.

### Stunden pro Woche

<span class="strictness always">Wird immer eingehalten</span>

Mehr Stunden bekommt die Lehrkraft nie. Dazu zählen eigener Unterricht, Doppelbesetzungen und die Begleitung einer LiV.

- **Übrige Stunden** werden nach der Planung zur [Doppelbesetzung](/scheduling-rules#doppelbesetzung).
- **Ab 21 Stunden** (abzüglich Ermäßigung) plant die App an jedem Arbeitstag möglichst mindestens 4 Stunden ein. Das ist ein Wunsch ohne Warnung.

### Kann Klassenleitung sein

<span class="strictness none">Ohne Einfluss</span>

Unter _Eigene Klasse_ ordnen Sie die Lehrkraft einer Klasse zu. Sie steht dann in der Klassenliste und über dem Plan der Klasse.

::: warning Die Klassenleitung allein bringt keine Stunden in der eigenen Klasse
Was die Klassenleitung in ihrer Klasse unterrichtet, legen Sie unter [Erlaubte Fächer](#erlaubte-facher) fest: das Fach ankreuzen und darunter die eigene Klasse.
:::

### Hat Ermäßigungsstunden

<span class="strictness always">Wird immer eingehalten</span>

Stunden, die nicht unterrichtet werden, etwa für Schulleitung oder Beratung. Die App zieht sie von den Wochenstunden ab. Der Grund ist freiwillig, erscheint nur in der Liste der Lehrkräfte und wird beim Weitergeben eines Stundenplans entfernt.

## Freie Zeiten

### Hat freien Tag

<span class="strictness always">Wird immer eingehalten</span>

An den angekreuzten Tagen wird die Lehrkraft nicht eingeplant, auch nicht zur Doppelbesetzung. Mehrere Tage sind möglich.

### Hat freie Stunden

<span class="strictness always">Wird immer eingehalten</span>

In den angekreuzten Stunden wird die Lehrkraft an **keinem** Wochentag eingeplant. Beispiel: Wer erst zur 2. Stunde kommen kann, kreuzt die 1. Stunde an. Eine einzelne Stunde an einem bestimmten Tag lässt sich nicht sperren.

## Fächer

### Erlaubte Fächer

<span class="strictness wish">Wunsch</span>

Diese Auswahl entscheidet, wer ein Fach in einer Klasse bekommt. Die App sucht in dieser Reihenfolge:

1. **Fach und Klasse angekreuzt:** Die Lehrkraft ist für genau diese Klasse vorgesehen.
2. **Nur das Fach angekreuzt:** Die Lehrkraft unterrichtet es in beliebigen Klassen.
3. **Notlösung:** Alle, denen das Fach nicht verboten ist. Dazu gehören auch Lehrkräfte, die das Fach nur für andere Klassen angekreuzt haben.

::: warning „Nicht angekreuzt“ heißt nicht „verboten“
Ein Fach, das weder erlaubt noch verboten ist, kann die Lehrkraft als Notlösung oder in Doppelbesetzung trotzdem bekommen. Soll das nie passieren, tragen Sie es unter „Nicht erlaubte Fächer“ ein.
:::

### Nicht erlaubte Fächer

<span class="strictness always">Wird immer eingehalten</span>

In diesen Fächern wird die Lehrkraft nie eingesetzt, weder allein noch als zweite Lehrkraft. Typisch sind Religion und Sport, wenn die Lehrerlaubnis fehlt.

## Lehrkraft im Vorbereitungsdienst

Mit dem Häkchen _Lehrkraft im Vorbereitungsdienst (LiV)_ gelten andere Regeln. Statt erlaubter Fächer tragen Sie die beiden Ausbildungsfächer ein: [LiV](/configuration/trainees)
