import { Suspense } from "react";
import { VoiceScriptHomeRoute } from "@/components/VoiceRoutes";

export const metadata = { title: "VoiceScript Architect" };
export default function Page() {
  return <Suspense><VoiceScriptHomeRoute /></Suspense>;
}
