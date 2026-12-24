import { describe, expect, it } from "vitest";
import { trainingData } from "@/test/form-data";
import { emptyTrainingConfig, getTrainingErrors } from "./training";

describe("training subjects of a trainee", () => {
  const complete = (subject_id: number) =>
    trainingData({ subject_id, mentor_teacher_id: 1, independent_class_ids: [1] });

  it("accepts two complete subjects", () => {
    expect(getTrainingErrors([complete(1), complete(2)], 2)).toEqual([]);
  });

  it("names everything that is missing in a new configuration", () => {
    expect(getTrainingErrors([emptyTrainingConfig(), emptyTrainingConfig()], 12)).toEqual([
      "Beide Ausbildungsfächer müssen gewählt sein.",
      "Für beide Fächer muss eine Ausbildungslehrkraft gewählt sein.",
    ]);
  });

  it("needs two different subjects, own lessons and a class for each of them", () => {
    const incomplete = { ...complete(1), independent_hours: 0, independent_class_ids: [] };
    expect(getTrainingErrors([complete(1), incomplete], 12)).toEqual([
      "Die beiden Ausbildungsfächer müssen verschieden sein.",
      "Je Fach ist mindestens 1 Stunde eigenverantwortlicher Unterricht erforderlich.",
      "Je Fach muss mindestens eine EU-Klasse gewählt sein.",
    ]);
  });

  it("limits the hours of all kinds to the available ones", () => {
    const second = { ...complete(2), observation_hours: 2, guided_hours: 3 };
    expect(getTrainingErrors([complete(1), second], 7)).toEqual([]);
    expect(getTrainingErrors([complete(1), second], 6)).toEqual([
      "Summe der LiV-Stundenbudgets (7) übersteigt die verfügbaren Stunden (6).",
    ]);
  });
});
