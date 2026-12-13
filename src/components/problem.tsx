import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/** A warning at the top of Properties. Left out when there is none. */
export function Problem({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="problem">
      <TriangleAlert size={16} aria-hidden />
      <span>
        <strong>Warning:</strong> {children}
      </span>
    </p>
  );
}
