import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

/** Filters a list while typing. */
export function SearchField({
  label,
  value,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
}>) {
  return (
    <div className="relative max-w-sm">
      <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
      <Input
        type="search"
        aria-label={label}
        placeholder={`${label}...`}
        className="bg-white pl-9"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Table row that is shown if the search finds nothing. */
export function NoMatchesRow({ search, colSpan }: Readonly<{ search: string; colSpan: number }>) {
  return (
    <tr className="border-t">
      <td colSpan={colSpan} className="p-6 text-center text-muted-foreground">
        Keine Treffer für „{search.trim()}“
      </td>
    </tr>
  );
}
