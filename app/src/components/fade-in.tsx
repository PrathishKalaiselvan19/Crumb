import { MotiView, type MotiTransitionProp } from "moti";
import type { ReactNode } from "react";

type FadeInProps = {
  children: ReactNode;
  delay?: number;
  className?: string;
};

/** Fades and lifts its children in on mount. */
export function FadeIn({ children, delay = 0, className }: FadeInProps) {
  // Moti's transition type resolves its generic to `any` under TypeScript 6,
  // which makes any literal fail to type-check. The value itself is valid.
  const transition = { type: "timing", duration: 500, delay } as unknown as MotiTransitionProp;

  return (
    <MotiView
      from={{ opacity: 0, translateY: 12 }}
      animate={{ opacity: 1, translateY: 0 }}
      transition={transition}
      className={className}
    >
      {children}
    </MotiView>
  );
}
