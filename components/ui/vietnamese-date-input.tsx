"use client";

import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";

/** Keep the platform picker but never show a locale-dependent MM/DD date on the page. */
export function VietnameseDateInput({ label, value, min, max, placeholder = "Chọn ngày", className, onChange }: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  placeholder?: string;
  className?: string;
  onChange: (value: string) => void;
}) {
  const [year, month, day] = value.split("-");
  const text = year && month && day ? [day, month, year].join("/") : placeholder;

  return (
    <span className={cn("relative flex h-control-sm items-center justify-between gap-ui-gap rounded-control border border-input bg-card px-3 text-control focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2", className)}>
      <span className={value ? undefined : "text-muted-foreground"} aria-hidden="true">{text}</span>
      <CalendarDays className="size-icon shrink-0 text-muted-foreground" aria-hidden="true" />
      <input
        type="date"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        className="absolute inset-0 size-full cursor-pointer opacity-0 scheme-light"
        onChange={(event) => onChange(event.target.value)}
        onClick={(event) => {
          try {
            event.currentTarget.showPicker?.();
          } catch {
            // Browsers without showPicker keep their native click/keyboard behavior.
          }
        }}
      />
    </span>
  );
}
