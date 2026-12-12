import { Suspense } from "react";
import { AccountRoute } from "@/components/AuthRoutes";

export const metadata = { title: "Minha conta" };
export default function Page() {
  return <Suspense><AccountRoute /></Suspense>;
}
