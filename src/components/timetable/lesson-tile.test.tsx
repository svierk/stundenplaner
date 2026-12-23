import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getClassParts, getTeacherParts } from "./lesson-parts";
import { LessonTile } from "./lesson-tile";
import type { TimetableEntry } from "@/types";

const makeEntry = (overrides: Partial<TimetableEntry> = {}): TimetableEntry => ({
  id: 1,
  timetable_id: 1,
  class_id: 1,
  class_name: "1a",
  subject_id: 1,
  subject_name: "Deutsch",
  teacher_id: 1,
  teacher_abbreviation: "Ab",
  day: 1,
  slot: 1,
  is_double_staffed: false,
  ...overrides,
});
const second = (kind: TimetableEntry["second_teacher_kind"]): Partial<TimetableEntry> => ({
  is_double_staffed: true,
  second_teacher_id: 2,
  second_teacher_abbreviation: "Cd",
  second_teacher_kind: kind,
});

describe("getTeacherParts", () => {
  it("names the second teacher in the plan of the first one", () => {
    const [part] = getTeacherParts([makeEntry(second("guided"))], 1);
    expect(part).toMatchObject({ subject: "Deutsch", detail: "1a", colleague: "+ Cd (A)" });
  });

  it("names the first teacher in the plan of the second one", () => {
    expect(getTeacherParts([makeEntry(second("normal"))], 2)[0].colleague).toBe("bei Ab");
    expect(getTeacherParts([makeEntry(second("mentored"))], 2)[0].colleague).toBe("bei Ab (M)");
  });

  it("highlights only lessons in which the teacher joins someone else", () => {
    const lesson = makeEntry(second("normal"));
    expect(getTeacherParts([lesson], 1)[0].isHighlighted).toBe(false);
    expect(getTeacherParts([lesson], 2)[0].isHighlighted).toBe(true);
    expect(getClassParts([lesson])[0].isHighlighted).toBe(true);
  });

  it("combines the classes of a shared lesson", () => {
    const lessons = ["1a", "1b", "1c"].map((class_name, i) =>
      makeEntry({ id: i, class_id: i, class_name }),
    );
    const parts = getTeacherParts(lessons, 1);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      detail: "1a, 1b, 1c",
      colleague: undefined,
      isHighlighted: false,
    });
  });
});

describe("LessonTile", () => {
  it("shows every parallel subject with its teachers", () => {
    const lessons = ["Kath. Religion", "Philosophie", "Religion"].map((subject_name, i) =>
      makeEntry({ id: i, subject_id: i, subject_name, teacher_abbreviation: `T${i}` }),
    );
    Object.assign(lessons[1], second("observation"));
    render(<LessonTile parts={getClassParts(lessons)} />);
    for (const { subject_name } of lessons) expect(screen.getByText(subject_name!)).toBeTruthy();
    expect(screen.getByText("+ Cd (H)")).toBeTruthy();
    expect(screen.getByTitle("Philosophie: T1 + Cd (Hospitation)")).toBeTruthy();
  });
});
