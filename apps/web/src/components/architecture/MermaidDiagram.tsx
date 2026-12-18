"use client";

import { useEffect, useId, useState } from "react";
import mermaid from "mermaid";

interface MermaidDiagramProps {
  title: string;
  subtitle: string;
  chart: string;
}

let mermaidInitialized = false;

export function MermaidDiagram({ title, subtitle, chart }: MermaidDiagramProps) {
  const reactId = useId().replace(/:/g, "");
  const [svg, setSvg] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!mermaidInitialized) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "loose",
        theme: "base",
        themeVariables: {
          background: "#FFFFFF",
          primaryColor: "#EFF6FF",
          primaryTextColor: "#171918",
          primaryBorderColor: "#254EDB",
          lineColor: "#5E6462",
          secondaryColor: "#FAF9F7",
          tertiaryColor: "#F2F3F0",
          fontFamily: "var(--font-geist-sans), system-ui, sans-serif",
          fontSize: "13px",
        },
      });
      mermaidInitialized = true;
    }

    async function draw() {
      try {
        const { svg: rendered } = await mermaid.render(`mmd_${reactId}`, chart);
        if (active) {
          setSvg(rendered);
          setRenderError(null);
        }
      } catch (err) {
        if (active) {
          setRenderError(err instanceof Error ? err.message : "Mermaid render error");
        }
      }
    }

    draw();
    return () => {
      active = false;
    };
  }, [chart, reactId]);

  return (
    <div className="rounded-[4px] border border-[#E2E4E0] bg-white p-5">
      <div className="border-b border-[#EFEFED] pb-3">
        <h3 className="text-[15px] font-semibold text-[#171918]">{title}</h3>
        <p className="mt-0.5 text-[12.5px] text-[#5E6462]">{subtitle}</p>
      </div>

      <div className="mt-4 overflow-x-auto">
        {renderError ? (
          <pre className="rounded-[4px] bg-[#FEF2F2] p-3 font-mono text-xs text-[#991B1B]">
            {renderError}
            {"\n\n"}
            {chart}
          </pre>
        ) : svg ? (
          <div
            className="flex justify-center [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="py-12 text-center font-mono text-xs text-[#747A78]">
            Rendering diagram…
          </div>
        )}
      </div>
    </div>
  );
}
