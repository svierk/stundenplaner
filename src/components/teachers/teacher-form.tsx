import { useState } from "react";
import { HelpButton } from "@/components/help/help-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  Teacher,
  TeacherFormData,
  Subject,
  SchoolClass,
  Weekday,
  AllowedSubjectEntry,
  TrainingSubjectConfig,
} from "@/types";
import { WEEKDAYS } from "@/types";
import { emptyTrainingConfig, getTrainingErrors, TRAINING_SUBJECT_TITLES } from "./training";

interface TeacherFormProps {
  onClose: () => void;
  onSubmit: (data: TeacherFormData) => Promise<void>;
  initial?: Teacher;
  subjects: Subject[];
  classes: SchoolClass[];
  teachers: Teacher[];
}

function AllowedSubjectSelect({
  subjects,
  classes,
  allowed,
  onChange,
}: Readonly<{
  subjects: Subject[];
  classes: SchoolClass[];
  allowed: AllowedSubjectEntry[];
  onChange: (entries: AllowedSubjectEntry[]) => void;
}>) {
  const toggleSubject = (id: number) => {
    if (allowed.some((a) => a.subject_id === id)) {
      onChange(allowed.filter((a) => a.subject_id !== id));
    } else {
      onChange([...allowed, { subject_id: id, class_ids: [] }]);
    }
  };

  const toggleClass = (subjectId: number, classId: number) => {
    onChange(
      allowed.map((a) => {
        if (a.subject_id !== subjectId) return a;
        const newClassIds = a.class_ids.includes(classId)
          ? a.class_ids.filter((c) => c !== classId)
          : [...a.class_ids, classId];
        return { ...a, class_ids: newClassIds };
      }),
    );
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Label>Erlaubte Fächer</Label>
        <HelpButton setting="teacherAllowedSubjects" />
      </div>
      <div className="rounded-md border border-gray-200 p-2 max-h-52 overflow-y-auto space-y-1 bg-gray-50">
        {subjects.length === 0 ? (
          <p className="text-xs text-muted-foreground p-1">Keine Fächer vorhanden</p>
        ) : (
          subjects.map((s) => {
            const entry = allowed.find((a) => a.subject_id === s.id);
            const isSelected = !!entry;
            return (
              <div key={s.id}>
                <label className="flex items-center gap-2 cursor-pointer p-1 rounded hover:bg-blue-50 transition-colors">
                  <Checkbox checked={isSelected} onCheckedChange={() => toggleSubject(s.id)} />
                  <span className="text-sm">{s.name}</span>
                  {isSelected && (
                    <span className="text-xs text-muted-foreground ml-auto">
                      {entry!.class_ids.length === 0
                        ? "Alle Klassen"
                        : `${entry!.class_ids.length} Klasse(n)`}
                    </span>
                  )}
                </label>
                {isSelected && classes.length > 0 && (
                  <div className="ml-6 mt-0.5 mb-1 flex gap-3 flex-wrap">
                    {classes.map((c) => (
                      <label
                        key={c.id}
                        className="flex items-center gap-1.5 cursor-pointer text-xs"
                      >
                        <Checkbox
                          checked={entry!.class_ids.includes(c.id)}
                          onCheckedChange={() => toggleClass(s.id, c.id)}
                        />
                        <span>{c.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Ohne Klassenauswahl wird das Fach für beliebige Klassen bevorzugt.
      </p>
    </div>
  );
}

function ForbiddenSubjectSelect({
  subjects,
  selected,
  onChange,
}: Readonly<{
  subjects: Subject[];
  selected: number[];
  onChange: (ids: number[]) => void;
}>) {
  const toggle = (id: number) =>
    onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Label>Nicht erlaubte Fächer</Label>
        <HelpButton setting="teacherForbiddenSubjects" />
      </div>
      <div className="rounded-md border border-gray-200 p-2 max-h-36 overflow-y-auto space-y-1 bg-gray-50">
        {subjects.length === 0 ? (
          <p className="text-xs text-muted-foreground p-1">Keine Fächer vorhanden</p>
        ) : (
          subjects.map((s) => (
            <label
              key={s.id}
              className="flex items-center gap-2 cursor-pointer p-1 rounded hover:bg-blue-50 transition-colors"
            >
              <Checkbox checked={selected.includes(s.id)} onCheckedChange={() => toggle(s.id)} />
              <span className="text-sm">{s.name}</span>
            </label>
          ))
        )}
      </div>
    </div>
  );
}

function TrainingSubjectConfigEditor({
  title,
  config,
  subjects,
  classes,
  mentorCandidates,
  otherSubjectId,
  onChange,
}: Readonly<{
  title: string;
  config: TrainingSubjectConfig;
  subjects: Subject[];
  classes: SchoolClass[];
  mentorCandidates: Teacher[];
  otherSubjectId: number;
  onChange: (cfg: TrainingSubjectConfig) => void;
}>) {
  const toggleIndependentClass = (classId: number) => {
    onChange({
      ...config,
      independent_class_ids: config.independent_class_ids.includes(classId)
        ? config.independent_class_ids.filter((c) => c !== classId)
        : [...config.independent_class_ids, classId],
    });
  };

  const toggleObservedTeacher = (teacherId: number) => {
    onChange({
      ...config,
      observation_teacher_ids: config.observation_teacher_ids.includes(teacherId)
        ? config.observation_teacher_ids.filter((t) => t !== teacherId)
        : [...config.observation_teacher_ids, teacherId],
    });
  };
  // Everyone who may teach the subject, and those already chosen so that they can be removed
  const observableTeachers = mentorCandidates.filter(
    (t) =>
      !t.forbidden_subject_ids.includes(config.subject_id) ||
      config.observation_teacher_ids.includes(t.id),
  );

  return (
    <div className="rounded-md border border-gray-200 p-3 space-y-3 bg-gray-50">
      <p className="text-sm font-medium">{title}</p>

      <div className="grid grid-cols-3 items-end gap-3">
        <div className="space-y-1.5">
          <div className="flex min-h-4 items-center">
            <Label className="text-sm text-muted-foreground">Fach</Label>
          </div>
          <Select
            value={config.subject_id ? config.subject_id.toString() : ""}
            onValueChange={(v) => onChange({ ...config, subject_id: Number(v) })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Fach wählen" />
            </SelectTrigger>
            <SelectContent>
              {subjects
                .filter((s) => s.id !== otherSubjectId)
                .map((s) => (
                  <SelectItem key={s.id} value={s.id.toString()}>
                    {s.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label className="text-sm text-muted-foreground">Ausbildungslehrkraft</Label>
            <HelpButton setting="trainingMentor" />
          </div>
          <Select
            value={config.mentor_teacher_id?.toString() ?? ""}
            onValueChange={(v) => onChange({ ...config, mentor_teacher_id: Number(v) })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Lehrkraft wählen" />
            </SelectTrigger>
            <SelectContent>
              {mentorCandidates.map((t) => (
                <SelectItem key={t.id} value={t.id.toString()}>
                  {t.abbreviation} – {t.first_name} {t.last_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label className="text-sm text-muted-foreground">Vertretung (Reststunden)</Label>
            <HelpButton setting="trainingSubstitute" />
          </div>
          <Select
            value={config.substitute_teacher_id?.toString() ?? "none"}
            onValueChange={(v) =>
              onChange({ ...config, substitute_teacher_id: v === "none" ? null : Number(v) })
            }
          >
            <SelectTrigger>
              <SelectValue placeholder="Keine" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Keine</SelectItem>
              {mentorCandidates.map((t) => (
                <SelectItem key={t.id} value={t.id.toString()}>
                  {t.abbreviation} – {t.first_name} {t.last_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-3 items-end gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label className="text-sm text-muted-foreground">Eigenverantwortlich (EU)</Label>
            <HelpButton setting="trainingIndependent" />
          </div>
          <Input
            type="number"
            min={1}
            max={20}
            value={config.independent_hours}
            onChange={(e) => onChange({ ...config, independent_hours: Number(e.target.value) })}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label className="text-sm text-muted-foreground">Hospitation</Label>
            <HelpButton setting="trainingObservation" />
          </div>
          <Input
            type="number"
            min={0}
            max={20}
            value={config.observation_hours}
            onChange={(e) => onChange({ ...config, observation_hours: Number(e.target.value) })}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label className="text-sm text-muted-foreground">Unter Anleitung (UuA)</Label>
            <HelpButton setting="trainingGuided" />
          </div>
          <Input
            type="number"
            min={0}
            max={20}
            value={config.guided_hours}
            onChange={(e) => onChange({ ...config, guided_hours: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Label className="text-sm text-muted-foreground">EU-Klassen</Label>
          <HelpButton setting="trainingClasses" />
        </div>
        <div className="flex gap-3 flex-wrap">
          {classes.map((c) => (
            <label key={c.id} className="flex items-center gap-1.5 cursor-pointer text-sm">
              <Checkbox
                checked={config.independent_class_ids.includes(c.id)}
                onCheckedChange={() => toggleIndependentClass(c.id)}
              />
              <span>{c.name}</span>
            </label>
          ))}
        </div>
      </div>

      {config.observation_hours > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium text-muted-foreground">Hospitation bei</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 max-h-36 overflow-y-auto rounded-md border border-gray-200 bg-white p-2">
            {observableTeachers.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5 cursor-pointer text-sm">
                <Checkbox
                  checked={config.observation_teacher_ids.includes(t.id)}
                  onCheckedChange={() => toggleObservedTeacher(t.id)}
                />
                <span>
                  {t.abbreviation} – {t.first_name} {t.last_name}
                </span>
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Ohne Auswahl kommt jede Lehrkraft infrage, die das Fach unterrichtet.
          </p>
        </fieldset>
      )}
    </div>
  );
}

export function TeacherForm({
  onClose,
  onSubmit,
  initial,
  subjects,
  classes,
  teachers,
}: Readonly<TeacherFormProps>) {
  const [firstName, setFirstName] = useState(initial?.first_name ?? "");
  const [lastName, setLastName] = useState(initial?.last_name ?? "");
  const [abbreviation, setAbbreviation] = useState(initial?.abbreviation ?? "");
  const [hoursPerWeek, setHoursPerWeek] = useState(initial?.hours_per_week ?? 28);
  const [isClassTeacher, setIsClassTeacher] = useState(initial?.is_class_teacher ?? false);
  const [hasFreeDay, setHasFreeDay] = useState(initial?.has_free_day ?? false);
  const [freeDays, setFreeDays] = useState<Weekday[]>(initial?.free_days ?? []);
  const [ownClassId, setOwnClassId] = useState<number | null>(initial?.own_class_id ?? null);
  const [allowedSubjects, setAllowedSubjects] = useState<AllowedSubjectEntry[]>(
    initial?.allowed_subjects ?? [],
  );
  const [forbiddenSubjectIds, setForbiddenSubjectIds] = useState<number[]>(
    initial?.forbidden_subject_ids ?? [],
  );
  const [hasAdditionalDuty, setHasAdditionalDuty] = useState(
    !!initial?.additional_duty_name || !!initial?.additional_duty_hours,
  );
  const [additionalDutyName, setAdditionalDutyName] = useState(initial?.additional_duty_name ?? "");
  const [additionalDutyHours, setAdditionalDutyHours] = useState(
    initial?.additional_duty_hours || 1,
  );
  const [hasFreeSlots, setHasFreeSlots] = useState(initial?.has_free_slots ?? false);
  const [freeSlots, setFreeSlots] = useState<number[]>(initial?.free_slots ?? []);
  const [isTrainee, setIsTrainee] = useState(initial?.is_trainee ?? false);
  const [trainingSubjects, setTrainingSubjects] = useState<TrainingSubjectConfig[]>(
    initial?.training_subjects?.length === 2
      ? initial.training_subjects
      : [emptyTrainingConfig(), emptyTrainingConfig()],
  );
  const [saving, setSaving] = useState(false);

  // Mentors/substitutes must be regular teachers (not trainees) and not the teacher being edited.
  const mentorCandidates = teachers.filter((t) => !t.is_trainee && t.id !== initial?.id);

  const availableHours = hoursPerWeek - (hasAdditionalDuty ? additionalDutyHours : 0);
  const traineeErrors = isTrainee ? getTrainingErrors(trainingSubjects, availableHours) : [];

  const toggleFreeDay = (day: Weekday) => {
    setFreeDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  };

  const toggleFreeSlot = (slot: number) => {
    setFreeSlots((prev) =>
      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot].sort((a, b) => a - b),
    );
  };

  const handleSubmit = async () => {
    if (!firstName.trim() || !lastName.trim() || !abbreviation.trim()) return;
    setSaving(true);
    try {
      await onSubmit({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        abbreviation: abbreviation.trim(),
        hours_per_week: hoursPerWeek,
        is_class_teacher: isClassTeacher,
        has_free_day: hasFreeDay,
        free_days: hasFreeDay ? freeDays : [],
        own_class_id: isClassTeacher ? ownClassId : null,
        allowed_subjects: isTrainee ? [] : allowedSubjects,
        forbidden_subject_ids: isTrainee ? [] : forbiddenSubjectIds,
        additional_duty_name: hasAdditionalDuty ? additionalDutyName.trim() || null : null,
        additional_duty_hours: hasAdditionalDuty ? additionalDutyHours : 0,
        has_free_slots: hasFreeSlots,
        free_slots: hasFreeSlots ? freeSlots : [],
        is_trainee: isTrainee,
        training_subjects: isTrainee ? trainingSubjects : [],
      });
      onClose();
    } catch {
      // error displayed by parent via toast
    } finally {
      setSaving(false);
    }
  };

  const isValid =
    firstName.trim() && lastName.trim() && abbreviation.trim() && traineeErrors.length === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? "Lehrkraft bearbeiten" : "Neue Lehrkraft"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Vorname</Label>
              <Input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Max"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Nachname</Label>
              <Input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Mustermann"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Label>Kürzel</Label>
                <HelpButton setting="teacherAbbreviation" />
              </div>
              <Input
                value={abbreviation}
                onChange={(e) => setAbbreviation(e.target.value)}
                placeholder="MUS"
                maxLength={5}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Label>Stunden pro Woche</Label>
                <HelpButton setting="teacherHours" />
              </div>
              <Input
                type="number"
                min={1}
                max={40}
                value={hoursPerWeek}
                onChange={(e) => setHoursPerWeek(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="rounded-md border border-gray-200 divide-y divide-gray-200">
            {/* Kann Klassenleitung sein */}
            <div className="space-y-2 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="classTeacher"
                  checked={isClassTeacher}
                  onCheckedChange={(v) => setIsClassTeacher(!!v)}
                />
                <Label htmlFor="classTeacher">Kann Klassenleitung sein</Label>
                <HelpButton setting="teacherClass" />
              </div>
              {isClassTeacher && (
                <div className="pl-6 space-y-1.5">
                  <Label className="text-sm text-muted-foreground">Eigene Klasse (optional)</Label>
                  <Select
                    value={ownClassId?.toString() ?? "none"}
                    onValueChange={(v) => setOwnClassId(v === "none" ? null : Number(v))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Keine Zuweisung" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Keine Zuweisung</SelectItem>
                      {classes.map((c) => (
                        <SelectItem key={c.id} value={c.id.toString()}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {/* Hat Ermäßigungsstunden */}
            <div className="space-y-2 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="additionalDuty"
                  checked={hasAdditionalDuty}
                  onCheckedChange={(v) => setHasAdditionalDuty(!!v)}
                />
                <Label htmlFor="additionalDuty">Hat Ermäßigungsstunden</Label>
                <HelpButton setting="teacherReduction" />
              </div>
              {hasAdditionalDuty && (
                <div className="pl-6 grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-sm text-muted-foreground">Grund (optional)</Label>
                    <Input
                      value={additionalDutyName}
                      onChange={(e) => setAdditionalDutyName(e.target.value)}
                      placeholder="z.B. Schulleitung, Beratung"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-sm text-muted-foreground">
                      Ermäßigungsstunden/Woche
                    </Label>
                    <Input
                      type="number"
                      min={1}
                      max={hoursPerWeek}
                      value={additionalDutyHours}
                      onChange={(e) => setAdditionalDutyHours(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Hat freien Tag */}
            <div className="space-y-2 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="freeDay"
                  checked={hasFreeDay}
                  onCheckedChange={(v) => setHasFreeDay(!!v)}
                />
                <Label htmlFor="freeDay">Hat freien Tag</Label>
                <HelpButton setting="teacherFreeDay" />
              </div>
              {hasFreeDay && (
                <div className="pl-6 flex gap-3 flex-wrap">
                  {WEEKDAYS.map((wd) => (
                    <label key={wd.value} className="flex items-center gap-1.5 cursor-pointer">
                      <Checkbox
                        checked={freeDays.includes(wd.value)}
                        onCheckedChange={() => toggleFreeDay(wd.value)}
                      />
                      <span className="text-sm">{wd.label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Hat freie Stunden */}
            <div className="space-y-2 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="freeSlots"
                  checked={hasFreeSlots}
                  onCheckedChange={(v) => setHasFreeSlots(!!v)}
                />
                <Label htmlFor="freeSlots">Hat freie Stunden</Label>
                <HelpButton setting="teacherFreeSlots" />
              </div>
              {hasFreeSlots && (
                <div className="pl-6 flex gap-3 flex-wrap">
                  {[1, 2, 3, 4, 5, 6].map((slot) => (
                    <label key={slot} className="flex items-center gap-1.5 cursor-pointer">
                      <Checkbox
                        checked={freeSlots.includes(slot)}
                        onCheckedChange={() => toggleFreeSlot(slot)}
                      />
                      <span className="text-sm">{slot}. Std</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Trainee teacher (Lehrkraft im Vorbereitungsdienst) */}
            <div className="space-y-3 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="isTrainee"
                  checked={isTrainee}
                  onCheckedChange={(v) => setIsTrainee(!!v)}
                />
                <Label htmlFor="isTrainee">Lehrkraft im Vorbereitungsdienst (LiV)</Label>
                <HelpButton setting="teacherTrainee" />
              </div>
              {isTrainee && (
                <div className="pl-6 space-y-3">
                  {trainingSubjects.map((cfg, i) => (
                    <TrainingSubjectConfigEditor
                      key={TRAINING_SUBJECT_TITLES[i]}
                      title={TRAINING_SUBJECT_TITLES[i]}
                      config={cfg}
                      subjects={subjects}
                      classes={classes}
                      mentorCandidates={mentorCandidates}
                      otherSubjectId={trainingSubjects[1 - i].subject_id}
                      onChange={(updated) =>
                        setTrainingSubjects((prev) => prev.map((c, j) => (j === i ? updated : c)))
                      }
                    />
                  ))}
                  {traineeErrors.length > 0 && (
                    <ul className="text-xs text-red-600 space-y-0.5">
                      {traineeErrors.map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          {!isTrainee && (
            <>
              <AllowedSubjectSelect
                subjects={subjects}
                classes={classes}
                allowed={allowedSubjects}
                onChange={setAllowedSubjects}
              />
              <ForbiddenSubjectSelect
                subjects={subjects}
                selected={forbiddenSubjectIds}
                onChange={setForbiddenSubjectIds}
              />
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={handleSubmit} disabled={!isValid || saving}>
            {saving ? "Speichern..." : "Speichern"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
