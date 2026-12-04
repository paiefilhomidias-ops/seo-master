/**
 * Função injetada na página (chrome.scripting.executeScript). Precisa ser autocontida: não usa nada
 * de fora. Mostra um aviso visível enquanto o agente opera, recusa páginas com captcha e nunca
 * envia formulários, lê ou preenche senhas, campos ocultos, arquivos ou dados de cartão.
 */
export function pageAct(a: { op: string; selectors: string[]; fields: { selector: string; value: string }[]; banner: string }) {
  const BANNER_ID = "sma-agent-banner";
  const showBanner = (text: string, persistent: boolean) => {
    document.getElementById(BANNER_ID)?.remove();
    const b = document.createElement("div");
    b.id = BANNER_ID;
    b.setAttribute("role", "status");
    b.style.cssText = "position:fixed;z-index:2147483647;left:12px;right:12px;bottom:12px;background:#141416;color:#ececee;border:2px solid #e5484d;border-radius:8px;padding:10px 14px;font:14px system-ui,sans-serif;display:flex;gap:12px;align-items:center;justify-content:space-between;box-shadow:0 4px 24px rgba(0,0,0,.5)";
    const t = document.createElement("span");
    t.textContent = text;
    const stop = document.createElement("button");
    stop.textContent = persistent ? "Fechar aviso" : "Parar agente";
    stop.style.cssText = "background:#e5484d;color:#fff;border:0;border-radius:6px;padding:6px 10px;font:inherit;cursor:pointer";
    stop.onclick = () => {
      if (!persistent) void chrome.runtime.sendMessage({ type: "stop" });
      b.remove();
    };
    b.append(t, stop);
    document.documentElement.append(b);
  };
  const captcha = () => Boolean(document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]'));
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  try {
    showBanner(a.banner, false);
    if (captcha()) return { ok: false, error: "A página exige captcha. O agente não resolve nem contorna captchas." };

    if (a.op === "web.read_page") {
      const text = (document.body?.innerText ?? "").slice(0, 200_000);
      const headings = [...document.querySelectorAll("h1,h2,h3")].slice(0, 60).map((h) => `${h.tagName}: ${clean(h.textContent)}`);
      const links = [...document.querySelectorAll("a[href]")].slice(0, 100).map((l) => `${clean(l.textContent).slice(0, 80)} → ${(l as HTMLAnchorElement).href}`);
      const desc = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
      const out = `Título: ${document.title}\nURL: ${location.href}\nDescrição: ${desc}\n\nTítulos:\n${headings.join("\n")}\n\nTexto:\n${text}\n\nLinks:\n${links.join("\n")}`;
      return { ok: true, text: out.slice(0, 250_000), summary: `Página lida: "${clean(document.title).slice(0, 80)}" (${text.length} caracteres).`, data: { title: document.title, url: location.href } };
    }

    if (a.op === "web.extract") {
      const parts: string[] = [];
      let total = 0;
      for (const sel of a.selectors) {
        let nodes: Element[] = [];
        try {
          nodes = [...document.querySelectorAll(sel)].slice(0, 50);
        } catch {
          return { ok: false, error: `Seletor inválido: ${sel}` };
        }
        total += nodes.length;
        parts.push(`# ${sel} (${nodes.length})\n${nodes.map((n) => clean((n as HTMLElement).innerText ?? n.textContent) + ((n as HTMLAnchorElement).href ? ` → ${(n as HTMLAnchorElement).href}` : "")).join("\n")}`);
      }
      return { ok: true, text: parts.join("\n\n").slice(0, 200_000), summary: `${total} elemento(s) extraído(s) de ${location.hostname}.`, data: { count: total } };
    }

    if (a.op === "web.fill_form") {
      if (document.querySelector('input[type="password"]')) return { ok: false, error: "A página tem campo de senha (login). O agente não preenche nem contorna logins." };
      const SENSITIVE = /password|passwd|senha|card|cartao|cvv|cvc|token|secret|captcha|otp/i;
      const filled: string[] = [];
      for (const f of a.fields) {
        let el: Element | null = null;
        try {
          el = document.querySelector(f.selector);
        } catch {
          return { ok: false, error: `Seletor inválido: ${f.selector}` };
        }
        if (!el) return { ok: false, error: `Campo não encontrado: ${f.selector}. Nada foi enviado.` };
        const tag = el.tagName.toLowerCase();
        if (!["input", "textarea", "select"].includes(tag)) return { ok: false, error: `${f.selector} não é um campo de formulário.` };
        const input = el as HTMLInputElement;
        const type = (input.type ?? "").toLowerCase();
        const ac = (input.getAttribute("autocomplete") ?? "").toLowerCase();
        if (["password", "hidden", "file", "submit", "button", "image", "reset"].includes(type) || ac.startsWith("cc-") || ac.includes("one-time-code") || ac.includes("password") || SENSITIVE.test(`${input.name} ${input.id}`))
          return { ok: false, error: `O campo ${f.selector} é sensível ou não editável e não pode ser preenchido.` };
        if (input.disabled || input.readOnly) return { ok: false, error: `O campo ${f.selector} está bloqueado na página.` };
        if (type === "checkbox" || type === "radio") input.checked = /^(1|true|sim|yes|on)$/i.test(f.value);
        else {
          const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : tag === "select" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, f.value);
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        (el as HTMLElement).style.outline = "2px solid #e5484d";
        filled.push(f.selector);
      }
      showBanner(`${a.banner} ${filled.length} campo(s) preenchido(s). O formulário NÃO foi enviado: revise e envie você mesmo, se quiser.`, true);
      return { ok: true, summary: `${filled.length} campo(s) preenchido(s) em ${location.hostname}; formulário não enviado (aguarda você).`, data: { filled } };
    }
    return { ok: false, error: "Operação desconhecida." };
  } finally {
    if (a.op !== "web.fill_form") setTimeout(() => document.getElementById(BANNER_ID)?.remove(), 1500);
  }
}
