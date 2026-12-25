import { useEffect, useRef, useState } from "react";
import { Play, Trash2, Loader2, Settings2, Table2, Upload } from "lucide-react";
import { ExportButtons, type ExportFormat } from "@/components/timetable/export-buttons";
import { getClassParts, getTeacherParts } from "@/components/timetable/lesson-parts";
import { LessonTile } from "@/components/timetable/lesson-tile";
import { ManageDialog } from "@/components/timetable/manage-dialog";
import { TimetableGrid } from "@/components/timetable/timetable-grid";
import { WarningsPanel } from "@/components/timetable/warnings-panel";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TimetableIcon } from "@/components/ui/timetable-icon";
import { useSubjectStore } from "@/stores/subject-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { useClassStore } from "@/stores/class-store";
import { useTimetableStore } from "@/stores/timetable-store";
import { useGradeLevelStore } from "@/stores/grade-level-store";
import { useToast } from "@/hooks/use-toast";
import { getClassTeachers } from "@/utils/class-teachers";
import { confirmAction } from "@/utils/confirm-action";
import { loadData } from "@/utils/load-data";
import { generateTimetable } from "@/utils/scheduler";
import { isValidSwap } from "@/utils/swap-lessons";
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
  getClassEntries,
  getClassPlans,
  getExportFileName,
  getFileName,
  getTeacherEntries,
  getTeacherPlans,
  type Plan,
} from "@/utils/timetable-plan";
import type { SchoolClass, Teacher, Timetable, TimetableEntry } from "@/types";

const TIMETABLE_FILE_FILTER = { name: "Stundenplan", extensions: [TIMETABLE_FILE_EXTENSION] };

export function TimetablePage() {
  const { subjects, fetch: fetchSubjects } = useSubjectStore();
  const { teachers, fetch: fetchTeachers } = useTeacherStore();
  const { classes, fetch: fetchClasses } = useClassStore();
  const {
    timetables,
    activeTimetable,
    loading,
    fetch: fetchTimetables,
    save: saveTimetable,
    rename,
    remove,
    removeMany,
    setActive,
    swapEntries,
  } = useTimetableStore();
  const { configs: gradeLevelConfigs, fetch: fetchGradeLevelConfigs } = useGradeLevelStore();
  const { toast } = useToast();

  const [generating, setGenerating] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [schoolYear, setSchoolYear] = useState(
    `${new Date().getFullYear()}/${new Date().getFullYear() + 1}`,
  );
  const [viewMode, setViewMode] = useState<"classes" | "teachers">("classes");
  const [selectedClassName, setSelectedClassName] = useState<string>("all");
  const [selectedTeacherAbbr, setSelectedTeacherAbbr] = useState<string>("all");
  const [dragEntry, setDragEntry] = useState<TimetableEntry | null>(null);
  // Ref so onCellDrop always reads the current entry regardless of closure age
  const dragEntryRef = useRef<TimetableEntry | null>(null);

  useEffect(() => {
    loadData(fetchSubjects, fetchTeachers, fetchClasses, fetchTimetables, fetchGradeLevelConfigs);
  }, [fetchSubjects, fetchTeachers, fetchClasses, fetchTimetables, fetchGradeLevelConfigs]);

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
      const date = now.toLocaleDateString("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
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
    try {
      const question = `Stundenplan "${timetable.name}" wirklich löschen?`;
      if (!(await confirmAction(question, "Löschen"))) return;
      await remove(timetable.id);
      toast({ title: "Stundenplan gelöscht" });
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler beim Löschen", description: String(err) });
    }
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
      toast({
        variant: "destructive",
        title: "Speichern fehlgeschlagen",
        description: String(err),
      });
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
        !(await confirmAction(
          `Stundenplan "${file.name}" importieren?\n\n${notes.join("\n\n")}`,
          "Importieren",
        ))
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
    selectedClassName === "all" ? classes : classes.filter((c) => c.name === selectedClassName);

  const displayedTeachers =
    selectedTeacherAbbr === "all"
      ? teachers
      : teachers.filter((t) => t.abbreviation === selectedTeacherAbbr);

  const describeClassTeachers = (cls: SchoolClass) => {
    const names = getClassTeachers(teachers, cls).map((t) => `${t.first_name} ${t.last_name}`);
    return names.length > 0 ? `Klassenleitung: ${names.join(", ")}` : undefined;
  };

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
            {generating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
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

      {activeTimetable && activeTimetable.warnings.length > 0 && (
        <WarningsPanel key={activeTimetable.id} warnings={activeTimetable.warnings} />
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

            <Button variant="ghost" size="sm" onClick={() => handleDelete(activeTimetable)}>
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
                      note={describeClassTeachers(cls)}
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
                          toast({
                            variant: "destructive",
                            title: "Fehler beim Tauschen",
                            description: String(err),
                          });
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
                      renderCell={(lessons) => (
                        <LessonTile parts={getTeacherParts(lessons, teacher.id)} />
                      )}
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
              <TimetableIcon className="h-8 w-8 opacity-30" />
              <p className="text-sm">Kein Stundenplan ausgewählt</p>
              <p className="text-xs opacity-60">
                Nutze den Button oben rechts, um einen neuen Stundenplan zu generieren.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
