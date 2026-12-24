import type { LessonPart } from "./lesson-parts";

/** All tiles and empty cells have the same height, which fits three lines of text. */
export const TILE_HEIGHT = "h-[3.25rem]";

/**
 * Content of a timetable cell. One or two subjects stand side by side with two lines each,
 * three or more share the same height with one line each.
 */
export function LessonTile({ parts }: Readonly<{ parts: LessonPart[] }>) {
  const isStacked = parts.length > 2;
  return (
    <div
      className={`flex h-full overflow-hidden rounded border text-xs leading-4 ${
        isStacked ? "flex-col divide-y" : "divide-x"
      } ${
        parts.every((p) => p.isHighlighted)
          ? "border-emerald-300 divide-emerald-300"
          : "border-primary/20 divide-primary/20"
      }`}
    >
      {parts.map((part) => (
        <div
          key={part.tooltip}
          title={part.tooltip}
          className={`flex min-h-0 min-w-0 flex-1 px-1.5 ${
            isStacked ? "items-center justify-between gap-1" : "flex-col justify-center"
          } ${part.isHighlighted ? "bg-emerald-50" : "bg-primary/10"}`}
        >
          <div className="truncate font-medium">{part.subject}</div>
          <div className={`text-muted-foreground ${isStacked ? "shrink-0" : "line-clamp-2"}`}>
            {part.detail}
            {part.colleague && (
              <span className={part.isHighlighted ? "text-emerald-700" : "text-primary"}>
                {" "}
                {part.colleague}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
