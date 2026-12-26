---
description: Eine erfundene Grundschule mit acht Klassen zum Ausprobieren der App.
---

<script setup>
import { withBase } from "vitepress";
</script>

# Beispielschule

Eine erfundene zweizügige Grundschule mit acht Klassen, zwölf Fächern und zwölf Lehrkräften. Alle Bilder dieser Dokumentation zeigen sie. Sie können sie in die App laden, um Einstellungen auszuprobieren.

## In die App laden

1. <a :href="withBase('/downloads/example-school.stundenplan')" download="Beispielschule.stundenplan">Beispielschule herunterladen</a>
2. In der App unter _Stundenplan_ auf das Symbol mit dem Pfeil nach oben neben „Vorhandene Stundenpläne“ klicken und die Datei auswählen.
3. Die angezeigten neuen Klassen, Fächer und Lehrkräfte bestätigen.

Danach ist ein fertiger Plan geöffnet, und mit _Stundenplan generieren_ entsteht ein neuer.

::: warning Nicht in Ihre echten Daten importieren
Der Import ergänzt vorhandene Daten um die Klassen, Fächer und Lehrkräfte der Beispielschule. Sichern Sie echte Daten vorher unter _Einstellungen_ → _Datenbank exportieren_. Mit dieser Sicherung stellen Sie danach den alten Stand wieder her.
:::

## Wochenstunden

| Fach           | Klasse 1 | Klasse 2 | Klasse 3 | Klasse 4 |
| -------------- | -------- | -------- | -------- | -------- |
| Deutsch        | 7        | 7        | 6        | 6        |
| Mathematik     | 5        | 5        | 5        | 5        |
| Sachunterricht | 3        | 3        | 4        | 4        |
| Englisch       | –        | –        | 2        | 2        |
| Kunst          | 2        | 2        | 2        | 2        |
| Musik          | 1        | 1        | 2        | 2        |
| Sport          | 2        | 2        | 3        | 3        |
| Religion       | 2        | 2        | 2        | 2        |
| Philosophie    | 2        | 2        | 2        | 2        |
| Förderung      | 1        | –        | –        | –        |
| Chor-AG        | –        | –        | 1        | –        |
| Schach-AG      | –        | –        | –        | 1        |

## Regeln der Fächer

| Situation in der Schule                                       | Einstellung in der App                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Es gibt nur eine Turnhalle                                    | Sport: „Kein Parallelunterricht“ und „Nicht mehrfach am gleichen Tag“                   |
| Kinder besuchen entweder Religion oder Philosophie            | Philosophie: „Findet parallel statt“ zu Religion                                        |
| Kunst braucht Zeit zum Auf- und Abbauen                       | Kunst: „Doppelstunde bevorzugt“ in Klasse 3 und 4                                       |
| Einige Kinder der 1a und 1b verlassen Deutsch für Förderung   | Förderung: gemeinsamer Unterricht von 1a und 1b, parallel zu Deutsch                    |
| Chor für die dritten Klassen                                  | Chor-AG: Kategorie „AG“, gemeinsamer Unterricht von 3a und 3b                           |
| Schach am Freitag nach dem Unterricht                         | Schach-AG: Kategorie „AG“, nur Freitag, nur 6. Stunde, gemeinsamer Unterricht 4a und 4b |
| Zweite Lehrkräfte sollen vor allem in die großen Fächer gehen | Religion, Philosophie, Förderung und AGs: „Doppelbesetzung nur nachrangig“              |

## Lehrkräfte

Acht Klassenleitungen unterrichten Deutsch, Mathematik, Sachunterricht und Kunst in der eigenen Klasse. Dazu kommen drei Fachlehrkräfte für Religion, Sport sowie Musik und Philosophie.

- **Julia Hoffmann** (HOF) kommt erst zur 2. Stunde: „Hat freie Stunden“, 1. Stunde.
- **Claudia Neumann** (NEU) arbeitet montags bis donnerstags: „Hat freien Tag“, Freitag.
- **Stefan Brandt** (BRA) hat 5 Ermäßigungsstunden als Konrektor.
- **Nele Sommer** (SOM) ist LiV mit den Ausbildungsfächern Mathematik und Sachunterricht in der 2b.
