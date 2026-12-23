// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { SchoolClass, Teacher, Timetable, TimetableEntry } from "@/types";
import { createDocument, drawPlan, exportPlansToPdf } from "./pdf-export";
import { getClassPlans, getTeacherPlans, type Plan } from "./timetable-plan";

const classes = ["1a", "1b", "1c"].map((name, i) => ({ id: i + 1, name })) as SchoolClass[];
const teacher = { id: 2, first_name: "Kim", last_name: "Yıldız", abbreviation: "Yı" } as Teacher;

let nextId = 1;
const makeEntry = (overrides: Partial<TimetableEntry> = {}): TimetableEntry => ({
  id: nextId++,
  timetable_id: 1,
  class_id: 1,
  class_name: "1a",
  subject_id: 1,
  subject_name: "Deutsch",
  teacher_id: 1,
  teacher_abbreviation: "Ab",
  teacher_name: "Kim Abel",
  day: 1,
  slot: 1,
  is_double_staffed: false,
  ...overrides,
});
const makeTimetable = (entries: TimetableEntry[]) =>
  ({ id: 1, name: "Plan", school_year: "2026/2027", entries }) as Timetable;

/** Draws a plan and returns every text with its horizontal and vertical extent. */
function drawTexts(plan: Plan) {
  const doc = createDocument();
  const texts: { text: string; left: number; right: number; y: number; size: number }[] = [];
  const draw = doc.text.bind(doc);
  vi.spyOn(doc, "text").mockImplementation((...args: Parameters<typeof doc.text>) => {
    const [text, x, y] = args as [string, number, number];
    texts.push({ text, left: x, right: x + doc.getTextWidth(text), y, size: doc.getFontSize() });
    return draw(...args);
  });
  drawPlan(doc, plan);
  return { doc, texts };
}

const doubleStaffed: Partial<TimetableEntry> = {
  is_double_staffed: true,
  second_teacher_id: 2,
  second_teacher_abbreviation: "Yı",
  second_teacher_name: "Kim Yıldız",
  second_teacher_kind: "observation",
};

describe("drawPlan", () => {
  it("shows every parallel subject and the second teacher, but nothing below the plan", () => {
    const lessons = ["Kath. Religion", "Philosophie", "Religion"].map((subject_name, i) =>
      makeEntry({ subject_id: i, subject_name }),
    );
    const timetable = makeTimetable([...lessons, makeEntry({ day: 2, ...doubleStaffed })]);
    const { texts } = drawTexts(getClassPlans(timetable, classes)[0]);
    expect(texts.map((t) => t.text)).toEqual(
      expect.arrayContaining([
        "Stundenplan Klasse 1a",
        "Kath. Religion",
        "Philosophie",
        "Religion",
        "Deutsch",
        "+ Yı (H)",
      ]),
    );
    const lowest = texts.reduce((a, b) => (b.y > a.y ? b : a));
    expect(lowest.text).toBe("6.");
  });

  it("names the classes and the first teacher in the plan of the second one", () => {
    const timetable = makeTimetable([makeEntry(doubleStaffed)]);
    const texts = drawTexts(getTeacherPlans(timetable, [teacher])[0]).texts.map((t) => t.text);
    expect(texts).toEqual(expect.arrayContaining(["Deutsch", "1a", "bei Ab (H)"]));
  });

  it("keeps everything on one page, even with long texts and many lessons", () => {
    const entries = Array.from({ length: 10 }, (_, i) =>
      ["Darstellendes Spiel und Theater", "Sachunterricht", "Philosophie"].map((subject_name, s) =>
        makeEntry({
          slot: i + 1,
          subject_id: s,
          subject_name,
          teacher_id: 10 * i + s,
          teacher_abbreviation: `T${i}${s}`,
          teacher_name: `Annemarie Musterfrau-Beispiel ${i}${s}`,
          day: 5,
          ...(s === 0 ? doubleStaffed : {}),
        }),
      ),
    ).flat();
    const { doc, texts } = drawTexts(getClassPlans(makeTimetable(entries), classes)[0]);
    expect(doc.getNumberOfPages()).toBe(1);
    const { width, height } = doc.internal.pageSize;
    for (const { left, right, y } of texts) {
      expect(left).toBeGreaterThan(0);
      expect(right).toBeLessThan(width);
      expect(y).toBeLessThan(height);
    }
  });
});

describe("exportPlansToPdf", () => {
  it("writes one page per plan and leaves out classes without lessons", () => {
    const timetable = makeTimetable([makeEntry(), makeEntry({ class_id: 3, class_name: "1c" })]);
    const file = new TextDecoder("latin1").decode(
      exportPlansToPdf(getClassPlans(timetable, classes)),
    );
    expect(file.startsWith("%PDF-")).toBe(true);
    expect(file.match(/\/Type \/Page\b/g)).toHaveLength(2);
  });
});
