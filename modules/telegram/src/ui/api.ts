"use client";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { TelegramActivityDTO, TelegramCodeDTO, TelegramLinkDTO, TelegramStatusDTO, UpdateTelegramLinkInput } from "@seo-master/contracts";

const P = "/telegram";
export const tgApi = {
  status: () => apiRequest<TelegramStatusDTO>(`${P}/status`),
  code: () => apiRequest<TelegramCodeDTO>(`${P}/code`, { method: "POST" }),
  cancelCode: () => apiRequest<void>(`${P}/code`, { method: "DELETE" }),
  update: (p: UpdateTelegramLinkInput) => apiRequest<TelegramLinkDTO>(`${P}/link`, { method: "PATCH", body: JSON.stringify(p) }),
  revoke: () => apiRequest<{ ok: boolean }>(`${P}/link/revoke`, { method: "POST" }),
  test: () => apiRequest<{ ok: boolean }>(`${P}/test`, { method: "POST" }),
  activity: () => apiRequest<TelegramActivityDTO>(`${P}/activity`),
};
export const useTelegramStatus = (poll = false) => useQuery({ queryKey: ["telegram", "status"], queryFn: tgApi.status, refetchInterval: poll ? 3_000 : false });
export const useTelegramActivity = (enabled: boolean) => useQuery({ queryKey: ["telegram", "activity"], queryFn: tgApi.activity, enabled });
export const fmt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
