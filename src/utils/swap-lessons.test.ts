import { describe, expect, it } from "vitest";
import { createEntry, createSubject } from "@/test/school";
import type { Subject, TimetableEntry } from "@/types";
import { isValidSwap } from "./swap-lessons";

describe("swapping two lessons of a class", () => {
  // Class 1 has subject 1 on Monday and subject 2 on Tuesday, both in the first slot
  const [first, second] = [createEntry(1, 1, 1, 1, 1), createEntry(2, 1, 2, 2, 1)];
  const canSwap = (restrictions: Partial<Subject> = {}, others: TimetableEntry[] = []) =>
    isValidSwap(
      first,
      second,
      [first, second, ...others],
      [createSubject(1, restrictions), createSubject(2)],
    );

  it("is possible without restrictions and for deleted subjects", () => {
    expect(canSwap()).toBe(true);
    expect(isValidSwap(first, second, [first, second], [])).toBe(true);
  });

  it("checks both lessons", () => {
    const subjects = [createSubject(1), createSubject(2, { allowed_days: [2] })];
    expect(isValidSwap(first, second, [first, second], subjects)).toBe(false);
  });

  it("respects the days and slots of a subject", () => {
    expect(canSwap({ allowed_days: [1] })).toBe(false);
    expect(canSwap({ allowed_days: [1, 2] })).toBe(true);
    expect(canSwap({ allowed_slots: [2] })).toBe(false);
    expect(canSwap({ allowed_slots: [1] })).toBe(true);
  });

  it("does not separate coupled classes", () => {
    expect(canSwap({ coupled_class_ids: [1, 2] })).toBe(false);
    expect(canSwap({ coupled_class_ids: [2, 3] })).toBe(true); // the class is not among them
  });

  it("keeps partner subjects together", () => {
    const partner = { parallel_partner_subject_ids: [3] };
    expect(canSwap(partner)).toBe(false);
    expect(canSwap(partner, [createEntry(3, 2, 3, 2, 1)])).toBe(false); // another class
    expect(canSwap(partner, [createEntry(3, 1, 3, 2, 1)])).toBe(true);
  });

  it("does not create parallel lessons that are not allowed", () => {
    const sameSubject = [createEntry(3, 2, 1, 2, 1)];
    expect(canSwap({}, sameSubject)).toBe(true);
    expect(canSwap({ no_parallel_classes: true }, sameSubject)).toBe(false);

    const otherSubject = [createEntry(3, 2, 3, 2, 1)];
    expect(canSwap({ no_parallel_classes: true }, otherSubject)).toBe(true);
    expect(canSwap({ no_parallel_classes: true, no_parallel_subject_ids: [3] }, otherSubject)).toBe(
      false,
    );
  });

  it("does not repeat a subject on one day if that is not allowed", () => {
    const [next, later] = [createEntry(3, 1, 1, 2, 2), createEntry(3, 1, 1, 2, 4)];
    expect(canSwap({}, [next])).toBe(true);
    expect(canSwap({ no_repeat_per_day: true }, [later])).toBe(false);
    expect(canSwap({ no_double_periods: true }, [later])).toBe(true);
    expect(canSwap({ no_double_periods: true }, [next])).toBe(false);
  });
});
