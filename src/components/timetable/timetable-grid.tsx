import { useRef, type ReactNode } from "react";
import { ExportButtons, type ExportFormat } from "@/components/timetable/export-buttons";
import { TILE_HEIGHT } from "@/components/timetable/lesson-tile";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { countWeeklyHours } from "@/utils/timetable-plan";
import { WEEKDAYS } from "@/types";
import type { TimetableEntry, Weekday } from "@/types";

interface TimetableGridProps {
  title: string;
  /** Further information about the class or teacher. */
  note?: string;
  onExport: (format: ExportFormat) => void;
  entries: TimetableEntry[];
  maxSlot: number;
  renderCell: (lessons: TimetableEntry[]) => ReactNode;
  onCellDragStart?: (day: Weekday, slot: number) => void;
  onCellDrop?: (day: Weekday, slot: number) => void;
  onDragEnd?: () => void;
  cellDragState?: (day: Weekday, slot: number) => DragState | null;
}

type DragState = "source" | "valid-target";

const DRAG_STYLES: Record<DragState, string> = {
  source: " opacity-50",
  "valid-target": " ring-2 ring-blue-400",
};

/** The timetable of a class or teacher. Lessons can be dragged if `onCellDragStart` is set. */
export function TimetableGrid({
  title,
  note,
  onExport,
  entries,
  maxSlot,
  renderCell,
  onCellDragStart,
  onCellDrop,
  onDragEnd,
  cellDragState,
}: Readonly<TimetableGridProps>) {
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
      (el) => el instanceof HTMLTableCellElement && el.dataset.day !== undefined,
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
          {note && <span className="text-sm text-muted-foreground">{note}</span>}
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
                  {WEEKDAYS.map(({ value: day }) => {
                    const lessons = entries.filter((e) => e.day === day && e.slot === slot);
                    const dragState = cellDragState?.(day, slot);
                    const isTarget = dragState === "valid-target";
                    return (
                      <td
                        key={day}
                        data-day={day}
                        data-slot={slot}
                        className={`p-1 border-r align-top transition-colors${isTarget ? " bg-blue-50" : ""}`}
                      >
                        {lessons.length > 0 ? (
                          <div
                            className={`rounded ${TILE_HEIGHT}${dragState ? DRAG_STYLES[dragState] : ""}`}
                            onPointerDown={
                              onCellDragStart ? (e) => handlePointerDown(e, day, slot) : undefined
                            }
                            onPointerMove={onCellDragStart ? handlePointerMove : undefined}
                            onPointerUp={onCellDragStart ? handlePointerUp : undefined}
                            onPointerCancel={onCellDragStart ? handlePointerCancel : undefined}
                            style={
                              onCellDragStart ? { cursor: "grab", userSelect: "none" } : undefined
                            }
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
