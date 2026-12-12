import { describe, expect, it } from "vitest";
import type { FileFolderDTO } from "@seo-master/contracts";
import { fileUrls, formatBytes, sharedUrls } from "../src/ui/api";
import { folderPaths } from "../src/ui/FileDetail";

const folder = (id: string, name: string, parentId: string | null): FileFolderDTO => ({ id, parentId, name, kind: "personal", project: null, files: 0, bytes: 0, createdAt: "2026-12-12T00:00:00Z", shared: false });

describe("ajudantes da interface de Arquivos", () => {
  it("monta o caminho legível das pastas, ordenado, sem travar em ciclos", () => {
    const p = folderPaths([folder("c", "Roteiros", "b"), folder("a", "Canal", null), folder("b", "2026", "a"), folder("x", "X", "y"), folder("y", "Y", "x")]);
    expect(p.map((x) => x.path)).toEqual(["Canal", "Canal / 2026", "Canal / 2026 / Roteiros", "X / Y", "Y / X"]);
  });

  it("formata tamanhos em pt-BR", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(formatBytes(20 * 1024 * 1024)).toBe("20 MB");
    expect(formatBytes(null)).toBe("—");
  });

  it("conteúdo só pela API (nunca o caminho físico)", () => {
    expect(fileUrls("abc").download).toBe("/api/files/item/abc/content?download=1");
    expect(fileUrls("abc").page(2)).toBe("/api/files/item/abc/preview/page-2");
    expect(sharedUrls("tok").text).toBe("/api/shared/tok/text");
  });
});
