import type { TrainingSubjectConfig } from "@/types";

/** A trainee has exactly two training subjects. */
export const TRAINING_SUBJECT_TITLES = ["Ausbildungsfach 1", "Ausbildungsfach 2"];

export const emptyTrainingConfig = (): TrainingSubjectConfig => ({
  subject_id: 0,
  mentor_teacher_id: null,
  substitute_teacher_id: null,
  independent_hours: 1,
  observation_hours: 0,
  guided_hours: 0,
  independent_class_ids: [],
  observation_teacher_ids: [],
});

/** What is missing or wrong in the training subjects, as messages for the form. */
export function getTrainingErrors(
  configs: TrainingSubjectConfig[],
  availableHours: number,
): string[] {
  const [first, second] = configs;
  const hours = configs.reduce(
    (sum, c) => sum + c.independent_hours + c.observation_hours + c.guided_hours,
    0,
  );
  const checks: [isWrong: boolean, message: string][] = [
    [configs.some((c) => !c.subject_id), "Beide Ausbildungsfächer müssen gewählt sein."],
    [
      first.subject_id > 0 && first.subject_id === second.subject_id,
      "Die beiden Ausbildungsfächer müssen verschieden sein.",
    ],
    [
      configs.some((c) => c.mentor_teacher_id === null),
      "Für beide Fächer muss eine Ausbildungslehrkraft gewählt sein.",
    ],
    [
      configs.some((c) => c.independent_hours < 1),
      "Je Fach ist mindestens 1 Stunde eigenverantwortlicher Unterricht erforderlich.",
    ],
    [
      configs.some((c) => c.subject_id > 0 && c.independent_class_ids.length === 0),
      "Je Fach muss mindestens eine EU-Klasse gewählt sein.",
    ],
    [
      hours > availableHours,
      `Summe der LiV-Stundenbudgets (${hours}) übersteigt die verfügbaren Stunden (${availableHours}).`,
    ],
  ];
  return checks.filter(([isWrong]) => isWrong).map(([, message]) => message);
}
