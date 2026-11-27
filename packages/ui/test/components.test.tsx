import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, IconButton, LogoMark, Select, ChatComposer, groupConversationsByDate } from "../src";

describe("Button", () => {
  it("fica desabilitado e ocupado durante o carregamento", () => {
    render(<Button loading>Salvar</Button>);
    const btn = screen.getByRole("button", { name: "Salvar" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
  });

  it("IconButton exige e expõe nome acessível", () => {
    render(<IconButton label="Fechar" icon={<span />} />);
    expect(screen.getByRole("button", { name: "Fechar" })).toBeInTheDocument();
  });
});

describe("LogoMark", () => {
  it("é uma imagem nomeada, ou decorativa quando há texto ao lado", () => {
    const { rerender, container } = render(<LogoMark />);
    expect(screen.getByRole("img", { name: "SEO Master" })).toBeInTheDocument();
    rerender(<LogoMark decorative />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("ChatComposer", () => {
  it("envia com Enter, quebra linha com Shift+Enter e limpa o campo", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<ChatComposer onSubmit={onSubmit} />);
    const box = screen.getByLabelText("Mensagem");
    await user.type(box, "linha 1{Shift>}{Enter}{/Shift}linha 2");
    expect(onSubmit).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledWith({ text: "linha 1\nlinha 2", files: [] });
    expect(box).toHaveValue("");
  });

  it("não envia vazio e mostra Parar durante a geração", async () => {
    const onStop = vi.fn();
    const { rerender } = render(<ChatComposer onSubmit={() => {}} />);
    expect(screen.getByRole("button", { name: "Enviar mensagem" })).toBeDisabled();
    rerender(<ChatComposer onSubmit={() => {}} isGenerating onStop={onStop} />);
    await userEvent.click(screen.getByRole("button", { name: "Parar geração" }));
    expect(onStop).toHaveBeenCalled();
  });

  it("anexa e remove arquivos", async () => {
    const user = userEvent.setup();
    render(<ChatComposer onSubmit={() => {}} />);
    await user.upload(screen.getByTestId("attachment-input"), new File(["x"], "roteiro.txt", { type: "text/plain" }));
    expect(screen.getByText("roteiro.txt")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remover roteiro.txt" }));
    expect(screen.queryByText("roteiro.txt")).not.toBeInTheDocument();
  });
});

describe("Select", () => {
  it("navega por teclado e seleciona", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select
        label="Modelo"
        value="a"
        onChange={onChange}
        options={[{ value: "a", label: "Alfa" }, { value: "b", label: "Beta", disabled: true }, { value: "c", label: "Gama" }]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Modelo: Alfa" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Enter}"); // pula a opção desabilitada
    expect(onChange).toHaveBeenCalledWith("c");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});

describe("groupConversationsByDate", () => {
  it("agrupa por período e prioriza fixadas", () => {
    const now = new Date(2026, 10, 27, 15);
    const groups = groupConversationsByDate(
      [
        { id: "1", title: "hoje", updatedAt: new Date(2026, 10, 27, 9) },
        { id: "2", title: "ontem", updatedAt: new Date(2026, 10, 26, 22) },
        { id: "3", title: "antiga", updatedAt: new Date(2026, 5, 1) },
        { id: "4", title: "fixada", updatedAt: new Date(2026, 0, 1), pinned: true },
      ],
      now,
    );
    expect(groups.map((g) => g.label)).toEqual(["Fixadas", "Hoje", "Ontem", "Mais antigas"]);
  });
});
