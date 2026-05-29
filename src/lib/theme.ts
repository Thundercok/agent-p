/** Light or dark: the reader's own choice wins; with none saved, follow the system setting. */
export function initialDarkMode(stored: string | null, systemPrefersDark: boolean): boolean {
  if (stored === "dark") return true;
  if (stored === "light") return false;
  return systemPrefersDark;
}

export function systemPrefersDark(): boolean {
  try {
    return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}
