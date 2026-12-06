import { AuthPage } from "@/components/AuthRoutes";

export const metadata = { title: "Nova senha" };
export default function Page() {
  return <AuthPage page="ResetPage" />;
}
