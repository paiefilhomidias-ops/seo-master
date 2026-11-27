"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IdeaDetailDTO } from "@seo-master/contracts";
import { ideasApi } from "./api";

export const ideaKeys = {
  session: ["session"] as const,
  list: ["ideas"] as const,
  detail: (id: string) => ["ideas", id] as const,
};

export const useSession = () => useQuery({ queryKey: ideaKeys.session, queryFn: ideasApi.session, staleTime: 60_000 });
export const useIdeas = () => useQuery({ queryKey: ideaKeys.list, queryFn: ideasApi.list });
export const useIdea = (id?: string) =>
  useQuery({ queryKey: ideaKeys.detail(id ?? ""), queryFn: () => ideasApi.get(id!), enabled: Boolean(id) });

/** Mutação que devolve o detalhe atualizado: grava no cache e atualiza a lista. */
export function useIdeaMutation<V>(fn: (vars: V) => Promise<IdeaDetailDTO>, opts: { onSettled?: () => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (idea) => {
      qc.setQueryData(ideaKeys.detail(idea.id), idea);
      void qc.invalidateQueries({ queryKey: ideaKeys.list, exact: true });
    },
    onSettled: opts.onSettled,
  });
}
