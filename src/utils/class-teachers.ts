import type { SchoolClass, Teacher } from "@/types";

/** A class can have several class teachers. */
export const getClassTeachers = (teachers: Teacher[], cls: SchoolClass): Teacher[] =>
  teachers.filter((t) => t.is_class_teacher && t.own_class_id === cls.id);
