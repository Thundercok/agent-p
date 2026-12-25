import React, { useEffect, useState } from "react";
import "katex/dist/katex.min.css";
import { renderFormula } from "../lib/formulaPreview";

/** Draws the LaTeX that was read, to compare with the image above it. Shows nothing if it can't be drawn. */
const FormulaPreview: React.FC<{ latex: string }> = ({ latex }) => {
  const [drawn, setDrawn] = useState<{ latex: string; html: string | null } | null>(null);

  useEffect(() => {
    let live = true;
    void renderFormula(latex).then((html) => {
      if (live) setDrawn({ latex, html });
    });
    return () => {
      live = false;
    };
  }, [latex]);

  if (drawn?.latex !== latex || !drawn.html) return null;
  return (
    <div
      data-formula-preview
      className="overflow-x-auto overflow-y-hidden rounded-md border border-[#e4e4e7] px-2 text-[13px] text-[#18181b] dark:border-[#2a2e38] dark:text-[#f4f4f5]"
      dangerouslySetInnerHTML={{ __html: drawn.html }}
    />
  );
};

export default FormulaPreview;
