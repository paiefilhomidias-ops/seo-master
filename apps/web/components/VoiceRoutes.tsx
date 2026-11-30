"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { VOICE_TABS, VoiceEditor, VoiceHome, type LinkComp } from "@seo-master/module-voice/ui";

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
