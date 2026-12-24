import { useEffect, useState } from "react";
import { Plus, Pencil, Trash2, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ClassForm } from "@/components/classes/class-form";
import { useClassStore } from "@/stores/class-store";
import { useTeacherStore } from "@/stores/teacher-store";
import { useToast } from "@/hooks/use-toast";
import { confirmAction } from "@/utils/confirm-action";
import { loadData } from "@/utils/load-data";
import { NoMatchesRow, SearchField } from "@/components/ui/search-field";
import { SortHeader } from "@/components/ui/sort-header";
import { matchesSearch } from "@/utils/search";
import type { SchoolClass } from "@/types";

export function ClassesPage() {
  const { classes, loading, fetch, create, update, remove } = useClassStore();
  const { teachers, fetch: fetchTeachers } = useTeacherStore();
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SchoolClass | undefined>();
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const handleSort = (key: string) => {
    if (key === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const sorted = [...classes].sort((a, b) => {
    const dir = sortDir === "asc" ? 1 : -1;
    switch (sortKey) {
      case "name":
        return a.name.localeCompare(b.name) * dir;
      case "teacher": {
        const ta = teachers.find((t) => t.own_class_id === a.id)?.last_name ?? "";
        const tb = teachers.find((t) => t.own_class_id === b.id)?.last_name ?? "";
        return ta.localeCompare(tb) * dir;
      }
      case "grade":
        return (a.grade_level - b.grade_level) * dir;
      case "free":
        return ((a.allow_free_periods ? 1 : 0) - (b.allow_free_periods ? 1 : 0)) * dir;
      default:
        return 0;
    }
  });

  const teacherOf = (cls: SchoolClass) => teachers.find((t) => t.own_class_id === cls.id);

  const visible = sorted.filter((cls) => {
    const teacher = teacherOf(cls);
    return matchesSearch(search, [
      cls.name,
      `Klasse ${cls.grade_level}`,
      teacher?.first_name,
      teacher?.last_name,
    ]);
  });

  useEffect(() => {
    loadData(fetch, fetchTeachers);
  }, [fetch, fetchTeachers]);

  const handleCreate = async (data: Parameters<typeof create>[0]) => {
    try {
      await create(data);
      // Otherwise the search could hide the new entry
      setSearch("");
      toast({ title: "Klasse erstellt" });
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler beim Erstellen", description: String(err) });
      throw err;
    }
  };

  const handleUpdate = async (data: Parameters<typeof create>[0]) => {
    if (!editing) return;
    try {
      await update(editing.id, data);
      toast({ title: "Klasse aktualisiert" });
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler beim Speichern", description: String(err) });
      throw err;
    }
  };

  const handleDelete = async (cls: SchoolClass) => {
    try {
      if (!(await confirmAction(`Klasse "${cls.name}" wirklich löschen?`, "Löschen"))) return;
      await remove(cls.id);
      toast({ title: "Klasse gelöscht" });
    } catch (err) {
      toast({ variant: "destructive", title: "Fehler beim Löschen", description: String(err) });
    }
  };

  const openEdit = (cls: SchoolClass) => {
    setEditing(cls);
    setDialogOpen(true);
  };

  const closeDialog = () => {
    setDialogOpen(false);
    setEditing(undefined);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Klassen</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Schulklassen konfigurieren und verwalten
          </p>
        </div>
        <Button onClick={() => setDialogOpen(true)}>
          <Plus className="h-4 w-4" />
          Neue Klasse
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
          Laden...
        </div>
      ) : classes.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 gap-3 text-gray-400 border border-gray-200 rounded-lg bg-white">
          <GraduationCap className="h-8 w-8 opacity-30" />
          <p className="text-sm">Noch keine Klassen angelegt</p>
          <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4" />
            Erste Klasse anlegen
          </Button>
        </div>
      ) : (
        <>
          <SearchField label="Suche nach Klasse" value={search} onChange={setSearch} />
          <div className="rounded-lg border border-gray-200 overflow-hidden bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <SortHeader
                    label="Klasse"
                    sortKey="name"
                    currentKey={sortKey}
                    currentDir={sortDir}
                    onSort={handleSort}
                  />
                  <SortHeader
                    label="Klassenleitung"
                    sortKey="teacher"
                    currentKey={sortKey}
                    currentDir={sortDir}
                    onSort={handleSort}
                  />
                  <SortHeader
                    label="Stufe"
                    sortKey="grade"
                    currentKey={sortKey}
                    currentDir={sortDir}
                    onSort={handleSort}
                  />
                  <SortHeader
                    label="Freistunden"
                    sortKey="free"
                    currentKey={sortKey}
                    currentDir={sortDir}
                    onSort={handleSort}
                  />
                  <th className="p-3 w-24"></th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && <NoMatchesRow search={search} colSpan={5} />}
                {visible.map((cls) => (
                  <tr
                    key={cls.id}
                    className="border-t hover:bg-blue-50/60 transition-colors cursor-default"
                  >
                    <td className="p-3 font-medium">{cls.name}</td>
                    <td className="p-3 text-muted-foreground">
                      {(() => {
                        const t = teacherOf(cls);
                        return t ? `${t.last_name}, ${t.first_name}` : "–";
                      })()}
                    </td>
                    <td className="p-3">
                      <Badge variant="secondary">Klasse {cls.grade_level}</Badge>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      {cls.allow_free_periods ? "Ja" : "Nein"}
                    </td>
                    <td className="p-3">
                      <div className="flex gap-1 justify-end">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${cls.name} bearbeiten`}
                          onClick={() => openEdit(cls)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${cls.name} löschen`}
                          onClick={() => handleDelete(cls)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Mounted anew each time, so that it starts without the previous input */}
      {dialogOpen && (
        <ClassForm
          onClose={closeDialog}
          onSubmit={editing ? handleUpdate : handleCreate}
          initial={editing}
        />
      )}
    </div>
  );
}
