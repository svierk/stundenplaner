/**
 * The example school of the documentation. All names are invented.
 * docs/example-school.md describes it and offers it as a file for the app.
 */
const all = []; // every class

export const exampleSchool = {
  classes: ["1a", "1b", "2a", "2b", "3a", "3b", "4a", "4b"].map((name) => ({
    name,
    grade_level: Number(name[0]),
    allow_free_periods: false,
  })),

  subjects: [
    { name: "Deutsch", category: "main", hours: { 1: 7, 2: 7, 3: 6, 4: 6 } },
    { name: "Mathematik", category: "main", hours: { 1: 5, 2: 5, 3: 5, 4: 5 } },
    { name: "Sachunterricht", hours: { 1: 3, 2: 3, 3: 4, 4: 4 } },
    { name: "Englisch", hours: { 3: 2, 4: 2 }, no_repeat_per_day: true },
    { name: "Kunst", hours: { 1: 2, 2: 2, 3: 2, 4: 2 }, preferDoubleIn: [3, 4] },
    { name: "Musik", hours: { 1: 1, 2: 1, 3: 2, 4: 2 }, no_double_periods: true },
    // There is only one gym
    {
      name: "Sport",
      hours: { 1: 2, 2: 2, 3: 3, 4: 3 },
      no_repeat_per_day: true,
      no_parallel_classes: true,
    },
    { name: "Religion", hours: { 1: 2, 2: 2, 3: 2, 4: 2 }, no_double_staffing: true },
    {
      name: "Philosophie",
      hours: { 1: 2, 2: 2, 3: 2, 4: 2 },
      no_double_staffing: true,
      partners: ["Religion"],
    },
    // Some children of both classes leave the German lesson for it
    {
      name: "Förderung",
      hours: { 1: 1 },
      no_double_staffing: true,
      coupled: ["1a", "1b"],
      partners: ["Deutsch"],
    },
    {
      name: "Chor-AG",
      category: "activity",
      hours: { 3: 1 },
      no_double_staffing: true,
      coupled: ["3a", "3b"],
    },
    {
      name: "Schach-AG",
      category: "activity",
      hours: { 4: 1 },
      no_double_staffing: true,
      allowed_days: [5],
      allowed_slots: [6],
      coupled: ["4a", "4b"],
    },
  ],

  teachers: [
    classTeacher("Anna Berger", "BER", "1a", 24, { Förderung: all }),
    classTeacher("Thomas Keller", "KEL", "1b", 28, { Philosophie: all }),
    classTeacher("Julia Hoffmann", "HOF", "2a", 20, { Musik: ["2a"] }, { freeSlots: [1] }),
    classTeacher("Markus Vogel", "VOG", "2b", 28, { Philosophie: all }),
    classTeacher("Sabine Engel", "ENG", "3a", 26, { Englisch: ["3a", "3b"] }),
    classTeacher("Daniel Roth", "ROT", "3b", 24, { "Chor-AG": all, Musik: ["3b"] }),
    classTeacher("Petra Lindner", "LIN", "4a", 27, { Englisch: ["4a", "4b"] }),
    classTeacher(
      "Stefan Brandt",
      "BRA",
      "4b",
      28,
      { "Schach-AG": all },
      {
        reduction: { reason: "Konrektor", hours: 5 },
      },
    ),
    {
      name: "Miriam Winter",
      abbreviation: "WIN",
      hours: 22,
      subjects: { Religion: all },
      forbidden: ["Philosophie", "Sport"],
    },
    {
      name: "Jonas Falk",
      abbreviation: "FAL",
      hours: 26,
      subjects: { Sport: all },
      forbidden: ["Religion"],
    },
    {
      name: "Claudia Neumann",
      abbreviation: "NEU",
      hours: 16,
      subjects: { Musik: all, Philosophie: all },
      forbidden: ["Sport"],
      freeDays: [5],
    },
    {
      name: "Nele Sommer",
      abbreviation: "SOM",
      hours: 14,
      training: [
        {
          subject: "Mathematik",
          mentor: "VOG",
          substitute: "VOG",
          classes: ["2b"],
          independent: 3,
          observation: 2,
          guided: 2,
        },
        {
          subject: "Sachunterricht",
          mentor: "LIN",
          classes: ["2b"],
          independent: 3,
          observation: 2,
          guided: 2,
        },
      ],
    },
  ],
};

/** Teaches the main subjects and usually art in the own class. */
function classTeacher(name, abbreviation, ownClass, hours, others, rest = {}) {
  const own = Object.fromEntries(
    ["Deutsch", "Mathematik", "Sachunterricht", "Kunst"].map((subject) => [subject, [ownClass]]),
  );
  return { name, abbreviation, hours, ownClass, subjects: { ...own, ...others }, ...rest };
}
