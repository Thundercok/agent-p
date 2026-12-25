let katexPromise: Promise<typeof import("katex").default> | null = null;

/** KaTeX loads with the first formula. Its styles and fonts ship with the app; the component brings them in. */
function loadKatex() {
  katexPromise ??= import("katex").then(
    (m) => m.default,
    (err) => {
      katexPromise = null;
      throw err;
    }
  );
  return katexPromise;
}

/** HTML that draws the formula, or null when the LaTeX is empty or broken. Safe for untrusted LaTeX. */
export async function renderFormula(latex: string): Promise<string | null> {
  if (!latex.trim()) return null;
  try {
    const katex = await loadKatex();
    return katex.renderToString(latex, {
      displayMode: true,
      throwOnError: true,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return null;
  }
}
