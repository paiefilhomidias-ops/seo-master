import { Suspense } from "react";
import { ReviewEditorRoute } from "@/components/VoiceRoutes";

export const metadata = { title: "Revisão da narração" };
export default function Page() {
  return <Suspense><ReviewEditorRoute /></Suspense>;
}
