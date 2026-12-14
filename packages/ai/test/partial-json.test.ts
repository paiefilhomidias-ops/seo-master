import { describe, expect, it } from "vitest";
import { partialJsonString } from "../src/partial-json";
import { FakeProvider } from "../src/fake";
import { z } from "zod";

describe("partialJsonString (streaming de saída estruturada)", () => {
  it("lê o valor parcial do campo enquanto o JSON chega", () => {
    expect(partialJsonString("", "reply")).toBeNull();
    expect(partialJsonString('{"rep', "reply")).toBeNull();
    expect(partialJsonString('{"reply":', "reply")).toBeNull();
    expect(partialJsonString('{"reply": "Olá, tu', "reply")).toBe("Olá, tu");
    expect(partialJsonString('{"reply": "linha 1\\nlinha', "reply")).toBe("linha 1\nlinha");
    expect(partialJsonString('{"reply": "aspas \\"x\\" fim", "x": 1}', "reply")).toBe('aspas "x" fim');
  });
  it("não corrompe escapes cortados no meio", () => {
    expect(partialJsonString('{"reply": "abc\\', "reply")).toBe("abc");
    expect(partialJsonString('{"reply": "abc\\u00', "reply")).toBe("abc");
    expect(partialJsonString('{"reply": "abc\\u00e9!', "reply")).toBe("abcé!");
  });
  it("ignora a chave quando ela aparece como valor de outro campo", () => {
    expect(partialJsonString('{"title": "reply", "reply": "ok', "reply")).toBe("ok");
  });
  it("provedor de teste entrega partes crescentes e o resultado final validado", async () => {
    const ai = new FakeProvider().on("t", () => ({ reply: "uma resposta completa" }));
    const parts: string[] = [];
    const r = await ai.generateStructured({ purpose: "t", system: "", messages: [], schema: z.object({ reply: z.string() }), stream: { field: "reply", onText: (p) => parts.push(p) } });
    expect(r.data.reply).toBe("uma resposta completa");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[parts.length - 1]).toBe("uma resposta completa");
    for (let i = 1; i < parts.length; i++) expect(parts[i]!.startsWith(parts[i - 1]!)).toBe(true);
  });
});
