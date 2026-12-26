import * as Popover from "@radix-ui/react-popover";
import { CircleQuestionMark } from "lucide-react";
import { SETTING_HELP, STRICTNESS_LABEL, type SettingId } from "./setting-help";

/** Question mark next to a setting. Explains what the setting changes in the timetable. */
export function HelpButton({ setting }: Readonly<{ setting: SettingId }>) {
  const { title, text, strictness } = SETTING_HELP[setting];
  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        aria-label={`Hilfe zu: ${title}`}
        className="inline-flex shrink-0 cursor-pointer rounded-full align-middle text-gray-400 transition-colors hover:text-primary focus-visible:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-primary"
      >
        <CircleQuestionMark className="h-4 w-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={12}
          aria-label={title}
          className="z-50 w-80 space-y-2 rounded-lg border border-gray-200 bg-white p-3 text-sm font-normal text-gray-700 shadow-lg outline-none"
        >
          <p className="font-medium text-gray-900">{title}</p>
          <p className="leading-relaxed">{text}</p>
          <p className="border-t border-gray-100 pt-2 text-xs text-muted-foreground">
            {STRICTNESS_LABEL[strictness]}
          </p>
          <Popover.Arrow className="fill-white" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
