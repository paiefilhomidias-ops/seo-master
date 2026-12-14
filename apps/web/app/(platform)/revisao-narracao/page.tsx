import { Suspense } from "react";
import { ReviewHomeRoute } from "@/components/VoiceRoutes";

export const metadata = { title: "Voiceover Review" };
export default function Page() {
  return <Suspense><ReviewHomeRoute /></Suspense>;
}
