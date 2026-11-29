"use client";
import type { ComponentType, ReactNode } from "react";
import { Card, Markdown } from "@seo-master/ui";
import { ChannelManual, type ManualSection } from "@seo-master/contracts";
import { manualMarkdown } from "../manual";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; "aria-current"?: "page"; target?: string; rel?: string }>;

export function ChannelSwatches({ palette, size = 18 }: { palette: string[]; size?: number }) {
  if (!palette.length) return null;
  return (
    <span className="inline-flex gap-1" aria-label={`Paleta: ${palette.join(", ")}`}>
      {palette.slice(0, 6).map((h) => <span key={h} className="rounded-sm border border-line" style={{ width: size, height: size, background: h }} title={h} />)}
    </span>
  );
}

/** Uma seção do manual com a mesma redação da exportação. */
export function ManualSectionView({ manual, section }: { manual: ChannelManual; section: ManualSection }) {
  const part = ChannelManual.parse({
    identity: section === "positioning" ? manual.identity : null,
    contentPillars: section === "positioning" ? manual.contentPillars : [],
    narrative: section === "positioning" ? manual.narrative : null,
    visual: section === "visual" ? manual.visual : null,
    strategy: section === "strategy" ? manual.strategy : null,
    communication: section === "communication" ? manual.communication : null,
  });
  const md = manualMarkdown("", part, { version: 0, status: "draft", approvedAt: null, preserved: [] }).split("\n\n").slice(2).join("\n\n");
  return (
    <Card padding="lg" data-testid={`section-${section}`}>
      {section === "visual" && manual.visual && <div className="mb-3 flex flex-wrap gap-2">{manual.visual.palette.map((p) => <span key={p.hex + p.name} className="inline-flex items-center gap-1.5 text-xs"><span className="size-5 rounded-sm border border-line" style={{ background: p.hex }} />{p.name}</span>)}</div>}
      <Markdown>{md}</Markdown>
    </Card>
  );
}
