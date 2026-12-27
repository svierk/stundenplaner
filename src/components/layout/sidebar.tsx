import { NavLink } from "react-router-dom";
import {
  BookOpen,
  CircleQuestionMark,
  Download,
  Users,
  GraduationCap,
  Settings,
  LayoutGrid,
} from "lucide-react";
import { TimetableIcon } from "@/components/ui/timetable-icon";
import { UpdateDialog } from "@/components/updates/update-dialog";
import { cn } from "@/lib/utils";
import { useUpdateStore } from "@/stores/update-store";
import { openPage } from "@/utils/open-page";
import { version } from "../../../package.json";
import logo from "../../../src-tauri/icons/icon.svg";

const DOCUMENTATION = "svierk.github.io/stundenplaner";

const navItems = [
  { to: "/", label: "Dashboard", icon: LayoutGrid, end: true },
  { to: "/subjects", label: "Fächer", icon: BookOpen },
  { to: "/teachers", label: "Lehrkräfte", icon: Users },
  { to: "/classes", label: "Klassen", icon: GraduationCap },
  { to: "/timetable", label: "Stundenplan", icon: TimetableIcon },
  { to: "/settings", label: "Einstellungen", icon: Settings },
];

export function Sidebar() {
  const updateVersion = useUpdateStore((state) => state.version);

  return (
    <aside className="flex h-full w-56 flex-col border-r border-gray-200 bg-white shadow-sm">
      <div className="flex h-14 items-center gap-2.5 border-b border-gray-200 px-4">
        <img src={logo} alt="" className="h-8 w-8" />
        <span className="font-semibold text-sm tracking-tight text-gray-900">Stundenplaner</span>
      </div>
      <nav className="flex flex-col gap-0.5 p-3 flex-1">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-150 cursor-pointer",
                isActive
                  ? "bg-primary text-white shadow-sm"
                  : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
              )
            }
          >
            {({ isActive }) => (
              <>
                <item.icon
                  className={cn("h-4 w-4 shrink-0", isActive ? "text-white" : "text-gray-400")}
                />
                {item.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-gray-200 px-4 py-3">
        {updateVersion && (
          <UpdateDialog>
            <button className="mb-2 flex cursor-pointer items-center gap-2 text-sm font-medium text-primary hover:underline">
              <Download className="h-4 w-4 shrink-0" />
              Update verfügbar
            </button>
          </UpdateDialog>
        )}
        <button
          onClick={() => openPage("Dokumentation", DOCUMENTATION)}
          className="mb-2 flex cursor-pointer items-center gap-2 text-sm font-medium text-gray-600 hover:text-gray-900 hover:underline"
        >
          <CircleQuestionMark className="h-4 w-4 shrink-0 text-gray-400" />
          Dokumentation
        </button>
        <p className="text-xs text-gray-400">v{version}</p>
      </div>
    </aside>
  );
}
