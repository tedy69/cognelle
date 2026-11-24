import { Waypoints } from "lucide-react";

export function Brand({ markOnly = false }: { markOnly?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true"><Waypoints size={19} strokeWidth={1.75} /></span>
      {!markOnly && <span>Cognelle</span>}
    </span>
  );
}
