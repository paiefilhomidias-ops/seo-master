"use client";
import { AccountHome, ForgotPage, LoginPage, RegisterPage, ResetPage, VerifyPage } from "@seo-master/module-security/ui";

const PAGES = { LoginPage, RegisterPage, ForgotPage, ResetPage, VerifyPage };

export function AuthPage({ page }: { page: keyof typeof PAGES }) {
  const C = PAGES[page];
  return <C />;
}

export function AccountRoute() {
  return <AccountHome />;
}
