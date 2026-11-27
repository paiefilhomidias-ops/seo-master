import { AppShell } from "@seo-master/ui";
import { PlatformSidebar } from "@/components/PlatformSidebar";

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return <AppShell sidebar={<PlatformSidebar />}>{children}</AppShell>;
}
