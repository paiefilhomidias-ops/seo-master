import { sanitizeSvg, SvgRejectedError } from "../src/svg";

describe("sanitizeSvg", () => {
  it("mantém desenho seguro e remove scripts, eventos e referências externas", () => {
    const dirty = `<svg viewBox="0 0 512 512" onload="alert(1)"><script>alert(2)</script><defs><linearGradient id="g"><stop offset="0" stop-color="#d71920"/></linearGradient></defs><circle cx="256" cy="256" r="200" fill="url(#g)" onclick="x()"/><rect width="10" height="10" fill="url(https://evil.example/x)"/><foreignObject><div>x</div></foreignObject><image href="https://evil.example/a.png"/><a href="javascript:alert(3)"><path d="M0 0"/></a></svg>`;
    const clean = sanitizeSvg(dirty);
    expect(clean).toContain('<circle cx="256" cy="256" r="200" fill="url(#g)"/>');
    expect(clean).not.toMatch(/script|onload|onclick|evil|foreignObject|javascript|<image|<a /i);
    expect(clean.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  });
  it("rejeita entradas perigosas ou inválidas", () => {
    expect(() => sanitizeSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 1 1"></svg>')).toThrow(SvgRejectedError);
    expect(() => sanitizeSvg("<div>oi</div>")).toThrow(SvgRejectedError);
    expect(() => sanitizeSvg('<svg viewBox="0 0 1 1"><g>')).toThrow(SvgRejectedError); // incompleto
  });
});
