import { confirm } from "@tauri-apps/plugin-dialog";

/**
 * Asks before an action that cannot be undone. The answer has to be awaited.
 *
 * `window.confirm` must not be used instead: Tauri replaces it with a function that returns
 * a promise, so a condition would always be met before the user has answered.
 */
export const confirmAction = (question: string, action: string): Promise<boolean> =>
  confirm(question, { kind: "warning", okLabel: action, cancelLabel: "Abbrechen" });
