import { render, screen } from "@testing-library/react";
import { Markdown } from "../src";

it("Markdown renderiza estrutura sem interpretar HTML", () => {
  const { container } = render(<Markdown>{"# Título\n\n- **um**\n- dois\n\n<script>alert(1)</script>"}</Markdown>);
  expect(screen.getByRole("heading", { name: "Título" })).toBeInTheDocument();
  expect(container.querySelectorAll("li")).toHaveLength(2);
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toContain("<script>alert(1)</script>");
});

it("Markdown renderiza tabelas (com alinhamento) e links seguros", () => {
  const md = "Resumo:\n\n| Canal | Inscritos |\n|:---|---:|\n| Alfa | 1.200 |\n| **Beta** | 900 |\n\nVeja [o relatório](https://exemplo.dev/r) e [isto](javascript:alert(1)).";
  const { container } = render(<Markdown>{md}</Markdown>);
  const table = screen.getByRole("table");
  expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Canal", "Inscritos"]);
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  expect((table.querySelectorAll("td")[1] as HTMLElement).style.textAlign).toBe("right");
  expect(table.querySelector("strong")?.textContent).toBe("Beta");
  const link = screen.getByRole("link", { name: "o relatório" });
  expect(link).toHaveAttribute("href", "https://exemplo.dev/r");
  expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  // Esquemas perigosos não viram link.
  expect(container.querySelectorAll("a")).toHaveLength(1);
});

it("Markdown não trava com linhas que parecem tabela sem separador", () => {
  const { container } = render(<Markdown>{"a | b\n--- x ---\ntexto"}</Markdown>);
  expect(container.querySelector("table")).toBeNull();
  expect(container.textContent).toContain("texto");
});
