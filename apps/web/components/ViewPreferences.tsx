"use client";
import { useEffect } from "react";
import { usePreferences } from "@/lib/nav";

/** Aplica as preferências de visualização do usuário (densidade e redução de animações) no documento. */
export function ViewPreferences() {
  const prefs = usePreferences();
  const view = prefs.data?.view;
  useEffect(() => {
    if (!view) return;
    const el = document.documentElement;
    el.dataset.density = view.density;
    el.dataset.reduceMotion = String(view.reduceMotion);
  }, [view]);
  return null;
}
