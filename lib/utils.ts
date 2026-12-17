import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Keep utility overrides deterministic for the named UI tokens in app/globals.css.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: ["control-xs", "control-sm", "control-md", "tab", "icon", "ui-gap"],
      text: ["control", "control-emphasis", "meta"],
      radius: ["control", "panel"],
      shadow: ["panel", "float"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
