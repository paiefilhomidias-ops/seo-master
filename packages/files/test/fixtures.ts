import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Gera arquivos REAIS de cada formato (ffmpeg, zip, PDF escrito à mão) para os testes. */
export function makeFixtures() {
  const dir = mkdtempSync(join(tmpdir(), "sm-files-fx-"));
  const p = (n: string) => join(dir, n);
  const ff = (...args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
  ff("-f", "lavfi", "-i", "color=c=blue:s=320x200", "-frames:v", "1", p("img.png"));
  ff("-f", "lavfi", "-i", "color=c=red:s=320x200", "-frames:v", "1", p("img.jpg"));
  ff("-f", "lavfi", "-i", "sine=frequency=440:duration=1", p("tone.mp3"));
  ff("-f", "lavfi", "-i", "sine=frequency=440:duration=1", p("tone.wav"));
  ff("-f", "lavfi", "-i", "testsrc=s=160x120:d=1:r=10", "-pix_fmt", "yuv420p", "-c:v", "libx264", p("clip.mp4"));
  writeFileSync(p("notes.md"), "# Plano\n\nPúblico: jovens de 18 a 25 anos.\n");
  writeFileSync(p("data.csv"), "canal,inscritos\nA,100\nB,200\n");
  writeFileSync(p("bad.json"), "{nope");
  writeFileSync(p("fake.pdf"), "isto não é um pdf");
  writeFileSync(p("eicar.txt"), "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
  writeFileSync(p("evil.png"), Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 1)]));
  writeFileSync(p("safe.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  writeFileSync(p("evil.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  writeFileSync(p("doc.pdf"), minimalPdf("Relatorio trimestral do canal"));

  // OOXML mínimos válidos (estrutura conferida pelo detector e lida pelos extratores).
  const ooxml = (name: string, files: Record<string, string>) => {
    const d = mkdtempSync(join(tmpdir(), "sm-ooxml-"));
    for (const [k, v] of Object.entries(files)) {
      mkdirSync(join(d, k, ".."), { recursive: true });
      writeFileSync(join(d, k), v);
    }
    execFileSync("zip", ["-q", "-r", "-X", p(name), "."], { cwd: d });
  };
  const ct = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';
  ooxml("doc.docx", { "[Content_Types].xml": ct, "word/document.xml": '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Roteiro do episodio um</w:t></w:r></w:p></w:body></w:document>' });
  ooxml("sheet.xlsx", {
    "[Content_Types].xml": ct,
    "xl/workbook.xml": '<workbook><sheets><sheet name="Dados" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Video</t></is></c><c r="B1" t="inlineStr"><is><t>Views</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Intro</t></is></c><c r="B2"><v>42</v></c></row></sheetData></worksheet>',
  });
  ooxml("deck.pptx", { "[Content_Types].xml": ct, "ppt/presentation.xml": "<p:presentation xmlns:p='p'/>", "ppt/slides/slide1.xml": "<p:sld xmlns:p='p' xmlns:a='a'><a:t>Slide de abertura</a:t></p:sld>" });
  ooxml("macro.docx", { "[Content_Types].xml": ct, "word/document.xml": "<w:document xmlns:w='w'/>", "word/vbaProject.bin": "x" });
  ooxml("fake.docx", { "readme.txt": "não sou docx" });
  ooxml("bundle.zip", { "a.txt": "um", "b/c.md": "# dois" });
  ooxml("exe.zip", { "setup.exe": "MZ" });
  return { dir, p };
}

/** PDF 1.4 mínimo com uma página de texto (xref com deslocamentos corretos). */
export function minimalPdf(text: string) {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
