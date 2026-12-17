import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MoneyAmount({ children, warning = false, className }: {
  children: ReactNode; warning?: boolean; className?: string;
}) {
  return <span className={cn("tabular-nums", warning ? "text-destructive" : "text-money", className)}>{children}</span>;
}
