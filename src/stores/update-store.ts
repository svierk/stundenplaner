import { create } from "zustand";
import { BundleType, getBundleType } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";

export type UpdateStatus =
  | "unknown"
  | "searching"
  | "current"
  | "available"
  | "search-failed"
  | "downloading"
  | "downloaded"
  | "installing"
  | "installation-failed";

interface UpdateStore {
  status: UpdateStatus;
  /** The version of the update, or an empty text if none is known. */
  version: string;
  /** Whether the app can install the update itself. */
  installable: boolean;
  /** How much of the update is downloaded, in percent. */
  progress: number;
  /** Whether the app looks for updates when it starts. */
  automatic: boolean;
  start: () => Promise<void>;
  search: () => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  setAutomatic: (automatic: boolean) => void;
}

// A firewall that drops the request must not keep the user waiting for long
const SEARCH_TIMEOUT = 10_000;

const AUTOMATIC_KEY = "checkForUpdates";

/** During these steps, a search would discard what is already there. */
const KEEPS_UPDATE: UpdateStatus[] = [
  "searching",
  "available",
  "downloading",
  "downloaded",
  "installing",
];

/** On Linux, updates are up to the package manager. */
const INSTALLABLE = [BundleType.Nsis, BundleType.App];

/**
 * Looks for a new version of the app and installs it. The functions never throw: the app has
 * to work without a connection to the internet, so a failure is only a status.
 */
export const useUpdateStore = create<UpdateStore>((set, get) => {
  let update: Update | null = null;

  return {
    status: "unknown",
    version: "",
    installable: false,
    progress: 0,
    // Belongs to the device and not to the school, so it is not part of the database
    automatic: localStorage.getItem(AUTOMATIC_KEY) !== "false",

    start: async () => {
      if (get().automatic && get().status === "unknown") await get().search();
    },

    search: async () => {
      if (KEEPS_UPDATE.includes(get().status)) return;
      set({ status: "searching" });
      try {
        update = await check({ timeout: SEARCH_TIMEOUT });
        const installable = !!update && INSTALLABLE.includes(await getBundleType());
        set({
          status: update ? "available" : "current",
          version: update?.version ?? "",
          installable,
        });
      } catch {
        set({ status: "search-failed" });
      }
    },

    download: async () => {
      if (!update || get().status !== "available") return;
      set({ status: "downloading", progress: 0 });
      let size = 0;
      let received = 0;
      try {
        await update.download((event) => {
          if (event.event === "Started") size = event.data.contentLength ?? 0;
          if (event.event !== "Progress" || size === 0) return;
          received += event.data.chunkLength;
          const progress = Math.min(100, Math.round((received / size) * 100));
          if (progress !== get().progress) set({ progress });
        });
        set({ status: "downloaded" });
      } catch {
        set({ status: "installation-failed" });
      }
    },

    install: async () => {
      if (!update || get().status !== "downloaded") return;
      set({ status: "installing" });
      try {
        await invoke("back_up_database");
        // On Windows, the installer ends the app here and starts the new version itself
        await update.install();
        await invoke("restart_app");
      } catch {
        set({ status: "installation-failed" });
      }
    },

    setAutomatic: (automatic) => {
      localStorage.setItem(AUTOMATIC_KEY, String(automatic));
      set({ automatic });
    },
  };
});
