import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Play, Trash2, AlertTriangle, ChevronDown, Loader2, Settings2, Table2, Upload } from "lucide-react";
import { ExportButtons, type ExportFormat } from "@/components/timetable/export-buttons";
import { getClassParts, getTeacherParts } from "@/components/timetable/lesson-parts";
import { LessonTile, TILE_HEIGHT } from "@/components/timetable/lesson-tile";
import { ManageDialog } from "@/components/timetable/manage-dialog";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSubjectStore } from "@/stores/subject-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { useClassStore } from "@/stores/class-store";
import { useTimetableStore } from "@/stores/timetable-store";
import { useGradeLevelStore } from "@/stores/grade-level-store";
import { useToast } from "@/hooks/use-toast";
import { generateTimetable } from "@/utils/scheduler";
import { importTimetable } from "@/services/timetable-import";
import { exportClassPlans, exportTeacherPlans } from "@/utils/excel-export";
import { exportOverview } from "@/utils/overview-export";
import {
  createTimetableFile,
  describeImport,
  parseTimetableFile,
  TIMETABLE_FILE_EXTENSION,
} from "@/utils/timetable-file";
import {
  countWeeklyHours,
  getClassEntries,
  getClassPlans,
  getExportFileName,
  getFileName,
  getTeacherEntries,
  getTeacherPlans,
  type Plan,
} from "@/utils/timetable-plan";
import { WEEKDAYS } from "@/types";
import type { SchoolClass, Subject, Teacher, Timetable, TimetableEntry, Weekday } from "@/types";

const TIMETABLE_FILE_FILTER = { name: "Stundenplan", extensions: [TIMETABLE_FILE_EXTENSION] };

function isValidSwap(
  src: TimetableEntry,
  tgt: TimetableEntry,
  allEntries: TimetableEntry[],
  subjects: Subject[],
): boolean {
  const sS = subjects.find((s) => s.id === src.subject_id);
  const sT = subjects.find((s) => s.id === tgt.subject_id);
  if (!sS || !sT) return true;

  const { day: dS, slot: slS } = src;
  const { day: dT, slot: slT } = tgt;

  // Remaining entries at each slot after the swap (the departing entry is gone)
  const atTargetAfter = allEntries.filter((e) => e.day === dT && e.slot === slT && e.id !== tgt.id);
  const atSourceAfter = allEntries.filter((e) => e.day === dS && e.slot === slS && e.id !== src.id);

  // ── Source subject moving to target slot ─────────────────────────────────

  if (sS.allowed_days.length > 0 && !sS.allowed_days.includes(dT)) return false;
  if (sS.allowed_slots.length > 0 && !sS.allowed_slots.includes(slT)) return false;

  // Coupled groups can't be partially moved — one class can't be separated from the others
  if (sS.coupled_class_ids.length > 0) return false;

  // All parallel partners must already be present at the target slot for the same class
  for (const pId of sS.parallel_partner_subject_ids) {
    if (!atTargetAfter.some((e) => e.class_id === src.class_id && e.subject_id === pId))
      return false;
  }

  if (sS.no_parallel_classes) {
    // No other class may have the same subject at the target slot
    if (atTargetAfter.some((e) => e.subject_id === sS.id && e.class_id !== src.class_id)) return false;
    // No explicitly listed subject may be at the target slot
    if (sS.no_parallel_subject_ids.some((id) => atTargetAfter.some((e) => e.subject_id === id)))
      return false;
  }

  if (sS.no_double_periods) {
    const othersOnDay = allEntries.filter(
      (e) => e.class_id === src.class_id && e.subject_id === sS.id && e.day === dT && e.id !== src.id,
    );
    if (othersOnDay.some((e) => Math.abs(e.slot - slT) === 1)) return false;
  }

  if (sS.no_repeat_per_day) {
    if (allEntries.some((e) => e.class_id === src.class_id && e.subject_id === sS.id && e.day === dT && e.id !== src.id))
      return false;
  }

  // ── Target subject moving to source slot ─────────────────────────────────

  if (sT.allowed_days.length > 0 && !sT.allowed_days.includes(dS)) return false;
  if (sT.allowed_slots.length > 0 && !sT.allowed_slots.includes(slS)) return false;

  if (sT.coupled_class_ids.length > 0) return false;

  for (const pId of sT.parallel_partner_subject_ids) {
    if (!atSourceAfter.some((e) => e.class_id === tgt.class_id && e.subject_id === pId))
      return false;
  }

  if (sT.no_parallel_classes) {
    if (atSourceAfter.some((e) => e.subject_id === sT.id && e.class_id !== tgt.class_id)) return false;
    if (sT.no_parallel_subject_ids.some((id) => atSourceAfter.some((e) => e.subject_id === id)))
      return false;
  }

  if (sT.no_double_periods) {
    const othersOnDay = allEntries.filter(
      (e) => e.class_id === tgt.class_id && e.subject_id === sT.id && e.day === dS && e.id !== tgt.id,
    );
    if (othersOnDay.some((e) => Math.abs(e.slot - slS) === 1)) return false;
  }

  if (sT.no_repeat_per_day) {
    if (allEntries.some((e) => e.class_id === tgt.class_id && e.subject_id === sT.id && e.day === dS && e.id !== tgt.id))
      return false;
  }

  return true;
}

export function TimetablePage() {
  const { subjects, fetch: fetchSubjects } = useSubjectStore();
  const { teachers, fetch: fetchTeachers } = useTeacherStore();
  const { classes, fetch: fetchClasses } = useClassStore();
  const { timetables, activeTimetable, loading, fetch: fetchTimetables, save: saveTimetable, rename, remove, removeMany, setActive, swapEntries } = useTimetableStore();
  const { configs: gradeLevelConfigs, fetch: fetchGradeLevelConfigs } = useGradeLevelStore();
  const { toast } = useToast();

  const [generating, setGenerating] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const [schoolYear, setSchoolYear] = useState(`${new Date().getFullYear()}/${new Date().getFullYear() + 1}`);
  const [viewMode, setViewMode] = useState<"classes" | "teachers">("classes");
  const [selectedClassName, setSelectedClassName] = useState<string>("all");
  const [selectedTeacherAbbr, setSelectedTeacherAbbr] = useState<string>("all");
  const [dragEntry, setDragEntry] = useState<TimetableEntry | null>(null);
  // Ref so onCellDrop always reads the current entry regardless of closure age
  const dragEntryRef = useRef<TimetableEntry | null>(null);

  useEffect(() => {
    fetchSubjects();
    fetchTeachers();
    fetchClasses();
    fetchTimetables();
    fetchGradeLevelConfigs();
  }, [fetchSubjects, fetchTeachers, fetchClasses, fetchTimetables, fetchGradeLevelConfigs]);

  // Collapse warnings panel whenever the active timetable changes
  useEffect(() => { setWarningsOpen(false); }, [activeTimetable?.id]);

  const handleGenerate = async () => {
    if (teachers.length === 0 || classes.length === 0 || subjects.length === 0) {
      toast({
        variant: "destructive",
        title: "Konfiguration unvollständig",
        description: "Bitte erst Fächer, Lehrkräfte und Klassen anlegen.",
      });
      return;
    }

    setGenerating(true);
    // Yield to the renderer so the spinner/loading state appears before the
    // synchronous scheduler blocks the main thread.
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    try {
      const result = generateTimetable(teachers, classes, subjects, gradeLevelConfigs);

      const now = new Date();
      const date = now.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
      const time = now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      const name = `Stundenplan ${schoolYear} (erstellt am ${date} ${time})`;

      const id = await saveTimetable(name, schoolYear, result.entries, result.warnings);
      // saveTimetable calls fetch() internally — read from live store state, not the stale closure
      const fresh = useTimetableStore.getState().timetables.find((t) => t.id === id);
      if (fresh) setActive(fresh);

      toast({
        title: "Stundenplan generiert",
        description:
          result.warnings.length > 0
            ? `${result.entries.length} Einträge erstellt, ${result.warnings.length} Warnungen.`
            : `${result.entries.length} Einträge erfolgreich eingeplant.`,
      });
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler", description: String(err) });
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (timetable: Timetable) => {
    if (!confirm(`Stundenplan "${timetable.name}" wirklich löschen?`)) return;
    await remove(timetable.id);
    toast({ title: "Stundenplan gelöscht" });
  };

  const handleDeleteSelected = async (ids: number[]) => {
    try {
      await removeMany(ids);
      setManageOpen(false);
      toast({ title: `${ids.length} ${ids.length > 1 ? "Stundenpläne" : "Stundenplan"} gelöscht` });
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler beim Löschen", description: String(err) });
    }
  };

  const handleRename = async (timetable: Timetable, name: string) => {
    try {
      await rename(timetable.id, name);
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler beim Umbenennen", description: String(err) });
    }
  };

  const handleShare = async (timetable: Timetable) => {
    try {
      const destPath = await save({
        defaultPath: getFileName(timetable.name, TIMETABLE_FILE_EXTENSION),
        filters: [TIMETABLE_FILE_FILTER],
      });
      if (!destPath) return;
      const file = createTimetableFile(timetable, { classes, subjects, teachers });
      await invoke("save_file", {
        path: destPath,
        data: Array.from(new TextEncoder().encode(file)),
      });
      toast({ title: "Stundenplan gespeichert", description: destPath });
    } catch (err) {
      toast({ variant: "destructive", title: "Speichern fehlgeschlagen", description: String(err) });
    }
  };

  const handleImport = async () => {
    try {
      const path = await open({ multiple: false, filters: [TIMETABLE_FILE_FILTER] });
      if (!path) return;
      const file = parseTimetableFile(await readTextFile(path));
      const local = { classes, subjects, teachers };
      const notes = describeImport(file, local);
      if (
        notes.length > 0 &&
        !confirm(`Stundenplan "${file.name}" importieren?\n\n${notes.join("\n\n")}`)
      )
        return;
      const isNameTaken = timetables.some((t) => t.name === file.name);
      const name = isNameTaken ? `${file.name} (importiert)` : file.name;
      const id = await importTimetable(file, local, name);
      await Promise.all([fetchClasses(), fetchSubjects(), fetchTeachers(), fetchTimetables()]);
      setActive(useTimetableStore.getState().timetables.find((t) => t.id === id) ?? null);
      toast({ title: "Stundenplan importiert", description: name });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Import fehlgeschlagen",
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const saveExport = async (
    fileName: string,
    format: ExportFormat,
    createFile: () => Uint8Array | Promise<Uint8Array>,
  ) => {
    const name = format === "pdf" ? "PDF" : "Excel";
    try {
      const destPath = await save({
        defaultPath: fileName,
        filters: [{ name, extensions: [format] }],
      });
      if (!destPath) return;
      await invoke("save_file", { path: destPath, data: Array.from(await createFile()) });
      toast({ title: `${name}-Export erfolgreich`, description: destPath });
    } catch (err) {
      toast({ variant: "destructive", title: "Export fehlgeschlagen", description: String(err) });
    }
  };

  // Loaded on demand because of the size of the PDF library and the embedded fonts
  const createPdf = async (plans: Plan[]) =>
    (await import("@/utils/pdf-export")).exportPlansToPdf(plans);

  const handleExportClasses = (
    timetable: Timetable,
    selection: SchoolClass[],
    subject: string,
    format: ExportFormat,
  ) =>
    saveExport(getExportFileName(timetable, subject, format), format, () =>
      format === "pdf"
        ? createPdf(getClassPlans(timetable, selection))
        : exportClassPlans(timetable, selection),
    );

  const handleExportTeachers = (
    timetable: Timetable,
    selection: Teacher[],
    subject: string,
    format: ExportFormat,
  ) =>
    saveExport(getExportFileName(timetable, subject, format), format, () =>
      format === "pdf"
        ? createPdf(getTeacherPlans(timetable, selection))
        : exportTeacherPlans(timetable, selection, { withWorkload: selection === teachers }),
    );

  const handleExportOverview = (timetable: Timetable) =>
    saveExport(getExportFileName(timetable, "Gesamtübersicht", "xlsx"), "xlsx", () =>
      exportOverview({ timetable, classes, subjects, teachers }),
    );

  const allPlansLabel = viewMode === "classes" ? "Alle Klassen" : "Alle Lehrkräfte";

  const allEntries = activeTimetable?.entries ?? [];

  const displayedClasses =
    selectedClassName === "all"
      ? classes
      : classes.filter((c) => c.name === selectedClassName);

  const displayedTeachers =
    selectedTeacherAbbr === "all"
      ? teachers
      : teachers.filter((t) => t.abbreviation === selectedTeacherAbbr);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Stundenplan</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Stundenplan generieren, ansehen und exportieren
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {activeTimetable && (
            <>
              <Button
                variant="outline"
                title="Fächerverteilung, Hauptstundenplan, Lehrer- und Klassenplanung als Excel-Datei exportieren"
                disabled={activeTimetable.entries.length === 0}
                onClick={() => handleExportOverview(activeTimetable)}
              >
                <Table2 className="h-4 w-4" />
                Gesamtübersicht
              </Button>
              <span className="self-center whitespace-nowrap text-sm text-muted-foreground">
                {allPlansLabel}:
              </span>
              <ExportButtons
                subject={allPlansLabel}
                variant="outline"
                disabled={activeTimetable.entries.length === 0}
                onExport={(format) =>
                  viewMode === "classes"
                    ? handleExportClasses(activeTimetable, classes, allPlansLabel, format)
                    : handleExportTeachers(activeTimetable, teachers, allPlansLabel, format)
                }
              />
            </>
          )}
          <Button onClick={handleGenerate} disabled={generating}>
            {generating
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Play className="h-4 w-4" />}
            {generating ? "Generieren..." : "Stundenplan generieren"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label>Schuljahr</Label>
          <Input
            value={schoolYear}
            onChange={(e) => setSchoolYear(e.target.value)}
            placeholder="2024/2025"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Vorhandene Stundenpläne</Label>
          <div className="flex gap-2">
            <Select
              value={activeTimetable?.id.toString() ?? "none"}
              onValueChange={(v) => {
                if (v === "none") {
                  setActive(null);
                } else {
                  const found = timetables.find((t) => String(t.id) === v);
                  setActive(found ?? null);
                }
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue placeholder="Stundenplan wählen..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">– Keinen auswählen –</SelectItem>
                {timetables.map((t) => (
                  <SelectItem key={t.id} value={t.id.toString()}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              onClick={handleImport}
              title="Stundenplan aus einer Datei importieren"
            >
              <Upload className="h-4 w-4" />
            </Button>
            {timetables.length > 0 && (
              <Button
                variant="outline"
                size="icon"
                onClick={() => setManageOpen(true)}
                title="Stundenpläne verwalten"
              >
                <Settings2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {manageOpen && (
          <ManageDialog
            timetables={timetables}
            activeId={activeTimetable?.id}
            onClose={() => setManageOpen(false)}
            onRename={handleRename}
            onShare={handleShare}
            onDelete={handleDeleteSelected}
          />
        )}
      </div>

      {(activeTimetable?.warnings?.length ?? 0) > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 overflow-hidden">
          <button
            onClick={() => setWarningsOpen((o) => !o)}
            className="w-full flex items-center justify-between px-3 py-2.5 text-amber-800 hover:bg-amber-100 transition-colors"
          >
            <div className="flex items-center gap-2 font-medium text-sm">
              <AlertTriangle className="h-4 w-4" />
              {activeTimetable!.warnings.length} {activeTimetable!.warnings.length === 1 ? "Warnung" : "Warnungen"}
            </div>
            <ChevronDown className={`h-4 w-4 transition-transform ${warningsOpen ? "rotate-180" : ""}`} />
          </button>
          {warningsOpen && (
            <div className="border-t border-amber-200 px-3 py-2 space-y-1">
              {activeTimetable!.warnings.map((w, i) => (
                <p key={i} className="text-sm text-amber-700 pl-6">{w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTimetable && (
        <>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {/* View mode toggle */}
              <div className="flex rounded-md border border-gray-200 overflow-hidden text-sm">
                <button
                  className={`px-3 py-1.5 font-medium transition-colors ${
                    viewMode === "classes"
                      ? "bg-primary text-white"
                      : "bg-white text-gray-600 hover:bg-gray-50"
                  }`}
                  onClick={() => setViewMode("classes")}
                >
                  Klassen
                </button>
                <button
                  className={`px-3 py-1.5 font-medium border-l border-gray-200 transition-colors ${
                    viewMode === "teachers"
                      ? "bg-primary text-white"
                      : "bg-white text-gray-600 hover:bg-gray-50"
                  }`}
                  onClick={() => setViewMode("teachers")}
                >
                  Lehrkräfte
                </button>
              </div>

              {/* Filter selector */}
              {viewMode === "classes" ? (
                <Select value={selectedClassName} onValueChange={setSelectedClassName}>
                  <SelectTrigger className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Alle Klassen</SelectItem>
                    {classes.map((c) => (
                      <SelectItem key={c.id} value={c.name}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select value={selectedTeacherAbbr} onValueChange={setSelectedTeacherAbbr}>
                  <SelectTrigger className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Alle Lehrkräfte</SelectItem>
                    {teachers.map((t) => (
                      <SelectItem key={t.id} value={t.abbreviation}>
                        {t.last_name}, {t.first_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleDelete(activeTimetable)}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
              Löschen
            </Button>
          </div>

          <div className="space-y-6">
            {viewMode === "classes"
              ? displayedClasses.map((cls) => {
                  const entries = getClassEntries(activeTimetable, cls);
                  if (entries.length === 0 && selectedClassName !== "all") return null;
                  const maxSlot = entries.reduce((m, e) => Math.max(m, e.slot), 6);
                  const isThisClassDragging = dragEntry?.class_name === cls.name;
                  return (
                    <TimetableGrid
                      key={cls.id}
                      title={`Klasse ${cls.name}`}
                      onExport={(format) =>
                        handleExportClasses(activeTimetable, [cls], `Klasse ${cls.name}`, format)
                      }
                      entries={entries}
                      maxSlot={maxSlot}
                      renderCell={(lessons) => <LessonTile parts={getClassParts(lessons)} />}
                      onCellDragStart={(day, slot) => {
                        const matching = entries.filter((e) => e.day === day && e.slot === slot);
                        if (matching.length === 1) {
                          dragEntryRef.current = matching[0];
                          setDragEntry(matching[0]);
                        }
                      }}
                      onCellDrop={(day, slot) => {
                        const de = dragEntryRef.current;
                        dragEntryRef.current = null;
                        setDragEntry(null);
                        if (!de) return;
                        const matching = entries.filter((e) => e.day === day && e.slot === slot);
                        if (matching.length !== 1) return;
                        if (matching[0].teacher_id !== de.teacher_id) return;
                        if (matching[0].id === de.id) return;
                        if (!isValidSwap(de, matching[0], allEntries, subjects)) return;
                        swapEntries(de.id, matching[0].id).catch((err) => {
                          toast({ variant: "destructive", title: "Fehler beim Tauschen", description: String(err) });
                        });
                      }}
                      onDragEnd={() => {
                        dragEntryRef.current = null;
                        setDragEntry(null);
                      }}
                      cellDragState={(day, slot) => {
                        if (!isThisClassDragging || !dragEntry) return null;
                        if (dragEntry.day === day && dragEntry.slot === slot) return "source";
                        const matching = entries.filter((e) => e.day === day && e.slot === slot);
                        if (matching.length !== 1) return null;
                        if (matching[0].teacher_id !== dragEntry.teacher_id) return null;
                        if (!isValidSwap(dragEntry, matching[0], allEntries, subjects)) return null;
                        return "valid-target";
                      }}
                    />
                  );
                })
              : displayedTeachers.map((teacher) => {
                  const entries = getTeacherEntries(activeTimetable, teacher);
                  if (entries.length === 0 && selectedTeacherAbbr !== "all") return null;
                  const maxSlot = entries.reduce((m, e) => Math.max(m, e.slot), 6);
                  return (
                    <TimetableGrid
                      key={teacher.id}
                      title={`${teacher.last_name}, ${teacher.first_name} (${teacher.abbreviation})`}
                      onExport={(format) =>
                        handleExportTeachers(
                          activeTimetable,
                          [teacher],
                          `${teacher.last_name} ${teacher.first_name}`,
                          format,
                        )
                      }
                      entries={entries}
                      maxSlot={maxSlot}
                      renderCell={(lessons) => <LessonTile parts={getTeacherParts(lessons, teacher.id)} />}
                    />
                  );
                })}
          </div>
        </>
      )}

      {!activeTimetable && !loading && (
        <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground border rounded-lg">
          {generating ? (
            <>
              <Loader2 className="h-8 w-8 opacity-50 animate-spin" />
              <p className="text-sm">Stundenplan wird generiert…</p>
            </>
          ) : (
            <>
              <CalendarDays className="h-8 w-8 opacity-30" />
              <p className="text-sm">Kein Stundenplan ausgewählt</p>
              <p className="text-xs opacity-60">Nutze den Button oben rechts, um einen neuen Stundenplan zu generieren.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TimetableGrid({
  title,
  onExport,
  entries,
  maxSlot,
  renderCell,
  onCellDragStart,
  onCellDrop,
  onDragEnd,
  cellDragState,
}: {
  title: string;
  onExport: (format: ExportFormat) => void;
  entries: TimetableEntry[];
  maxSlot: number;
  renderCell: (lessons: TimetableEntry[]) => ReactNode;
  onCellDragStart?: (day: Weekday, slot: number) => void;
  onCellDrop?: (day: Weekday, slot: number) => void;
  onDragEnd?: () => void;
  cellDragState?: (day: Weekday, slot: number) => "source" | "valid-target" | null;
}) {
  const weeklyHours = countWeeklyHours(entries);
  // Pointer-based drag: bypasses WKWebView's HTML5 D&D interception
  const draggingRef = useRef(false);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const removeGhost = () => {
    ghostRef.current?.remove();
    ghostRef.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, day: Weekday, slot: number) => {
    if (!onCellDragStart) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLDivElement;
    el.setPointerCapture(e.pointerId);
    el.style.cursor = "grabbing";
    draggingRef.current = true;
    onCellDragStart(day, slot);

    // Build floating ghost that follows the cursor
    const rect = el.getBoundingClientRect();
    dragOffsetRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const ghost = el.cloneNode(true) as HTMLDivElement;
    ghost.style.cssText = `
      position: fixed;
      left: ${rect.left}px;
      top: ${rect.top}px;
      width: ${rect.width}px;
      pointer-events: none;
      opacity: 0.9;
      z-index: 9999;
      transform: rotate(2deg) scale(1.05);
      box-shadow: 0 8px 24px rgba(0,0,0,0.18);
      border-radius: 6px;
      transition: none;
    `;
    document.body.appendChild(ghost);
    ghostRef.current = ghost;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || !ghostRef.current) return;
    const { x, y } = dragOffsetRef.current;
    ghostRef.current.style.left = `${e.clientX - x}px`;
    ghostRef.current.style.top = `${e.clientY - y}px`;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    removeGhost();
    (e.currentTarget as HTMLDivElement).style.cursor = "grab";
    (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);

    // Find which table cell is under the cursor at release
    const els = document.elementsFromPoint(e.clientX, e.clientY);
    const targetTd = els.find(
      (el) => el instanceof HTMLTableCellElement && el.hasAttribute("data-day"),
    ) as HTMLTableCellElement | undefined;

    if (targetTd && onCellDrop) {
      const targetDay = Number(targetTd.dataset.day) as Weekday;
      const targetSlot = Number(targetTd.dataset.slot);
      onCellDrop(targetDay, targetSlot);
    } else {
      onDragEnd?.();
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    removeGhost();
    (e.currentTarget as HTMLDivElement).style.cursor = "grab";
    onDragEnd?.();
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <CardTitle className="text-base">{title}</CardTitle>
          <span className="whitespace-nowrap text-sm text-muted-foreground">
            {weeklyHours} {weeklyHours === 1 ? "Wochenstunde" : "Wochenstunden"}
          </span>
        </div>
        <div className="flex">
          <ExportButtons
            subject={title}
            variant="ghost"
            size="sm"
            disabled={entries.length === 0}
            onExport={onExport}
          />
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse table-fixed">
            <thead>
              <tr className="bg-muted/50">
                <th className="text-left p-2 font-medium border-b border-r w-16">Std.</th>
                {WEEKDAYS.map((wd) => (
                  <th key={wd.value} className="text-center p-2 font-medium border-b border-r">
                    {wd.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: maxSlot }, (_, i) => i + 1).map((slot) => (
                <tr key={slot} className="border-b">
                  <td className="p-2 text-center font-medium text-muted-foreground border-r bg-muted/20">
                    {slot}.
                  </td>
                  {([1, 2, 3, 4, 5] as Weekday[]).map((day) => {
                    const lessons = entries.filter((e) => e.day === day && e.slot === slot);
                    const ds = cellDragState ? cellDragState(day, slot) : null;
                    const isValidTarget = ds === "valid-target";
                    return (
                      <td
                        key={day}
                        data-day={day}
                        data-slot={slot}
                        className={`p-1 border-r align-top transition-colors${isValidTarget ? " bg-blue-50" : ""}`}
                      >
                        {lessons.length > 0 ? (
                          <div
                            className={`rounded ${TILE_HEIGHT}${ds === "source" ? " opacity-50" : ds === "valid-target" ? " ring-2 ring-blue-400" : ""}`}
                            onPointerDown={onCellDragStart ? (e) => handlePointerDown(e, day, slot) : undefined}
                            onPointerMove={onCellDragStart ? handlePointerMove : undefined}
                            onPointerUp={onCellDragStart ? handlePointerUp : undefined}
                            onPointerCancel={onCellDragStart ? handlePointerCancel : undefined}
                            style={onCellDragStart ? { cursor: "grab", userSelect: "none" } : undefined}
                          >
                            {renderCell(lessons)}
                          </div>
                        ) : (
                          <div className={TILE_HEIGHT} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
