"use client";

import { useEffect, type RefObject } from "react";

export function useMobileKeyboard(shell: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = shell.current;
    if (!viewport || !element) return;

    let lastWidth = window.innerWidth;
    let restingHeight = viewport.height;
    let frame = 0;
    const mobile = matchMedia("(max-width: 767px)");
    const root = document.documentElement;

    function closeKeyboardLayout() {
      if (element) delete element.dataset.keyboard;
      delete root.dataset.keyboard;
      root.style.removeProperty("--keyboard-viewport-height");
      root.style.removeProperty("--keyboard-viewport-top");
    }

    function update() {
      if (!viewport || !element) return;
      const active = document.activeElement;
      const editing = active instanceof HTMLElement && active.matches("textarea, input:not([type='file']):not([type='checkbox']):not([type='radio']):not([type='range']), [contenteditable='true']");
      if (window.innerWidth !== lastWidth || !editing) {
        restingHeight = viewport.height;
        lastWidth = window.innerWidth;
      }
      const occluded = Math.max(window.innerHeight, restingHeight) - viewport.height;
      if (mobile.matches && viewport.scale === 1 && editing && occluded > 100) {
        element.dataset.keyboard = "open";
        root.dataset.keyboard = "open";
        root.style.setProperty("--keyboard-viewport-height", `${Math.round(viewport.height)}px`);
        root.style.setProperty("--keyboard-viewport-top", `${Math.round(viewport.offsetTop)}px`);
      } else {
        closeKeyboardLayout();
      }
    }

    function scheduleUpdate() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }

    viewport.addEventListener("resize", scheduleUpdate);
    viewport.addEventListener("scroll", scheduleUpdate);
    document.addEventListener("focusin", scheduleUpdate);
    document.addEventListener("focusout", scheduleUpdate);

    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", scheduleUpdate);
      viewport.removeEventListener("scroll", scheduleUpdate);
      document.removeEventListener("focusin", scheduleUpdate);
      document.removeEventListener("focusout", scheduleUpdate);
      closeKeyboardLayout();
    };
  }, [shell]);
}
