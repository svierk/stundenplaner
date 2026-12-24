import { useState } from "react";
import { AlertTriangle, ChevronDown } from "lucide-react";

/** The warnings of a timetable, collapsed at first. */
export function WarningsPanel({ warnings }: Readonly<{ warnings: string[] }>) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 overflow-hidden">
      <button
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        className="w-full flex items-center justify-between px-3 py-2.5 text-amber-800 hover:bg-amber-100 transition-colors"
      >
        <div className="flex items-center gap-2 font-medium text-sm">
          <AlertTriangle className="h-4 w-4" />
          {warnings.length} {warnings.length === 1 ? "Warnung" : "Warnungen"}
        </div>
        <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>
      {isOpen && (
        <div className="border-t border-amber-200 px-3 py-2 space-y-1">
          {warnings.map((warning) => (
            <p key={warning} className="text-sm text-amber-700 pl-6">
              {warning}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
