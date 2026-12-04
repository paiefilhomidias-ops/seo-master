import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeServer } from "../src/core/client";
import { configDir } from "../src/core/config";
import { Executor } from "../src/core/executor";

function setup(access: "read" | "readwrite" = "readwrite") {
  const base = mkdtempSync(join(tmpdir(), "sma-"));
  const root = join(base, "pasta");
  const outside = join(base, "fora");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, "a.txt"), "olá");
  writeFileSync(join(root, ".env"), "SEGREDO=1");
  writeFileSync(join(outside, "segredo.txt"), "x");
  const ex = new Executor({ roots: [{ id: "p", label: "Pasta", path: root, access }], disabledOps: ["fs.overwrite"], blockedPatterns: ["*.psd"], trashDir: join(base, "lixeira") });
  return { base, root, outside, ex };
}

describe("executor local (sandbox de pastas)", () => {
  it("lê, lista sem arquivos sensíveis e cria sem sobrescrever (com repetição idempotente)", async () => {
    const { root, ex } = setup();
    expect((await ex.run("fs.read_text", { root: "p", path: "a.txt" })).text).toBe("olá");
    const list = await ex.run("fs.list", { root: "p", path: "" });
    expect(list.text).toContain("a.txt");
    expect(list.text).not.toContain(".env");
    await ex.run("fs.write_new", { root: "p", path: "novo/b.md", content: "# b" });
    expect(readFileSync(join(root, "novo/b.md"), "utf8")).toBe("# b");
    expect((await ex.run("fs.write_new", { root: "p", path: "novo/b.md", content: "# b" })).summary).toMatch(/já estava criado/);
    await expect(ex.run("fs.write_new", { root: "p", path: "novo/b.md", content: "outro" })).rejects.toThrow(/Nada foi sobrescrito/);
    await ex.run("fs.copy", { root: "p", from: "a.txt", to: "c.txt" });
    await expect(ex.run("fs.copy", { root: "p", from: "novo/b.md", to: "c.txt" })).rejects.toThrow(/Nada foi sobrescrito/);
    await ex.run("fs.move", { root: "p", from: "c.txt", to: "arquivo/c.txt" });
    expect((await ex.run("fs.move", { root: "p", from: "c.txt", to: "arquivo/c.txt" })).summary).toMatch(/já tinha sido movido/);
  });

  it("recusa sair da pasta, links simbólicos, sensíveis, pasta só leitura e operação desligada", async () => {
    const { root, outside, ex } = setup();
    await expect(ex.run("fs.read_text", { root: "p", path: "../fora/segredo.txt" })).rejects.toThrow(/sair da pasta/);
    await expect(ex.run("fs.read_text", { root: "p", path: "/etc/passwd" })).rejects.toThrow(/relativo/);
    symlinkSync(outside, join(root, "atalho"));
    await expect(ex.run("fs.read_text", { root: "p", path: "atalho/segredo.txt" })).rejects.toThrow(/link simbólico|fora da pasta/);
    await expect(ex.run("fs.read_text", { root: "p", path: ".env" })).rejects.toThrow(/sensíveis/);
    await expect(ex.run("fs.write_new", { root: "p", path: "arte.psd", content: "x" })).rejects.toThrow(/sensíveis/);
    await expect(ex.run("fs.overwrite", { root: "p", path: "a.txt", content: "x" })).rejects.toThrow(/desligada/);
    await expect(ex.run("fs.list", { root: "outra", path: "" })).rejects.toThrow(/não está autorizada/);
    await expect(ex.run("web.read_page", { url: "https://a.com" })).rejects.toThrow(/não é executada/);
    const ro = setup("read");
    await expect(ro.ex.run("fs.mkdir", { root: "p", path: "x" })).rejects.toThrow(/somente leitura/);
  });

  it("excluir move para a lixeira do aplicativo; sobrescrever guarda cópia", async () => {
    const { base, root } = setup();
    const ex = new Executor({ roots: [{ id: "p", label: "Pasta", path: root, access: "readwrite" }], disabledOps: [], blockedPatterns: [], trashDir: join(base, "lixeira") });
    await ex.run("fs.overwrite", { root: "p", path: "a.txt", content: "novo" });
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("novo");
    const r = await ex.run("fs.delete", { root: "p", path: "a.txt" });
    expect(existsSync(join(root, "a.txt"))).toBe(false);
    expect(existsSync(String(r.data!.trash))).toBe(true);
    expect(readdirSync(join(base, "lixeira")).length).toBe(2);
    await expect(ex.run("fs.delete", { root: "p", path: "." })).rejects.toThrow(/inteira/);
  });

  it("servidor só HTTPS (HTTP apenas localhost) e pasta de configuração por sistema", () => {
    expect(normalizeServer("https://app.exemplo.com/x")).toBe("https://app.exemplo.com");
    expect(normalizeServer("http://localhost:4000")).toBe("http://localhost:4000");
    expect(() => normalizeServer("http://app.exemplo.com")).toThrow(/HTTPS/);
    expect(configDir({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32")).toContain("SEO Master Automation");
    expect(configDir({}, "darwin")).toContain("Library/Application Support/SEO Master Automation");
    expect(configDir({ XDG_CONFIG_HOME: "/x" }, "linux")).toBe("/x/seo-master-automation");
  });
});
