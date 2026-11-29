"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AssetPage, CompositionEditor, VideoEditor, VISUAL_TABS, VisualHome, type LinkComp, type VisualTab } from "@seo-master/module-visual/ui";

const L = Link as unknown as LinkComp;
const useNav = () => {
  const r = useRouter();
  return (h: string) => r.push(h);
};

export function VisualHomeRoute() {
  const t = useSearchParams().get("tab");
  return <VisualHome tab={(VISUAL_TABS.find((x) => x === t) ?? "gerar") as VisualTab} Link={L} onNavigate={useNav()} />;
}
export function AssetRoute() {
  const { id } = useParams<{ id: string }>();
  return <AssetPage key={id} assetId={id} Link={L} onNavigate={useNav()} />;
}
export function CompositionRoute() {
  const { id } = useParams<{ id: string }>();
  return <CompositionEditor key={id} compositionId={id} Link={L} onNavigate={useNav()} />;
}
export function VideoRoute() {
  const { id } = useParams<{ id: string }>();
  return <VideoEditor key={id} videoId={id} Link={L} onNavigate={useNav()} />;
}
