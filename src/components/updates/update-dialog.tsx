import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useUpdateStore } from "@/stores/update-store";
import { version as installedVersion } from "../../../package.json";

const DOWNLOAD_PAGE = "github.com/svierk/stundenplaner/releases/latest";

function Status() {
  const { status, version, installable, progress } = useUpdateStore();
  switch (status) {
    case "available":
      return (
        <>
          <p className="font-medium">Version {version} ist verfügbar.</p>
          {!installable && (
            <p>
              Laden Sie die neue Version herunter, beenden Sie die App und installieren Sie sie über
              die alte. Ihre Daten bleiben erhalten.
            </p>
          )}
        </>
      );
    case "downloading":
      return (
        <>
          <p>Version {version} wird heruntergeladen. Sie können währenddessen weiterarbeiten.</p>
          <div
            role="progressbar"
            aria-label="Fortschritt"
            aria-valuenow={progress}
            className="h-2 overflow-hidden rounded-full bg-gray-200"
          >
            <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
          </div>
        </>
      );
    case "downloaded":
      return (
        <>
          <p className="font-medium">Version {version} ist heruntergeladen.</p>
          <p>
            Zum Installieren startet die App neu. Speichern Sie vorher offene Eingaben. Ihre Daten
            werden gesichert und bleiben erhalten.
          </p>
        </>
      );
    case "installing":
      return <p>Version {version} wird installiert. Die App startet gleich neu.</p>;
    case "installation-failed":
      return (
        <p>
          Das Update konnte nicht installiert werden. Ihre Daten sind unverändert. Sie können die
          neue Version auch selbst herunterladen und installieren.
        </p>
      );
    case "current":
      return <p>Die App ist auf dem neuesten Stand.</p>;
    case "search-failed":
      return <p>Die Suche ist fehlgeschlagen. Möglicherweise besteht keine Internetverbindung.</p>;
    default:
      return <p>Suche nach Updates …</p>;
  }
}

/** What the user can do next, besides closing the dialog. */
function NextStep() {
  const { status, installable, search, download, install } = useUpdateStore();
  const { toast } = useToast();

  const openDownloadPage = async () => {
    try {
      await openUrl(`https://${DOWNLOAD_PAGE}`);
    } catch {
      toast({
        variant: "destructive",
        title: "Die Download-Seite konnte nicht geöffnet werden",
        description: DOWNLOAD_PAGE,
      });
    }
  };

  if (status === "available" && installable)
    return <Button onClick={download}>Herunterladen</Button>;
  if (status === "available" || status === "installation-failed")
    return <Button onClick={openDownloadPage}>Zur Download-Seite</Button>;
  if (status === "downloaded")
    return <Button onClick={install}>Installieren und neu starten</Button>;
  if (status === "search-failed") return <Button onClick={search}>Erneut suchen</Button>;
  return null;
}

/** Looks for updates when it opens. The child is the button that opens it. */
export function UpdateDialog({ children }: Readonly<{ children: ReactNode }>) {
  const { automatic, setAutomatic, search } = useUpdateStore();

  return (
    <Dialog onOpenChange={(open) => open && void search()}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Updates</DialogTitle>
          <DialogDescription>Installiert ist Version {installedVersion}.</DialogDescription>
        </DialogHeader>
        <div aria-live="polite" className="space-y-3 text-sm">
          <Status />
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="automatic-updates"
            checked={automatic}
            onCheckedChange={(checked) => setAutomatic(checked === true)}
          />
          <Label htmlFor="automatic-updates">Beim Start automatisch nach Updates suchen</Label>
        </div>
        <DialogFooter>
          <NextStep />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
