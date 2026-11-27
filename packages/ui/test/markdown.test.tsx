import { render, screen } from "@testing-library/react";
import { Markdown } from "../src";

it("Markdown renderiza estrutura sem interpretar HTML", () => {
  const { container } = render(<Markdown>{"# Título\n\n- **um**\n- dois\n\n<script>alert(1)</script>"}</Markdown>);
  expect(screen.getByRole("heading", { name: "Título" })).toBeInTheDocument();
  expect(container.querySelectorAll("li")).toHaveLength(2);
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toContain("<script>alert(1)</script>");
});
