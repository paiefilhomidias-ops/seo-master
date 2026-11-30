import { Suspense } from "react";
import { VoiceHomeRoute } from "@/components/VoiceRoutes";

export const metadata = { title: "Sentence Sync" };
export default function Page() {
  return <Suspense><VoiceHomeRoute /></Suspense>;
}
