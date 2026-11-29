"use client";

import { useRef, type RefObject } from "react";

export const sidebarMinWidth = 210;
export const sidebarMaxWidth = 310;

function clamp(width: number) {
  return Math.max(sidebarMinWidth, Math.min(sidebarMaxWidth, Math.round(width)));
}

export function SidebarResize({ shell, width, onChange }: {
  shell: RefObject<HTMLDivElement | null>;
  width: number;
  onChange: (width: number) => void;
}) {
  const drag = useRef<{ pointer: number; start: number; value: number }>(null);
  return (
    <div className="sidebar-resize" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="Resize workspace sidebar" aria-valuemin={sidebarMinWidth} aria-valuemax={sidebarMaxWidth} aria-valuenow={width}
      onKeyDown={(event) => {
        const next = event.key === "ArrowRight" ? width + 8 : event.key === "ArrowLeft" ? width - 8 :
          event.key === "Home" ? sidebarMinWidth : event.key === "End" ? sidebarMaxWidth : null;
        if (next === null) return;
        event.preventDefault();
        onChange(clamp(next));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        drag.current = { pointer: event.pointerId, start: event.clientX, value: width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active?.pointer !== event.pointerId) return;
        active.value = clamp(width + event.clientX - active.start);
        shell.current?.style.setProperty("--sidebar-width", `${active.value}px`);
      }}
      onPointerUp={(event) => {
        const active = drag.current;
        if (active?.pointer !== event.pointerId) return;
        drag.current = null;
        onChange(active.value);
      }}
      onPointerCancel={() => {
        drag.current = null;
        shell.current?.style.setProperty("--sidebar-width", `${width}px`);
      }} />
  );
}
