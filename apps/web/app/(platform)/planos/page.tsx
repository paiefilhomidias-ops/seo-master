import { Suspense } from "react";
import { PlansRoute } from "@/components/PlansRoutes";

export const metadata = { title: "Planos e créditos" };
export default function Page() {
  return (
    <Suspense>
      <PlansRoute />
    </Suspense>
  );
}
