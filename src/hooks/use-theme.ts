import { useEffect, useState } from "react";

const STORAGE_KEY = "theme";

function storedTheme(): Theme {
  const value = localStorage.getItem(STORAGE_KEY);
  return value === "light" || value === "dark" ? value : "system";
}

/** The chosen theme, remembered between runs. Electron applies it. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(storedTheme);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, theme);
    window.desktop?.setTheme(theme);
  }, [theme]);

  return [theme, setTheme] as const;
}
