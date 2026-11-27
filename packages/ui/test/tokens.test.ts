// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { colors } from "../src/tokens/tokens";

const css = readFileSync(resolve(__dirname, "../src/styles/theme.css"), "utf8");

describe("tokens", () => {
  it("tokens.ts espelha exatamente as cores de theme.css", () => {
    const fromCss = Object.fromEntries(
      [...css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]+);/gi)].map((m) => [m[1], m[2]!.toLowerCase()]),
    );
    expect(fromCss).toEqual(colors);
  });

  it("usa as cores oficiais da marca", () => {
    expect(colors["ink-800"]).toBe("#252525");
    expect(colors["ink-950"]).toBe("#101010");
    expect(colors.brand).toBe("#d71920");
  });

  it("nenhum gradiente da identidade usa o vermelho da marca", () => {
    const gradients = css.match(/gradient\([^;]+/g) ?? [];
    expect(gradients.length).toBeGreaterThan(0);
    for (const g of gradients) expect(g.toLowerCase()).not.toContain("d71920");
  });
});
