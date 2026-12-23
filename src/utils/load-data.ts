import { toast } from "@/hooks/use-toast";

/** Loads everything a page needs when it opens and reports if that fails. */
export function loadData(...loaders: (() => Promise<void>)[]): void {
  Promise.all(loaders.map((load) => load())).catch((err: unknown) => {
    toast({ variant: "destructive", title: "Fehler beim Laden", description: String(err) });
  });
}
