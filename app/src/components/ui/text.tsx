import { cn } from "@/lib/utils";
import { Slot } from "@rn-primitives/slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { Text as RNText } from "react-native";

const textVariants = cva("font-sans text-base text-foreground", {
  variants: {
    variant: {
      default: "",
      display: "font-display text-5xl text-foreground",
      h1: "font-display text-3xl text-foreground",
      h2: "font-display text-2xl text-foreground",
      lead: "font-display-regular text-xl text-foreground",
      muted: "font-sans text-sm text-muted-foreground",
      label: "font-sans-semibold text-sm text-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

type TextProps = React.ComponentProps<typeof RNText> &
  VariantProps<typeof textVariants> & { asChild?: boolean };

const TextClassContext = React.createContext<string | undefined>(undefined);

function Text({ className, variant, asChild = false, ...props }: TextProps) {
  const textClass = React.useContext(TextClassContext);
  const Component = asChild ? Slot : RNText;
  return <Component className={cn(textVariants({ variant }), textClass, className)} {...props} />;
}

export { Text, TextClassContext, textVariants };
export type { TextProps };
