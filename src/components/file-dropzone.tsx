"use client";

import { Upload, X } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatFileSize } from "@/lib/format";
import { cn } from "@/lib/utils";

export function FileDropzone({
  id,
  label,
  description,
  hint,
  accept,
  file,
  onFile,
  onRemove,
  error,
  disabled,
}: {
  id: string;
  label: string;
  description: string;
  hint?: string;
  accept: string;
  file: File | null;
  onFile: (file: File) => void;
  onRemove: () => void;
  error?: string | null;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const dropped = event.dataTransfer.files[0];
    if (dropped) onFile(dropped);
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors",
          dragging ? "border-primary bg-accent" : "border-input bg-card",
          error && "border-danger",
          disabled && "opacity-60",
        )}
      >
        <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
        <p className="mt-2 text-sm text-muted-foreground">
          Drag and drop {description} here, or{" "}
          <button
            type="button"
            className="font-medium text-primary hover:underline disabled:no-underline"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            choose file
          </button>
        </p>
        <input
          ref={inputRef}
          id={id}
          name={id}
          type="file"
          accept={accept}
          className="sr-only"
          disabled={disabled}
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) onFile(selected);
            event.target.value = "";
          }}
        />
        {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      </div>

      {file ? (
        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span className="min-w-0 truncate">
            {file.name}{" "}
            <span className="text-muted-foreground">({formatFileSize(file.size)})</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${file.name}`}
            disabled={disabled}
            onClick={onRemove}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {error ? (
        <p className="text-xs font-medium text-danger-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
