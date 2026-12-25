import { createLucideIcon } from "lucide-react";

// Line version of the app icon: days side by side, lessons of different length below.
export const TimetableIcon = createLucideIcon("Timetable", [
  ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2", key: "sheet" }],
  ["path", { d: "M3 8h18", key: "header" }],
  ["path", { d: "M12 8v13", key: "days" }],
  ["path", { d: "M3 16.5h9", key: "lesson-1" }],
  ["path", { d: "M12 12.5h9", key: "lesson-2" }],
]);
