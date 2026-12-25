/** How strictly the generation follows a setting. */
export type Strictness = "always" | "rule" | "wish" | "none";

export const STRICTNESS_LABEL: Record<Strictness, string> = {
  always: "Wird immer eingehalten",
  rule: "Feste Regel – ist sie nicht erfüllbar, erscheint eine Warnung",
  wish: "Wunsch – wird möglichst erfüllt, ohne Warnung",
  none: "Ohne Einfluss auf die Planung",
};

export interface SettingHelpText {
  title: string;
  /** What the setting changes in the generated timetable. */
  text: string;
  strictness: Strictness;
}

/**
 * Explains the effect of every setting on the generated timetable. The documentation in
 * docs/configuration describes the same settings in detail, under the same titles.
 */
export const SETTING_HELP = {
  // ── Subjects ────────────────────────────────────────────────────────────────
  subjectCategory: {
    title: "Kategorie",
    text: "Hauptfächer werden möglichst gleichmäßig auf die Lehrkräfte verteilt. AGs liegen am Anfang oder Ende des Schultags und zählen nicht zur Mindestzahl an Stunden pro Tag.",
    strictness: "rule",
  },
  subjectHours: {
    title: "Klassenstufen & Wochenstunden",
    text: "So viele Stunden pro Woche werden für jede Klasse der Stufe eingeplant. Ist eine Stufe nicht aktiv oder stehen dort 0 Stunden, findet das Fach in ihr nicht statt. Die Kategorie lässt sich je Stufe ändern, zum Beispiel für Englisch als AG in Klasse 1.",
    strictness: "rule",
  },
  subjectPreferDouble: {
    title: "Doppelstunde bevorzugt",
    text: "Die Stunden des Fachs liegen in dieser Stufe möglichst zu zweit direkt hintereinander. Nicht möglich zusammen mit „Keine Doppelstunden“ oder „Nicht mehrfach am gleichen Tag“.",
    strictness: "wish",
  },
  subjectDays: {
    title: "Erlaubte Wochentage",
    text: "Das Fach liegt nur an den ausgewählten Tagen. Je weniger Tage erlaubt sind, desto schwieriger wird die Planung: Stunden, die nicht unterkommen, erscheinen als Warnung.",
    strictness: "always",
  },
  subjectSlots: {
    title: "Erlaubte Unterrichtsstunden",
    text: "Das Fach liegt nur in den ausgewählten Stunden, ohne Auswahl in jeder. Bei einer AG, für die Tag und Stunde festgelegt sind, gilt diese Vorgabe statt der Randstunde.",
    strictness: "always",
  },
  subjectNoDoublePeriods: {
    title: "Keine Doppelstunden",
    text: "Zwei Stunden des Fachs liegen in einer Klasse nie direkt hintereinander. Zweimal am selben Tag bleibt möglich, wenn anderer Unterricht dazwischen liegt.",
    strictness: "rule",
  },
  subjectSecondaryDoubleStaffing: {
    title: "Doppelbesetzung nur nachrangig",
    text: "Eine zweite Lehrkraft kommt erst dann in dieses Fach, wenn ihre übrigen Stunden in keinem anderen Fach mehr unterzubringen sind. Die Begleitung einer LiV ist davon nicht betroffen.",
    strictness: "wish",
  },
  subjectNoRepeat: {
    title: "Nicht mehrfach am gleichen Tag",
    text: "Jede Klasse hat das Fach höchstens einmal am Tag, zum Beispiel Sport. Doppelstunden sind damit ebenfalls ausgeschlossen.",
    strictness: "rule",
  },
  subjectBoundary: {
    title: "Muss Randstunde sein",
    text: "Das Fach liegt immer in der ersten oder letzten Stunde des Schultags der Klasse. Sinnvoll, wenn nicht alle Kinder teilnehmen. Für AGs gilt das auch ohne diese Einstellung.",
    strictness: "rule",
  },
  subjectNoParallel: {
    title: "Kein Parallelunterricht (klassenübergreifend)",
    text: "Das Fach findet nie in zwei Klassen gleichzeitig statt, zum Beispiel weil es nur eine Turnhalle gibt. Klassen mit gemeinsamem Unterricht zählen dabei als eine. Zusätzlich lassen sich andere Fächer auswählen, die ebenfalls nicht gleichzeitig liegen dürfen.",
    strictness: "rule",
  },
  subjectExcludedClasses: {
    title: "Findet nicht statt in",
    text: "Für die ausgewählten Klassen wird das Fach nicht eingeplant, auch wenn ihre Stufe Wochenstunden dafür hat.",
    strictness: "always",
  },
  subjectCoupledClasses: {
    title: "Gemeinsamer Unterricht mehrerer Klassen",
    text: "Die ausgewählten Klassen haben das Fach zur selben Zeit bei derselben Lehrkraft. Für sie zählt das als eine Stunde. Alle übrigen Klassen mit diesem Fach haben eigene Stunden.",
    strictness: "always",
  },
  subjectPartners: {
    title: "Findet parallel zu folgenden Fächern statt",
    text: "Eine Klasse teilt sich zur selben Zeit auf die Fächer auf, zum Beispiel Religion und Philosophie, jeweils mit eigener Lehrkraft. Nur so verbundene Fächer liegen in einer Klasse gleichzeitig. Die Verbindung gilt automatisch in beiden Fächern.",
    strictness: "rule",
  },

  // ── Teachers ────────────────────────────────────────────────────────────────
  teacherHours: {
    title: "Stunden pro Woche",
    text: "Obergrenze für den gesamten Einsatz der Lehrkraft. Was nach der Planung übrig bleibt, wird zur Doppelbesetzung. Ab 21 Stunden (abzüglich Ermäßigung) sind möglichst mindestens 4 Stunden an jedem Arbeitstag vorgesehen.",
    strictness: "always",
  },
  teacherAbbreviation: {
    title: "Kürzel",
    text: "Steht in den Klassenplänen und Exporten und muss eindeutig sein. Beim Import eines Stundenplans wird die Lehrkraft am Kürzel erkannt.",
    strictness: "none",
  },
  teacherClass: {
    title: "Kann Klassenleitung sein",
    text: "Die Klassenleitung wird in der Klassenliste und über dem Klassenplan angezeigt. Welche Fächer sie in der Klasse unterrichtet, legen allein die erlaubten Fächer fest: dort das Fach und die eigene Klasse ankreuzen.",
    strictness: "none",
  },
  teacherReduction: {
    title: "Hat Ermäßigungsstunden",
    text: "Diese Stunden werden von den Wochenstunden abgezogen und nicht verplant. Der Grund dient nur der Übersicht.",
    strictness: "always",
  },
  teacherFreeDay: {
    title: "Hat freien Tag",
    text: "An den ausgewählten Tagen wird die Lehrkraft nicht eingeplant, auch nicht als zweite Lehrkraft.",
    strictness: "always",
  },
  teacherFreeSlots: {
    title: "Hat freie Stunden",
    text: "In den ausgewählten Stunden wird die Lehrkraft an keinem Wochentag eingeplant, zum Beispiel nie in der 1. Stunde.",
    strictness: "always",
  },
  teacherTrainee: {
    title: "Lehrkraft im Vorbereitungsdienst (LiV)",
    text: "Eine LiV unterrichtet nur ihre zwei Ausbildungsfächer im hier festgelegten Umfang. Sie springt nicht in anderen Fächern ein und wird nicht zur üblichen Doppelbesetzung eingesetzt.",
    strictness: "always",
  },
  teacherAllowedSubjects: {
    title: "Erlaubte Fächer",
    text: "Bestimmt, wer zuerst eingeplant wird: 1. Lehrkräfte, bei denen Fach und Klasse angekreuzt sind, 2. Lehrkräfte mit dem Fach ohne Klassenauswahl, 3. als Notlösung alle, denen das Fach nicht verboten ist.",
    strictness: "wish",
  },
  teacherForbiddenSubjects: {
    title: "Nicht erlaubte Fächer",
    text: "In diesen Fächern wird die Lehrkraft nie eingesetzt, weder als Notlösung noch als zweite Lehrkraft.",
    strictness: "always",
  },

  // ── Trainees ────────────────────────────────────────────────────────────────
  trainingMentor: {
    title: "Ausbildungslehrkraft",
    text: "Begleitet eine eigenverantwortliche Stunde der LiV in diesem Fach. Die Stunde zählt zu ihren Wochenstunden. Der Unterricht unter Anleitung findet in ihren eigenen Stunden statt.",
    strictness: "rule",
  },
  trainingSubstitute: {
    title: "Vertretung (Reststunden)",
    text: "Übernimmt die Stunden der EU-Klassen, die über den eigenverantwortlichen Unterricht der LiV hinausgehen. Beispiel: Mathe hat 5 Stunden, die LiV gibt 3 davon, die Vertretung 2.",
    strictness: "wish",
  },
  trainingIndependent: {
    title: "Eigenverantwortlich (EU)",
    text: "So viele Stunden unterrichtet die LiV das Fach selbst, und zwar in den EU-Klassen. Eine davon begleitet die Ausbildungslehrkraft.",
    strictness: "rule",
  },
  trainingObservation: {
    title: "Hospitation",
    text: "So viele Stunden schaut die LiV bei anderen Lehrkräften in diesem Fach zu. Unter „Hospitation bei“ lässt sich eingrenzen, bei wem.",
    strictness: "rule",
  },
  trainingGuided: {
    title: "Unter Anleitung (UuA)",
    text: "So viele Stunden unterrichtet die LiV mit, während die Ausbildungslehrkraft das Fach in ihren eigenen Klassen gibt.",
    strictness: "rule",
  },
  trainingClasses: {
    title: "EU-Klassen",
    text: "In diesen Klassen unterrichtet die LiV das Fach eigenverantwortlich. Haben sie zusammen weniger Stunden als eingetragen, erscheint eine Warnung.",
    strictness: "always",
  },

  // ── Classes ─────────────────────────────────────────────────────────────────
  classGrade: {
    title: "Klassenstufe",
    text: "Bestimmt, welche Fächer mit wie vielen Wochenstunden die Klasse hat und wie viele Stunden pro Tag mindestens und höchstens erlaubt sind.",
    strictness: "always",
  },
  classFreePeriods: {
    title: "Freistunden erlauben",
    text: "Der Plan der Klasse darf Lücken zwischen zwei Stunden haben. Ohne diese Einstellung liegt der Unterricht jeden Tag lückenlos.",
    strictness: "rule",
  },

  // ── Settings ────────────────────────────────────────────────────────────────
  hoursPerDay: {
    title: "Unterrichtsstunden pro Klassenstufe",
    text: "Die Höchstzahl wird nie überschritten. Wird die Mindestzahl an einem Tag nicht erreicht, erscheint eine Warnung. Zur Mindestzahl zählen nur Stunden, die alle Kinder haben, also keine AGs.",
    strictness: "rule",
  },
} as const satisfies Record<string, SettingHelpText>;

export type SettingId = keyof typeof SETTING_HELP;
