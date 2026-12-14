"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { REVIEW_TABS, ReviewEditor, ReviewHome, VOICE_TABS, VS_TABS, VoiceEditor, VoiceHome, VoiceScriptEditor, VoiceScriptHome, type LinkComp } from "@seo-master/module-voice/ui";

const L = Link as unknown as LinkComp;
const useNav = () => {
  const r = useRouter();
  return (h: string) => r.push(h);
};

export const VoiceHomeRoute = () => <VoiceHome onNavigate={useNav()} />;
export function VoiceEditorRoute() {
  const { id } = useParams<{ id: string }>();
  const t = useSearchParams().get("tab");
  return <VoiceEditor key={id} voiceId={id} tab={(VOICE_TABS.find((x) => x === t) ?? "roteiro") as (typeof VOICE_TABS)[number]} Link={L} onNavigate={useNav()} />;
}

export const VoiceScriptHomeRoute = () => {
  const p = useSearchParams().get("projectId") ?? undefined;
  return <VoiceScriptHome Link={L} onNavigate={useNav()} projectId={p} />;
};
export function VoiceScriptEditorRoute() {
  const { id } = useParams<{ id: string }>();
  const t = useSearchParams().get("tab");
  return <VoiceScriptEditor key={id} scriptId={id} tab={(VS_TABS.find((x) => x === t) ?? "adaptacao") as (typeof VS_TABS)[number]} Link={L} onNavigate={useNav()} />;
}

export const ReviewHomeRoute = () => {
  const q = useSearchParams();
  return <ReviewHome key={q.get("voiceProjectId") ?? ""} Link={L} onNavigate={useNav()} projectId={q.get("projectId") ?? undefined} voiceProjectId={q.get("voiceProjectId") ?? undefined} />;
};
export function ReviewEditorRoute() {
  const { id } = useParams<{ id: string }>();
  const t = useSearchParams().get("tab");
  return <ReviewEditor key={id} reviewId={id} tab={(REVIEW_TABS.find((x) => x === t) ?? "trechos") as (typeof REVIEW_TABS)[number]} Link={L} onNavigate={useNav()} />;
}
