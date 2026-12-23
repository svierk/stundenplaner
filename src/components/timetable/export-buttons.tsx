import { Download } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

export type ExportFormat = "xlsx" | "pdf";

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "xlsx", label: "Excel" },
  { value: "pdf", label: "PDF" },
];

/** One button per file format. `subject` says in the tooltip what is exported. */
export function ExportButtons({
  subject,
  onExport,
  ...buttonProps
}: {
  subject: string;
  onExport: (format: ExportFormat) => void;
} & Pick<ButtonProps, "variant" | "size" | "disabled">) {
  return FORMATS.map(({ value, label }) => (
    <Button
      key={value}
      title={`${subject} als ${label}-Datei exportieren`}
      onClick={() => onExport(value)}
      {...buttonProps}
    >
      <Download className="h-4 w-4" />
      {label}
    </Button>
  ));
}
