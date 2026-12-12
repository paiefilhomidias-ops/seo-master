"use client";
import { useSearchParams } from "next/navigation";
import { PreferencesPanel } from "./PreferencesPanel";
import { AccountHome, ForgotPage, LoginPage, RegisterPage, ResetPage, VerifyPage } from "@seo-master/module-security/ui";

const PAGES = { LoginPage, RegisterPage, ForgotPage, ResetPage, VerifyPage };

export function AuthPage({ page }: { page: keyof typeof PAGES }) {
  const C = PAGES[page];
  return <C />;
}

const EXTRA_TABS = [{ id: "preferencias", label: "Preferências", render: () => <PreferencesPanel /> }];

export function AccountRoute() {
  const aba = useSearchParams().get("aba");
  return <AccountHome key={aba ?? ""} initialTab={aba} extraTabs={EXTRA_TABS} />;
}
