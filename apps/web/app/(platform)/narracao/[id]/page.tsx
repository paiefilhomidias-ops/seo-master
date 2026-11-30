import { Suspense } from "react";
import { VoiceEditorRoute } from "@/components/VoiceRoutes";

export const metadata = { title: "Narração" };
export default function Page() {
  return <Suspense><VoiceEditorRoute /></Suspense>;
}
