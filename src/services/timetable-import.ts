import type { Subject, Teacher } from "@/types";
import { findLocal, type Configuration, type TimetableFile } from "@/utils/timetable-file";
import {
  createClass,
  createSubject,
  createTeacher,
  saveTimetable,
  updateSubject,
  updateTeacher,
} from "./database";

/** Translates ids of the file into ids of this device and leaves out unknown ones. */
const createMapping = (ids: Map<number, number>) => (list: number[]) =>
  list.flatMap((id) => ids.get(id) ?? []);

/**
 * Saves the timetable of a file and creates the classes, subjects and teachers that are missing
 * on this device. Existing ones stay as they are. Returns the id of the new timetable.
 */
export async function importTimetable(
  file: TimetableFile,
  local: Configuration,
  name: string,
): Promise<number> {
  const classIds = new Map<number, number>();
  for (const cls of file.classes) {
    classIds.set(cls.id, findLocal.class(cls, local)?.id ?? (await createClass(cls)));
  }
  const mapClasses = createMapping(classIds);

  // Subjects refer to each other, so the relations follow once all of them exist
  const subjectIds = new Map<number, number>();
  const newSubjects: Subject[] = [];
  for (const subject of file.subjects) {
    const existing = findLocal.subject(subject, local);
    if (!existing) newSubjects.push(subject);
    const withoutRelations = {
      ...subject,
      no_parallel_subject_ids: [],
      parallel_partner_subject_ids: [],
      coupled_class_ids: [],
      excluded_class_ids: [],
    };
    subjectIds.set(subject.id, existing?.id ?? (await createSubject(withoutRelations)));
  }
  const mapSubjects = createMapping(subjectIds);
  for (const subject of newSubjects) {
    await updateSubject(subjectIds.get(subject.id)!, {
      ...subject,
      no_parallel_subject_ids: mapSubjects(subject.no_parallel_subject_ids),
      parallel_partner_subject_ids: mapSubjects(subject.parallel_partner_subject_ids),
      coupled_class_ids: mapClasses(subject.coupled_class_ids),
      excluded_class_ids: mapClasses(subject.excluded_class_ids),
    });
  }

  // The same applies to trainees and their mentors
  const teacherIds = new Map<number, number>();
  const newTrainees: Teacher[] = [];
  const mapTeachers = createMapping(teacherIds);
  const translate = (teacher: Teacher): Teacher => ({
    ...teacher,
    own_class_id: classIds.get(teacher.own_class_id ?? Number.NaN) ?? null,
    forbidden_subject_ids: mapSubjects(teacher.forbidden_subject_ids),
    allowed_subjects: teacher.allowed_subjects.flatMap(({ subject_id, class_ids }) => {
      const classes = mapClasses(class_ids);
      // Without its classes, a restricted subject would suddenly be allowed in all of them
      if (class_ids.length > 0 && classes.length === 0) return [];
      return mapSubjects([subject_id]).map((id) => ({ subject_id: id, class_ids: classes }));
    }),
    training_subjects: teacher.training_subjects.flatMap((training) =>
      mapSubjects([training.subject_id]).map((subject_id) => ({
        ...training,
        subject_id,
        mentor_teacher_id: teacherIds.get(training.mentor_teacher_id ?? Number.NaN) ?? null,
        substitute_teacher_id: teacherIds.get(training.substitute_teacher_id ?? Number.NaN) ?? null,
        independent_class_ids: mapClasses(training.independent_class_ids),
        // Files of earlier versions do not contain the list
        observation_teacher_ids: mapTeachers(training.observation_teacher_ids ?? []),
      })),
    ),
  });
  for (const teacher of file.teachers) {
    const existing = findLocal.teacher(teacher, local);
    if (!existing && teacher.is_trainee) newTrainees.push(teacher);
    teacherIds.set(teacher.id, existing?.id ?? (await createTeacher(translate(teacher))));
  }
  for (const trainee of newTrainees) {
    await updateTeacher(teacherIds.get(trainee.id)!, translate(trainee));
  }

  return saveTimetable(
    name,
    file.school_year,
    file.entries.map((e) => ({
      ...e,
      class_id: classIds.get(e.class_id)!,
      subject_id: subjectIds.get(e.subject_id)!,
      teacher_id: teacherIds.get(e.teacher_id)!,
      second_teacher_id: teacherIds.get(e.second_teacher_id ?? Number.NaN),
    })),
    file.warnings,
  );
}
