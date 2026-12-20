import { FileTextIcon, UploadIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A file to read, dropped on the box or chosen with its button. The one place outside the kit's inputs that asks the
 * browser for a file: the page gets the file and keeps nothing of the control. `fileName` is the one last read, which
 * the box shows in place of its hint; `children` sit beside the button (a template to download, say).
 */
export function FileDrop({
  accept,
  onFile,
  fileName,
  label,
  hint = "Drop a file here, or",
  children,
}: {
  /** As the input's `accept`: extensions and types. */
  accept: string;
  onFile: (file: File) => void;
  fileName?: string | null;
  /** What the box is for, read out with it. */
  label: string;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      role="group"
      aria-label={label}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-dashed border-input p-4 text-center",
        over && "border-primary bg-accent",
      )}
    >
      {fileName ? (
        <p className="flex items-center gap-2 text-sm">
          <FileTextIcon aria-hidden="true" className="size-4" />
          {fileName}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{hint}</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => picker.current?.click()}
          icon={<UploadIcon />}
        >
          Choose a file
        </Button>
        {children}
      </div>
      <input
        ref={picker}
        type="file"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        accept={accept}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}
