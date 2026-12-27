import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "@/hooks/use-toast";

/** Opens a page in the browser. If that fails, the message names the address to type in. */
export async function openPage(name: string, address: string): Promise<void> {
  try {
    await openUrl(`https://${address}`);
  } catch {
    toast({
      variant: "destructive",
      title: `Die ${name} konnte nicht geöffnet werden`,
      description: address,
    });
  }
}
