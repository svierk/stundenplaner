import { ChevronUp, ChevronDown, ChevronsUpDown } from "lucide-react";

interface SortHeaderProps {
  label: string;
  sortKey: string;
  currentKey: string;
  currentDir: "asc" | "desc";
  onSort: (key: string) => void;
}

export function SortHeader({
  label,
  sortKey,
  currentKey,
  currentDir,
  onSort,
}: Readonly<SortHeaderProps>) {
  const isActive = currentKey === sortKey;
  const ActiveIcon = currentDir === "asc" ? ChevronUp : ChevronDown;
  return (
    <th
      className="text-left p-3 font-medium cursor-pointer select-none hover:bg-gray-100 transition-colors"
      onClick={() => onSort(sortKey)}
    >
      <span className="flex items-center gap-1">
        {label}
        {isActive ? (
          <ActiveIcon className="h-3.5 w-3.5 text-primary" />
        ) : (
          <ChevronsUpDown className="h-3.5 w-3.5 text-gray-400 opacity-60" />
        )}
      </span>
    </th>
  );
}
