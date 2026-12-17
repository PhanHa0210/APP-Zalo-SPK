import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-ui-gap whitespace-nowrap rounded-control text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 touch-manipulation [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border border-primary bg-primary text-primary-foreground hover:bg-primary hover:shadow-float",
        brandWhite: "border border-primary bg-primary text-on-brand-white hover:bg-primary hover:shadow-float",
        secondary: "border border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        outline: "border border-panel-border bg-card text-foreground hover:bg-muted",
        destructive: "border border-danger-border bg-danger-surface text-danger-ink hover:bg-destructive/15",
        ghost: "border border-transparent text-foreground hover:bg-secondary",
      },
      size: {
        default: "h-control-md px-4 text-base",
        sm: "h-control-sm px-3 text-control",
        xs: "h-control-xs px-2.5 text-control",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
