"use client";

import React, { useEffect, useState } from "react";

export const ThemeToggle: React.FC<{ className?: string }> = ({ className = "" }) => {
  const [isDark, setIsDark] = useState<boolean>(false);
  const [mounted, setMounted] = useState<boolean>(false);

  useEffect(() => {
    setMounted(true);
    const stored = localStorage.getItem("theme");
    if (stored === "dark" || (!stored && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
      document.documentElement.classList.add("dark");
      setIsDark(true);
    } else {
      document.documentElement.classList.remove("dark");
      setIsDark(false);
    }
  }, []);

  const toggleTheme = () => {
    if (isDark) {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("theme", "light");
      setIsDark(false);
    } else {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
      setIsDark(true);
    }
  };

  if (!mounted) {
    return <div className="h-10 w-10" />;
  }

  return (
    <button
      type="button"
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={toggleTheme}
      aria-pressed={isDark}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={`relative h-10 w-[4.5rem] overflow-hidden rounded-full border transition-all duration-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 ${className} ${isDark ? "border-indigo-200/30 bg-gradient-to-r from-slate-800 to-indigo-950" : "border-amber-200 bg-gradient-to-r from-sky-300 to-amber-200"}`}
    >
      <span aria-hidden="true" className="absolute inset-x-1 bottom-1 h-3 rounded-full bg-emerald-950/20" />
      <span aria-hidden="true" className={`absolute bottom-1 left-1 h-7 w-7 rounded-full border border-white/70 bg-white/25 shadow-[inset_1px_1px_3px_rgba(255,255,255,.8),0_2px_5px_rgba(0,0,0,.22)] backdrop-blur-[1px] transition-transform duration-500 ${isDark ? "translate-x-8" : "translate-x-0"}`}>
        <span className={`absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${isDark ? "bg-slate-200 shadow-[0_0_8px_rgba(255,255,255,.6)]" : "bg-amber-300 shadow-[0_0_8px_rgba(255,245,180,.9)]"}`} />
        <span className="absolute left-1.5 top-1 h-2 w-1 rounded-full bg-white/80 rotate-45" />
      </span>
      <span aria-hidden="true" className={`absolute right-1.5 top-1.5 text-[9px] transition-opacity ${isDark ? "opacity-100" : "opacity-30"}`}>✦</span>
      <span aria-hidden="true" className={`absolute left-1.5 top-1.5 text-[9px] transition-opacity ${isDark ? "opacity-20" : "opacity-100"}`}>☀</span>
    </button>
  );
};
