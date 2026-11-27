/** Cliente HTTP do app: fala só com /api (mesma origem). Erros padronizados da API viram ApiRequestError. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      credentials: "same-origin",
      headers: init.body && !(init.body instanceof FormData) ? { "content-type": "application/json", ...init.headers } : init.headers,
    });
  } catch {
    throw new ApiRequestError(0, "network_error", "Sem conexão com o servidor. Verifique sua internet e tente novamente.");
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body?.error?.code ?? "internal_error", body?.error?.message ?? "Algo deu errado.", body?.error?.details);
  return body as T;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado.");
