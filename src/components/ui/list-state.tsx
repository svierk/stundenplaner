import type { ReactNode } from "react";
import { Plus, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ListStateProps {
  loading: boolean;
  isEmpty: boolean;
  icon: LucideIcon;
  emptyText: string;
  createLabel: string;
  onCreate: () => void;
  children: ReactNode;
}

/** Shows the list, or a placeholder while it is loading or still empty. */
export function ListState({
  loading,
  isEmpty,
  icon: Icon,
  emptyText,
  createLabel,
  onCreate,
  children,
}: Readonly<ListStateProps>) {
  if (loading) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
        Laden...
      </div>
    );
  }
  if (!isEmpty) return children;
  return (
    <div className="flex flex-col items-center justify-center h-48 gap-3 text-gray-400 border border-gray-200 rounded-lg bg-white">
      <Icon className="h-8 w-8 opacity-30" />
      <p className="text-sm">{emptyText}</p>
      <Button variant="outline" size="sm" onClick={onCreate}>
        <Plus className="h-4 w-4" />
        {createLabel}
      </Button>
    </div>
  );
}
