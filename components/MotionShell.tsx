"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

export function MotionShell({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      className="min-h-[100dvh] w-full overflow-x-hidden pb-[calc(2rem+env(safe-area-inset-bottom))]"
    >
      {children}
    </motion.div>
  );
}
