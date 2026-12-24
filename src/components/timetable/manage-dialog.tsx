import { useState } from "react";
import { Check, Pencil, Share2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Timetable } from "@/types";

interface ManageDialogProps {
  timetables: Timetable[];
  activeId?: number;
  onClose: () => void;
  onRename: (timetable: Timetable, name: string) => Promise<void>;
  onShare: (timetable: Timetable) => void;
  onDelete: (ids: number[]) => Promise<void>;
}

/** Lists all timetables to rename, share or delete them. */
export function ManageDialog({
  timetables,
  activeId,
  onClose,
  onRename,
  onShare,
  onDelete,
}: Readonly<ManageDialogProps>) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);

  const deleteLabel = selected.size > 0 ? `${selected.size} Löschen` : "Löschen";

  const toggleSelect = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const handleRename = async (timetable: Timetable) => {
    const name = editing?.name.trim();
    if (!name) return;
    if (name !== timetable.name) await onRename(timetable, name);
    setEditing(null);
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDelete([...selected]);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-xl"
        // Escape ends the renaming first and closes the dialog only after that
        onEscapeKeyDown={(e) => {
          if (!editing) return;
          e.preventDefault();
          setEditing(null);
        }}
      >
        <DialogHeader>
          <DialogTitle>Stundenpläne verwalten</DialogTitle>
          <DialogDescription>
            Umbenennen, als Datei für ein anderes Gerät weitergeben oder löschen
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
          {timetables.map((t) =>
            editing?.id === t.id ? (
              <form
                key={t.id}
                className="flex items-center gap-1 p-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRename(t);
                }}
              >
                <Input
                  autoFocus
                  aria-label="Name des Stundenplans"
                  value={editing.name}
                  onChange={(e) => setEditing({ id: t.id, name: e.target.value })}
                />
                <Button
                  type="submit"
                  variant="ghost"
                  size="icon"
                  title="Namen speichern"
                  disabled={!editing.name.trim()}
                >
                  <Check className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Umbenennen abbrechen"
                  onClick={() => setEditing(null)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </form>
            ) : (
              <div key={t.id} className="flex items-center gap-1 rounded-md hover:bg-muted/50">
                <label className="flex flex-1 min-w-0 items-center gap-3 p-2 cursor-pointer select-none">
                  <Checkbox
                    checked={selected.has(t.id)}
                    onCheckedChange={() => toggleSelect(t.id)}
                  />
                  <span className="text-sm flex-1 min-w-0 truncate" title={t.name}>
                    {t.name}
                  </span>
                  {activeId === t.id && (
                    <span className="text-xs text-primary font-medium shrink-0">Aktiv</span>
                  )}
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  title={`${t.name} umbenennen`}
                  onClick={() => setEditing({ id: t.id, name: t.name })}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  title={`${t.name} als Datei weitergeben`}
                  onClick={() => onShare(t)}
                >
                  <Share2 className="h-4 w-4" />
                </Button>
              </div>
            ),
          )}
        </div>
        <div className="flex items-center justify-between pt-1">
          <button
            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            onClick={() =>
              setSelected(
                selected.size === timetables.length
                  ? new Set()
                  : new Set(timetables.map((t) => t.id)),
              )
            }
          >
            {selected.size === timetables.length ? "Auswahl aufheben" : "Alle auswählen"}
          </button>
          <span className="text-xs text-muted-foreground">{selected.size} ausgewählt</span>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Schließen
          </Button>
          <Button
            variant="destructive"
            disabled={selected.size === 0 || deleting}
            onClick={handleDelete}
          >
            <Trash2 className="h-4 w-4" />
            {deleting ? "Löschen..." : deleteLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
