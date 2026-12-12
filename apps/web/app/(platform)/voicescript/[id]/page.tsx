import { Suspense } from "react";
import { VoiceScriptEditorRoute } from "@/components/VoiceRoutes";

export const metadata = { title: "Roteiro para narração" };
export default function Page() {
  return <Suspense><VoiceScriptEditorRoute /></Suspense>;
}
