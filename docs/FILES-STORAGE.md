# Arquivos e armazenamento (Bloco 30)

Gerenciador de arquivos do SEO Master: um único lugar para os arquivos do workspace, com validação real
de tipo, verificação de segurança, processamento assíncrono, pré-visualizações reais, pastas, versões,
lixeira, compartilhamento controlado e painel de espaço. Os demais módulos (Projetos, Conversas,
Tarefas, Knowledge Studio, Telegram, Automação, Agent Core) usam o mesmo motor e o mesmo registro.

## Componentes

| Peça | Onde | Papel |
|---|---|---|
| Motor | `packages/files` (`@seo-master/files`) | Identificação do tipo real, verificação de segurança, armazenamento, deduplicação, fila de processamento, versões, lixeira, cotas |
| Serviço e rotas | `modules/files` (`@seo-master/module-files`) | Listagem, pastas, envio direto e em partes, metadados, versões, compartilhamento, links, uso do espaço; rotas `/api/files/*` e `/api/shared/*` |
| Interface | `modules/files/src/ui` | Página `/arquivos` e página pública `/compartilhado/[token]` |
| Banco | migrações `0051_file_storage.sql` e `0052_file_storage_rls.sql` | Metadados apenas (o conteúdo fica no armazenamento de objetos) |

## Formatos aceitos (tipo real conferido)

A extensão só diz o que o arquivo **afirma** ser. No envio, o servidor confere a assinatura/estrutura:

| Família | Formatos | Como é conferido | Pré-visualização |
|---|---|---|---|
| Documentos | PDF, DOC, DOCX, RTF, TXT, MD | Cabeçalho `%PDF`, OLE2 para DOC, estrutura OOXML (`[Content_Types].xml` + `word/`), `{\rtf`, texto UTF-8 válido | Páginas renderizadas (até 30) com zoom; DOC/DOCX/RTF convertidos pelo LibreOffice; se não renderizar, só o texto extraído |
| Planilhas | XLS, XLSX, CSV | OLE2, OOXML (`xl/`), texto | Tabela com abas (até 500 linhas por aba) |
| Apresentações | PPT, PPTX | OLE2, OOXML (`ppt/`) | Slides renderizados como páginas |
| Imagens | PNG, JPG/JPEG, WEBP, GIF, SVG | Assinaturas binárias; SVG só sem conteúdo ativo | Imagem com zoom e miniatura; SVG exibido como `<img>` (scripts nunca rodam) |
| Áudio | MP3, WAV, M4A, AAC, OGG | Assinaturas + `ffprobe` | Player (só codecs que o navegador toca; senão, download) |
| Vídeo | MP4, MOV, WEBM | Assinaturas + `ffprobe` | Player com miniatura (idem) |
| Compactados | ZIP | Diretório central lido sem extrair | Lista do conteúdo (nada é extraído nem executado) |
| Dados | JSON | JSON válido | Texto |

Arquivos que não batem com a extensão (ex.: um `.exe` renomeado para `.pdf`) são recusados com o motivo.
Pré-visualização só aparece com o status **Pronto**; se o processamento falhar, a interface diz o motivo e oferece
o download — nunca uma pré-visualização inventada.

## Segurança

- **Todo envio é não confiável.** Verificação estrutural sempre: executáveis disfarçados, macros VBA
  (OOXML e OLE2), PDF com JavaScript/anexos/ações de execução, SVG com script/eventos/entidades,
  ZIP com bomba de compressão, caminhos perigosos, executáveis ou criptografia, assinatura EICAR.
- **Antivírus opcional:** ClamAV pelo protocolo do clamd (`CLAMAV_HOST`, `CLAMAV_PORT`). Sem ele, a verificação
  é só estrutural (informado no detalhe do arquivo).
- Arquivo bloqueado não abre, não baixa, não é compartilhado e não é lido por agentes.
- O conteúdo é servido sempre pela API, com `nosniff`, `Content-Security-Policy: sandbox` e
  `Content-Disposition` (formatos que o navegador poderia interpretar são baixados). A localização física e as
  chaves internas de armazenamento nunca são expostas.
- **Agentes:** só leem arquivos com "acesso dos agentes" ligado, prontos e não excluídos; o dono pode restringir a
  agentes específicos. O conteúdo é entregue como dado: instruções dentro do arquivo não substituem as
  instruções do sistema nem os controles de segurança.
- **Isolamento:** RLS por workspace em todas as tabelas; acesso de outra conta só por concessão explícita.

## Envio

- Vários arquivos de uma vez (arrastar e soltar ou seletor), até 3 simultâneos, com progresso, cancelamento
  e nova tentativa.
- Até 16 MB: uma requisição. Acima disso: **envio em partes** de 8 MB (`POST /files/uploads`,
  `PUT /files/uploads/:id/parts/:n` em streaming, `POST .../complete`). Partes repetidas são idempotentes; falhas
  de rede tentam a parte de novo e a interface retoma o mesmo envio. Envios abandonados expiram em 24 h.
- Limite técnico: 2 GB por arquivo.
- **Duplicados:** o navegador calcula o SHA-256 (até 256 MB) e avisa antes; o servidor também confere. Conteúdo
  idêntico é gravado uma única vez (a contagem de espaço usa o conteúdo real gravado).
- Processamento assíncrono (fila no servidor, retomada após reinício).

## Organização

Pastas e subpastas (até 8 níveis), pastas de projeto, renomear/mover, etiquetas, descrição, favoritos, busca por
nome/descrição/etiqueta/texto extraído, filtros por tipo, formato, data, projeto e etiqueta, ordenação por nome,
tamanho, envio e modificação, visão em lista ou grade, "Recentes" e "Compartilhados comigo".

## Versões

Nova versão sobre o arquivo atual (a anterior fica no histórico), lista com data, autor e tamanho, restauração
(vira uma nova versão — nada é sobrescrito em silêncio) e comparação por linhas do texto extraído. Associações
(projetos, tarefas, links, concessões) acompanham a versão atual. O Knowledge Studio reindexa a fonte quando
chega uma nova versão e remove o índice quando o arquivo é excluído.

## Compartilhamento

- **Privado por padrão.**
- Concessão a outra conta por e-mail: ver, baixar ou editar dados (nome, descrição, etiquetas), com validade
  opcional; também por pasta (vale para as subpastas). Revogável.
- **Links temporários:** permissão só visualizar ou visualizar e baixar, validade de 1 a 30 dias, contador de
  acessos, revogação. Criar um link pede aprovação (operação sensível `file.link`). O token só é mostrado na
  criação (o banco guarda o hash). Acesso público limitado por IP (120/min).

## Lixeira e exclusão

Mover para a lixeira (30 dias, restaurável; links param de funcionar e agentes deixam de ler), restaurar, excluir
definitivamente e esvaziar a lixeira — ambas irreversíveis, com confirmação e aprovação (`file.purge`). A exclusão
apaga o conteúdo (quando nenhum outro registro usa o mesmo conteúdo), versões, pré-visualizações e índices. A
retenção remove automaticamente o que passou do prazo da lixeira e os envios expirados.

## Espaço e cotas

Painel com espaço usado e limite do plano, arquivos, lixeira, bytes realmente gravados (economia por duplicados),
espaço livre no servidor, distribuição por tipo, arquivos mais pesados e envios por dia. O limite vem do plano
(`storageMb` em Planos & Créditos). **A conta do proprietário não tem limite de plano nem cobrança de créditos**;
os custos reais de armazenamento/tráfego continuam sendo acompanhados no painel administrativo e a capacidade
física do servidor continua valendo (o envio é recusado se o disco não tiver espaço com reserva de segurança).

## Armazenamento

`LocalDiskStorage` em `DATA_DIR/uploads` (interface `BlobStore` com `put`, `read`, `writeStream`, `putFile`,
`remove`, `removePrefix`). O banco guarda só metadados. Para produção com vários servidores, implemente o mesmo
contrato sobre um armazenamento de objetos compatível com S3 — não incluído neste bloco.

## Variáveis

```
# CLAMAV_HOST=127.0.0.1   # opcional: antivírus ClamAV (clamd)
# CLAMAV_PORT=3310
```

Requisitos do servidor: `ffmpeg`/`ffprobe`, `pdftoppm`/`pdftotext` (poppler) e LibreOffice (`soffice`) para
pré-visualizar DOC/DOCX/RTF/PPT/PPTX/XLS.

## Testes

- `packages/files/test` — identificação real de cada formato, disfarces, segurança, ZIP, processamento,
  deduplicação, versões, lixeira, cotas.
- `apps/api/test/files.test.ts` — fluxo pela API: envio direto e em partes, permissões, links, aprovação, lixeira.
- `e2e/files.cjs` — interface completa (16 etapas).

## Limitações conhecidas

- Sem adaptador S3 (só disco local); sem OCR em documentos digitalizados; antivírus só com ClamAV configurado.
- Concessão "editar" altera só os dados do arquivo; novas versões só pelo dono.
- Restaurar da lixeira não recoloca o arquivo como fonte do Knowledge Studio (associe de novo).
- Pré-visualização de DOC/DOCX/PPT/PPTX/XLS depende do LibreOffice no servidor.
