import { z } from "zod";

/**
 * Versão parcial de um esquema para PATCH, SEM os valores padrão.
 * No Zod 4, `.partial()` mantém os `.default()` e os aplica a campos ausentes —
 * um PATCH parcial sobrescreveria com padrões tudo o que não foi enviado.
 */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? (v.unwrap() as z.ZodType) : (v as z.ZodType)).optional()]));
  return z.object(shape) as unknown as ReturnType<z.ZodObject<T>["partial"]>;
}
