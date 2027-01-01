# CLAUDE.md

Orientações para o Claude Code trabalhar neste repositório.

## O que é o projeto

**Pofu Code Studio** — app desktop Electron que é um *agente de código*: conecta-se a
qualquer API REST compatível com OpenAI (llama.cpp, Ollama, vLLM…) e dá ao modelo ferramentas
para ler/escrever/editar/apagar arquivos do workspace, buscar por conteúdo no projeto, rodar
comandos no terminal (com processos em segundo plano), chamar APIs por HTTP, tirar print de
páginas web, pesquisar na web e anexar arquivos ao chat.

Idioma: **pt-BR para as pessoas, inglês para o modelo**. Commits, comentários, documentação e
UI são em português — mantenha isso. Já tudo que é ENVIADO ao modelo (o `system_prompt`, as
descrições das ferramentas e seus parâmetros, e os `error`/`hint`/`note` que voltam de uma tool
call) é em **inglês**, porque é a língua em que os modelos foram treinados a seguir instrução e
a chamar ferramenta. O agente **não é preso a idioma nenhum**: o prompt manda responder na língua
de quem escreveu, porque o app é usado fora do Brasil — não volte a fixar pt-BR ali. Ao mexer
nessas strings, olhe para quem elas vão: card de ferramenta, modal e mensagem de erro na tela
são da INTERFACE e continuam em pt-BR.

## Estrutura

| Arquivo | Papel |
|---|---|
| [src/main.ts](src/main.ts) | Processo *main* do Electron. Todos os `ipcMain.handle` (fs, spawn de comandos, store, web search/fetch), janela e menu. |
| [src/preload.cts](src/preload.cts) | Ponte `contextBridge` → `window.electronAPI`. Toda nova capacidade do main precisa ser exposta aqui. É `.cts` porque o preload é CommonJS (sai como `preload.cjs`). |
| [index.html](index.html) | UI inteira: Tailwind (vendorizado), `<style>` grande no topo, markup e modais. Carrega `out/renderer.js` ao final. |
| [src/renderer.ts](src/renderer.ts) | Cérebro do renderer: estado dos chats, loop do agente, definição das `tools`, streaming, execução de tool calls, render de mensagens. |
| [src/constants.ts](src/constants.ts) | `system_prompt`, `DEFAULT_SETTINGS` e os limites, todos comentados com o *porquê*: janela de leitura derivada do contexto, orçamento de histórico, prints por requisição, retries e trava de loop. |
| [src/tool-output.ts](src/tool-output.ts) | O que busca, listagem e terminal devolvem ao MODELO: texto compacto, não JSON. Também `globToRegex` e `suggestPaths`. |
| [src/edit-match.ts](src/edit-match.ts) | Casamento do `edit_file` (exato → CRLF → tolerante a espaço), reindentação e o lote `edits`. |
| [src/json-modelo.ts](src/json-modelo.ts) | Lista ou objeto que o modelo manda como texto JSON, às vezes com aspa faltando. |
| [src/atividade.ts](src/atividade.ts) | Textos do andamento: verbo da linha de atividade, resumo de uma linha de cada chamada e do grupo de consultas. Puro, testável em Node. |
| [src/outline.ts](src/outline.ts) | `list_definitions`: definições por linguagem (regex, sem tree-sitter) com a linha de cada uma. |
| [src/passos-captura.ts](src/passos-captura.ts) | `steps` do `capture_page`: valida o roteiro de interação e converte nomes de tecla do DOM para o `sendInputEvent`. Puro, testável em Node. |
| [src/loop-guard.ts](src/loop-guard.ts) | Trava de looping: bloqueia a chamada que já voltou com o mesmo resultado duas vezes seguidas. |
| [src/retry-policy.ts](src/retry-policy.ts) | Quando repetir uma requisição ao modelo e quanto esperar: escala de espera, `Retry-After`, erro idêntico que encerra. A classificação do erro fica no renderer. |
| [src/icons.ts](src/icons.ts) | Ícones SVG de traço (estilo Lucide) dos cards de ferramenta, cartões e chips. `poeIcone` não recria o SVG quando o ícone não mudou. |
| [src/mcp.ts](src/mcp.ts) | Cliente MCP no main: transportes stdio e Streamable HTTP, `initialize`/`tools/list`/`tools/call`. |
| [src/mcp-oauth.ts](src/mcp-oauth.ts) | Login OAuth dos servidores MCP remotos: descoberta pelo 401 (`resource_metadata`), registro automático do app, PKCE S256 com callback em `127.0.0.1`, tokens cifrados por servidor em `userData/mcp-oauth.json` e renovação. Só abre `https` (ou loopback) no navegador. |
| [src/mcp-adiadas.ts](src/mcp-adiadas.ts) | Carga sob demanda das ferramentas de servidor MCP grande: índice de nomes, busca do `load_mcp_tools` e o desembrulho de argumento aninhado. Puro, testável em Node. |
| [src/mcp-config.ts](src/mcp-config.ts) | Leitura do JSON de servidores MCP do formulário (puro, testável em Node): recusa chave repetida, que o `JSON.parse` resolveria apagando a primeira. |
| [src/updater.ts](src/updater.ts) | Atualização pelo app: escolhe o instalador do release, baixa conferindo o sha256 e instala (NSIS no Windows, `pkexec` no Linux). |
| [src/atalho-windows.ts](src/atalho-windows.ts) | Repara, ao abrir, o ícone do atalho do Menu Iniciar que ficou apontando para um `.exe` que não existe (pasta movida). |
| [src/types.d.ts](src/types.d.ts) | Tipos GLOBAIS (o arquivo não exporta nada de propósito): `Settings`, `Chat`, `ChatMessage`, `ElectronAPI`, `ProcEntry`. Main e renderer os enxergam sem importar. |
| [src/websearch.js](src/websearch.js) | **Arquivo gerado** — não edite, e não converta para `.ts`. Saída do `tsc` sobre o módulo portátil `…/chat/src/lib/websearch.ts`, mantido em OUTRO repositório. Os tipos dele estão em [src/websearch.d.ts](src/websearch.d.ts). |
| [src/computer.ts](src/computer.ts), [src/computer-windows.ts](src/computer-windows.ts), [src/computer-tools.ts](src/computer-tools.ts) | Captura real de monitores, mouse/teclado nativos no Windows e schemas visuais; permissão separada e capturas descartadas após uma ação. |
| [src/lembrete-copia.ts](src/lembrete-copia.ts) | Avisos que vão NO RESULTADO da ferramenta quando o trabalho mora num programa controlado por MCP: guardar cópia (a cada três renders sem salvar) e construir (a partir da segunda medição da referência sem nada montado). Também acha a referência do pedido (`referenciaDoRender`) e pede para olhar depois de três scripts sem imagem. Puro, testável em Node. |
| [src/transparencia.ts](src/transparencia.ts) | Compõe sobre cinza a imagem com fundo transparente antes de ela ir ao modelo. Puro, testável em Node. |
| [src/model-vision.ts](src/model-vision.ts) | Visão por capabilities ou modalidades de entrada do modelo selecionado. |
| `vendor/` | Libs offline do RENDERER (tailwind, marked, purify, highlight). Sem CDN. |
| `build/`, `dist/` | Recursos e saída do electron-builder. |

## Comandos

```bash
npm run build     # tsc: emite a saída em out/ (fonte em src/)
npm run typecheck # só checagem, sem emitir
npm start         # build + electron --no-sandbox . --ozone-platform=x11
npm run dist      # build + empacota .deb + .nsis
npm run dist:linux   # só o .deb
npm run dist:fedora  # só o .rpm — exige o rpmbuild (Ubuntu: apt install rpm; Fedora: dnf install rpm-build)
npm run dist:win     # só o .exe (NSIS)
```

Testes: `npm test` e `npm run test:integration`. Não há linter. Confira também o layout no app real.

## TypeScript / layout do build

Toda a fonte compilável vive em `src/` (por isso `main.ts` e `preload.cts` foram movidos
para lá) e o `tsconfig.json` emite em **`out/`** (`rootDir: "src"`, `outDir: "out"`):
`src/main.ts → out/main.js`, `src/preload.cts → out/preload.cjs`, `src/renderer.ts →
out/renderer.js`. O `main` do package.json é `out/main.js`, o index.html carrega
`out/renderer.js` e o electron-builder empacota `out/**`. O `out/` é gerado e ignorado
pelo git; `prestart`/`predist` rodam o build antes. `src/websearch.js` é fonte
versionada (gerada noutro repositório) e vai junto no `out/` por estar dentro do rootDir.

A checagem é **frouxa de propósito** (`strict: false`, `noImplicitAny: false`,
`strictNullChecks: false`): a base veio de ~5 mil linhas de JS de DOM imperativo e ligar
`strict` de uma vez daria centenas de erros. Apertar isso é trabalho arquivo a arquivo, não
um flag no config.

No renderer, use os helpers `el(id)` e `q(seletor, raiz)` em vez de
`document.getElementById`/`querySelector` — eles devolvem `CampoUI` (um `HTMLElement` com as
propriedades de campo opcionais), que é o que evita um cast em cada uma das ~120 buscas.

## Fluxo de uma alteração no agente

Uma ferramenta nova exige tocar em **quatro** pontos, na ordem:

1. `ipcMain.handle('nome', …)` em [src/main.ts](src/main.ts)
2. exposição em [src/preload.cts](src/preload.cts) — e a assinatura em `ElectronAPI`, em [src/types.d.ts](src/types.d.ts)
3. entrada no array `tools` em [src/renderer.ts](src/renderer.ts) (`const tools = [`: o schema JSON enviado ao modelo)
4. o `case` no executor `runTool`, a entrada em `TOOL_META` (rótulo, `icon` — um nome de
   [src/icons.ts](src/icons.ts), nunca emoji — e o `tom` que pinta o ícone pela categoria) e os
   `switch` de `summarizeToolCall`/`summarizeToolResult`, todos em [src/renderer.ts](src/renderer.ts)

Esquecer o passo 4 gera tool call que "funciona" mas aparece cru na UI. (Os números de linha
saíram daqui de propósito: o renderer muda todo dia e eles apontavam para o lugar errado.)

## README — mantenha atualizado

A pasta `docs/` contém apenas guias gerais e referências permanentes, organizados por assunto. Não criar documentação por versão, data ou sessão em nenhum lugar dessa pasta, incluindo notas de versão, changelogs, resumos de alterações e relatórios de testes. Atualizar o guia existente quando o comportamento mudar. Novos guias só para assuntos permanentes, com link em `docs/README.md`. Resultados de testes ficam na resposta ou no PR. Logs e arquivos opcionais de diagnóstico ficam fora do repositório.

O [README.md](README.md) é a vitrine do projeto e **envelhece rápido**: quando foi reescrito,
metade das ferramentas do agente não estava documentada lá. Toda alteração que muda o que o
usuário vê ou pode fazer exige atualizar o README **no mesmo commit**:

- ferramenta nova, renomeada ou removida → tabela de ferramentas
- funcionalidade ou opção nova na UI → seção correspondente + captura, se for visual
- mudança em requisitos, instalação ou configuração → as seções respectivas

As imagens ficam em `docs/img/` e são geradas do app REAL (nunca mockup). Se a interface
mudou, refaça a captura afetada em vez de deixar a antiga: print desatualizado engana mais
que a ausência dele.

## Convenções

- ES modules (`"type": "module"`) no main; renderer também usa `type="module"`.
- Sem framework de UI: DOM imperativo (`document.createElement`). Siga o padrão dos
  `render*`/`build*` existentes em vez de introduzir templates ou libs.
- **Comentário só quando é necessário.** O padrão é NÃO comentar: código claro não precisa de
  legenda, e comentário genérico é ruído que ainda envelhece errado — quando o código muda e a
  legenda fica, ela passa a mentir. Escreva um comentário quando a resposta for sim a alguma
  destas: o *porquê* não se deduz lendo a linha? há uma armadilha que faria alguém "consertar"
  isso de volta? o número saiu de uma medição? o comportamento é contraintuitivo (ordem que
  importa, efeito colateral, limitação de servidor)? Se for não, não comente.
  Não escreva: o que a linha já diz (`// cria o elemento` sobre um `createElement`), rótulo de
  seção (`// ---- helpers ----`), nome repetido em prosa, nem passo a passo do óbvio.
  Veja [src/constants.ts](src/constants.ts) para o tom: cada limite diz o motivo de existir
  (ex.: `maxTokens` alto porque modelo de raciocínio gasta orçamento no bloco de think e corta
  o JSON do tool call). Mantenha esse estilo ao mexer em constante ou heurística — e prefira
  UM comentário que explique a decisão a vários espalhados narrando a implementação.
- Mudanças de comportamento do agente quase sempre significam ajustar o `system_prompt` em
  [src/constants.ts](src/constants.ts) — não espalhe instruções pelo renderer.

## Armadilhas conhecidas

- **Leitura completa e continuação exata**: `read_file` não tem teto fixo de linhas.
  O main aplica `fileWindow` de `src/tool-results.ts`: arquivos que cabem no orçamento
  voltam inteiros; os demais incluem `char_offset` (UTF-16, base 0), inclusive no meio
  de uma linha minificada. Preserve CRLF e pares Unicode nas fronteiras. O renderer só
  formata. O orçamento considera contexto, reserva da resposta e teto de histórico.
  **Exceção medida — código grande sem recorte**: `read_file` sem `query`/`offset`/`limit`/
  `char_offset` num arquivo de código a partir de `READ_OUTLINE_MIN_CHARS` (60 mil) devolve
  a ESTRUTURA (`list_definitions`) com as linhas e a instrução de ler só o trecho; o inteiro
  sai com `full: true`. Com o Qwen 27B local, num arquivo de 230 mil caracteres, achar uma
  função lendo tudo custou 182 s e 122 mil tokens de prompt; com a estrutura, 12,8 s e 13
  mil (o modelo seguiu para `search_files`). Não é o corte calado que já apagou arquivo: é
  explícito, e a estrutura NÃO entra em `arquivosLidos`, então o `write_file` continua
  exigindo ter lido o conteúdo. Texto, JSON e log (sem estrutura) seguem voltando inteiros.
- **Saídas recuperáveis**: não corte uma string JSON depois de serializá-la. Use
  `encodeToolResult` / `ToolResultStore` e a ferramenta `read_tool_result`, com cursor ou
  consulta literal. Cache por conversa: até 32 resultados e 8 Mi caracteres, em memória.
  `retainToolOutput` salva a saída integral em `ChatMessage.retainedResult` antes de
  persistir o turno. Restaure pelo ID no chat ativo após reiniciar ou expulsar uma entrada.
  `toApiMessages` exclui esse campo; nunca envie o conteúdo completo por acidente. Não
  repita automaticamente comandos ou POSTs. O cache não cria arquivos no workspace.
- **Histórico compactado**: preserve os pares chamada/resultado e as mensagens originais.
  Os avisos usam `history:<tool_call_id>`, resolvido no histórico do chat ativo. Se a
  mensagem original possui `retainedResult`, recupere sua saída integral. Conversas antigas
  sem esse campo só preservam a janela original. Reduza do mais antigo para o mais novo, inclusive
  entre os recentes, para evitar podar imediatamente uma leitura recém-recebida.
- **Marcas de poda são índices**: `podaManualAte`/`podaAutoAte` apontam posições de
  `chat.messages`, então todo truncamento passa por `truncaHistorico`, que as leva junto. Sem
  isso, editar a primeira mensagem de um chat de 1794 deixou as marcas em 1794 com 45 mensagens,
  e o `Math.min(marca, length)` virou "compactar tudo": cada resultado chegava ao modelo como
  aviso de compactado, ele pedia de volta com `read_tool_result` e acabou lendo `package.json`
  com `type` e `powershell Get-Content`. Marca maior que o histórico é tratada como corrompida
  no `compactToolResults` e zerada (chats salvos antes da correção).
- **`edit_file` antes de `write_file`**: alterar arquivo existente é trabalho de `edit_file`
  (troca de trecho exato). Reescrever tudo com `write_file` gasta tokens de saída à toa e a
  geração é cortada no meio, truncando o arquivo. O prompt e as descrições das ferramentas
  reforçam isso — não afrouxe.
- **A substituição do `edit_file` é montagem por fatia, nunca `replace`**: mesmo com pattern
  string, o `String.prototype.replace` continua expandindo `$&`, `` $` ``, `$'`, `$1` e `$$`
  DENTRO do texto de substituição. Um `new_text` com `$$var` (PHP, sed, LaTeX) era gravado
  corrompido e ainda voltava `success: true` — erro silencioso, do tipo que só aparece muito
  depois. O `applyEdit` (`src/edit-match.ts`) acha os trechos e monta o resultado com `slice`,
  do fim para o começo, o que é literal e serve aos dois modos.
- **Tolerância do `edit_file` para em espaço em branco**: quando o exato falha, o `applyEdit`
  tenta de novo comparando linhas inteiras sem indentação/espaço nas pontas, depois com
  sequências de espaço colapsadas, depois com aspas e traços tipográficos trocados pelos
  retos (a cadeia do Hermes, sem os dois níveis finais dele). Só grava se o casamento for
  ÚNICO; o `new_text` herda a indentação do arquivo (`reindent`, senão um bloco Python/YAML
  entraria no recuo errado) e o resultado diz `matched_ignoring_whitespace`. `replace_all`
  com mais de um casamento exige o texto exato. Casamento por SEMELHANÇA (o `block_anchor`/
  `context_aware` do Hermes) fica de fora de propósito: grava num trecho que só parece o
  pedido. Semelhança serve ao `editDiagnostics`, que mostra o candidato sem escrever. O
  motivo de existir a tolerância: sem ela, um espaço de diferença custava "trecho não
  encontrado → reler o arquivo inteiro → tentar de novo", uma leitura completa em tokens.
- **Edição que não muda nada é recusada, e a repetida vem com aviso**: o Qwen com contexto
  longo (252k tokens, raciocínio Máximo) planejava a correção no raciocínio e escrevia no
  `new_text` o trecho antigo sem a quebra de linha do fim. O app gravava, respondia `success`
  e apagava uma quebra; ele tirava print, via a tela igual e repetia. Numa conversa real de
  822 mensagens, 120 de 198 edições só mexiam em espaço (91 delas, só a quebra do fim) e uma
  mesma edição foi aplicada 51 vezes. A trava de looping não pegava: cada volta mudava
  `linesBefore`, PID e o `?v=` da URL do print, e editar é efeito colateral. Agora
  `trailing_only` (`applyEdit`) recusa sem gravar; espaço mudado no meio grava (indentação é
  legítima) com `whitespace_only` + `warning`; e `vezesJaAplicada` conta, pelo histórico do
  chat, a mesma edição já aplicada — a partir de 2 o resultado leva `repeated_edit`, e a
  partir de `EDICAO_REPETIDA_MAX` (3) ela é RECUSADA sem gravar, como bloqueio de looping. Só
  o aviso não bastou: continuando aquela conversa, o modelo alternou duas versões da mesma
  linha (A, B, print, print, A, B…) ~45 vezes, ignorando o `repeated_edit` em todas.
- **A contagem lê o `edits` como o modelo mandou**: no histórico os argumentos ficam crus, e o Qwen
  manda o lote como texto JSON. `vezesJaAplicada` só entendia lista, então todo lote em texto do
  mesmo arquivo tinha a MESMA assinatura vazia: a partir da 4ª edição legítima o app recusava como
  vaivém e, em três recusas, parava a execução (visto num chat real, com três edições inéditas do
  `parser.py`). Quem precisar das trocas de uma chamada usa `edicoesDaChamada`, nunca `args.edits`.
- **Lote do `edit_file` (`edits`) é tudo ou nada**: as trocas rodam em ordem, cada uma sobre o
  resultado da anterior, e qualquer falha devolve `edits[i]: …` sem gravar nada — por isso o
  erro manda reenviar o lote inteiro. O diagnóstico de "não encontrado" é feito contra o
  conteúdo JÁ com as edições anteriores do lote, que é o que a troca `i` enxergaria.
- **Quebra de linha do `edit_file`**: o `read_file` entrega as linhas de um arquivo CRLF com o
  `\r`, e o modelo copia o trecho sem ele — a busca exata nunca casava, e a dica ainda mandava
  reler, num vaivém que não convergia. Por isso a busca é refeita com o `old_text` convertido
  para CRLF (estratégia `crlf`), e o `new_text` é normalizado para a quebra do arquivo
  (`naQuebraDo`) **mesmo quando o `old_text` casou de primeira**: trecho de uma linha só não passa pelo fallback, e gravar LF no meio de um
  arquivo CRLF deixa quebras misturadas que quebram a edição SEGUINTE.
- **Imagem anexada pelo usuário usa o MESMO caminho do print**: bytes em
  `userData/screenshots` (com a poda de lá), caminho no histórico, data URL no `shotCache`
  e bloco `image_url` no `toApiMessages`. Não volte a mandar a MINIATURA no lugar dos
  pixels: ela tem 140 px e serve ao chip da UI; o modelo não leria nada nela. E o
  `hydrateShots` precisa rodar ANTES de montar o payload — inverter a ordem faz a imagem
  sumir da conversa depois de reabrir o app (o cache começa vazio e o payload sai sem ela).
  Sem os pixels o modelo não desiste: medido, ele instalou o Pillow com `pip` e escreveu um
  OCR em Python para responder sobre a imagem — 32 requisições contra 1.
- **`imagemPath` NÃO é o `path` do anexo**: o `path` de um `Attachment` já era o caminho
  relativo da MENÇÃO (@arquivo). Reaproveitá-lo para a imagem fez o app mandar um `.md`
  rotulado como PNG, e o servidor recusa a REQUISIÇÃO INTEIRA com 400 ("Failed to load
  image or audio file") — três tentativas e a conversa morre, com a mensagem sem relação
  nenhuma com o arquivo mencionado. Por isso o campo da imagem tem nome próprio e o
  `read-image` confere a assinatura do arquivo (PNG/JPEG/GIF/BMP/WEBP) antes de devolver:
  imagem faltando é ruim, turno morto é pior.
- **PNG com fundo transparente vai ao modelo sobre CINZA** (`achataTransparencia`, no
  `gravaImagemParaModelo` e no `save-attachment-image`): o servidor descarta o alfa e o pixel
  transparente costuma ser preto por baixo. Recriando o Tux a partir de um recorte, o modelo viu
  "corpo preto sobre fundo preto", escreveu três scripts para separar os dois e desenhou a
  iluminação em cima disso. Cinza médio e não branco, porque logo branco vazado sumiria. O
  resultado leva `transparent_background`, senão o cinza seria lido como parte da figura.
- **Prints e visão**: `capture_page` abre a URL numa `BrowserWindow` oculta (`offscreen: true`,
  necessário para o `capturePage()` não sair em branco) e devolve `{ text, image }`. O PNG vai
  para `userData/screenshots`; no histórico fica só o **caminho** (o base64 mora em `shotCache`,
  em memória) — persistir o base64 inflaria o `app-store.json`. O reenvio ao modelo só acontece
  com visão confirmada (`detectVision`): mandar `image_url` para modelo de texto derruba a
  requisição inteira. Confirmada = o `/v1/models` anuncia (`capabilities` ou `input_modalities`)
  ou, quando ele não diz NADA sobre entradas, a `sondaVisao` mandou uma imagem de 8×8 com
  `max_tokens: 1` e recebeu 200 — o `qwen-variant` do ai.pofuserver.com lê imagem e o
  `/models` dele só traz id, preço e `n_ctx`. A sonda roda uma vez por endpoint+modelo
  (`localStorage`); servidor de teste falso deve declarar `input_modalities`, senão a sonda
  conta como uma requisição a mais ao modelo. `full_page` existe porque sem ele o agente
  valida só a primeira dobra e declara "tudo certo" sem ter visto o rodapé.
- **Quais imagens voltam como pixels é uma JANELA que só anda em saltos**
  (`src/janela-visao.ts`, marca `chat.visaoDesde`, mesma ideia do `podaAutoAte`): ela junta
  imagens até um teto (17% do contexto, de `MAX_VISION_IMAGES` a `VISAO_TETO_IMAGENS`, 40) e
  então pula de uma vez até sobrarem as `MAX_VISION_IMAGES` mais recentes. Era "sempre as 2
  últimas": a cada print novo (capture_page, capture_screen, imagem de resultado MCP) a mais
  antiga saía do MEIO da conversa, o prefixo mudava ali e o servidor reprocessava tudo depois
  dela — num modelo híbrido (Qwen3.5/Qwen4), a conversa inteira, porque o estado recorrente
  só volta até o último turno. Medido no airun com o Qwen4-35B-A3B, 12 passos de agente com
  uma imagem nova cada: o jeito antigo zerava o cache a partir do 3º passo (25 mil tokens
  reprocessados); a janela quebra uma vez, no salto (10 mil). O `shotCache` precisa caber a
  janela inteira (senão a imagem some do payload por despejo), e as imagens enviadas entram
  na reserva da poda (`ultimasImagens` × `TOKENS_POR_IMAGEM`).
  O salto guarda também a primeira imagem do pedido atual (`chat.visaoFixa`): recriando um desenho
  em 3D, a referência era a mais antiga e saía no 1º salto, e o modelo passou a remedi-la por
  script em vez de modelar. A `fixa` só é escolhida no salto, e é índice como as outras marcas
  (`truncaHistorico`, `reparaChamadasSemResposta`). Resultado cuja imagem ficou de fora leva
  `IMAGEM_FORA_DA_JANELA`: o texto dele continua dizendo "attached to this result".
- **Muitas imagens por requisição esbarram no SERVIDOR, não no contexto**: cada uma custa ~1000
  tokens, mas quarenta renders em PNG somaram 48 MB e o pofuserver recusou com 413 (`BODY_LIMIT` de
  30 MB) — daí o JPEG acima de `IMAGEM_PNG_MAX_BYTES` (`dataUrlParaModelo`, usado por quem grava e
  por quem relê do disco, para a imagem não mudar entre um envio e outro). E ele gasta de 4 a 5 s
  por imagem que não tem em cache, calado, com a conexão fechada aos 30 s por uma página HTML de
  erro com status 200: depois de um reinício do servidor, o histórico cheio falharia em toda
  tentativa. Por isso `encolheJanelaDeVisao` salta já para a referência e as recentes no 413, ou na
  segunda queda seguida sem resposta. O airun de antes de 01/01/2027 guardava só 16 imagens: com
  19 no pedido ele responde 500 "image that is not registered", e a mesma proteção atende.
- **Render de programa MCP volta AO LADO da referência** (`ladoALado` no main, `referenciaDoRender`):
  recriando o Tux no Blender, a referência tinha ficado 60 mensagens atrás e o modelo comparava de
  memória — escreveu "olhos com pupilas" e "aceitável" para olhos tapados, e encerrou. Agora o
  `view_image` de um render devolve uma imagem só, referência à esquerda e render à direita, com a
  ordem de comparar parte por parte. Na execução seguinte, mesmo pedido, ele viu que o modelo
  estava espelhado e refez os pés. A referência é a primeira imagem do pedido aberta ANTES de mexer
  no programa externo, ou o anexo do usuário.
- **Em 3D a referência só dá posição e tamanho, nunca o contorno**: o prompt mandava medir a silhueta
  linha por linha e construir daqueles números. O modelo obedeceu: de frente o Tux batia, e de lado a
  barriga era uma placa e os pés, almofadas — e ele só olhou de lado depois de 68 mensagens. Daí os três
  ângulos numa imagem só desde o começo.
- **Não dê ao agente modelagem pronta** (funções de corpo/braço/pé, receita de como fazer cada parte):
  isso foi feito e retirado a pedido do dono do projeto. O teste de recriar uma imagem em 3D mede o que o
  modelo faz com o app, e a peça pronta responde por ele. O app melhora o que ele enxerga e como trabalha.
- **Blender de teste nunca com `--factory-startup` sozinho**: sem extensão ligada, ele apaga as
  bibliotecas do plugin em `extensions/.local`, as da instalação da pessoa. Aponte `BLENDER_USER_RESOURCES`
  para uma pasta temporária.
- **O raciocínio das etapas anteriores VOLTA ao modelo** (`reasoning_content` nas mensagens com
  `tool_calls`): sem ele, o modelo esquecia por que tinha feito cada coisa e refazia do zero peças
  que já estavam boas. `podaRaciocinio` limita a `RACIOCINIO_FRACAO` do contexto e apaga do mais
  antigo, de uma vez (cache de prefixo). Servidor que recusa o campo com 4xx entra em
  `semRaciocinioNaEntrada` e a mesma mensagem é reenviada sem ele.
- **Print da página inteira NÃO estica a janela**: era assim, e todo elemento de `100vh` esticava
  junto — o hero ocupava o print inteiro e as seções de baixo nunca apareciam (medido). Agora o
  `Page.captureScreenshot` do protocolo de depuração desenha além da janela
  (`captureBeyondViewport`) sem mudar a viewport; o debugger entra DEPOIS da navegação e sem
  `Page.enable`, que numa janela offscreen nunca responde. Quatro armadilhas desse modo, todas
  medidas: (1) ele desenha sem a barra de rolagem, e a página se reorganiza 15 px mais larga —
  por isso `scrollbar-width: none` vai ANTES de medir, senão o recorte perde a borda direita;
  (2) canvas 2D que não está sendo redesenhado sai EM BRANCO (gráfico desenhado uma vez,
  partículas de fundo) — `CANVAS_NO_FUNDO` copia o desenho para o fundo CSS dele, que é pintado;
  WebGL sai certo; (3) elemento `fixed` fica onde está na primeira tela — `FIXOS_NA_PAGINA_INTEIRA`
  estica o fundo que cobre a tela e leva a barra de baixo para o fim, senão o resto da página saía
  branco; (4) painel que rola por DENTRO (html/body a 100%, `main` com `overflow:auto`) não tem
  documento para medir — a maior área de rolagem é desenrolada com os ancestrais. A rolagem até o
  fim antes do print é o que dispara o `IntersectionObserver` das seções reveladas e as imagens
  lazy. O recorte (`crop_selector`) usa o mesmo caminho, em coordenadas do documento: elemento
  maior que a janela sai inteiro.
- **Recorte (`crop_selector`) é do DOCUMENTO, não do elemento**: o `Page.captureScreenshot` com
  `clip` desenha o que está naquele retângulo do documento. Elemento mais alto que a área de
  rolagem em que mora (mensagem longa no log de um chat) saía com o cabeçalho da página por cima
  e sem o próprio começo — visto nos prints reais do app, e era o "print recortado errado". O
  `PREPARA_RECORTE` desenrola a área de rolagem que não mostra o elemento inteiro, reduz o
  recorte ao visível quando o corte é de propósito (`overflow: hidden`, carrossel) e esconde a
  barra fixa/sticky presa no topo ou embaixo que ficou sobre um elemento maior que a janela;
  cada caso sai em `crop_note`. Overlay grande (modal, backdrop) não é escondido: ali a
  sobreposição é o que o usuário vê. Roda duas vezes, antes e depois de assentar.
- **Jogo e o que se mexe se testa JOGANDO** (`steps` do `capture_page`, `src/passos-captura.ts`):
  com um print só, o agente "testou" um jogo de corrida chamando `update(1/60)` 240 vezes num
  script e com um piloto automático num teste Node que ele afrouxou três vezes até passar; o
  carro voltando à largada a cada quadro só apareceu quando o usuário reclamou. Os passos usam
  `sendInputEvent` — teclado e mouse de verdade (`isTrusted`), que funcionam na janela offscreen
  sem foco (medido: segurar → 1 s = ~60 quadros de movimento) — e os quadros voltam numa grade
  só, numerada (`montaGrade`), porque a janela de visão conta IMAGENS. Toque sem `hold_ms` dura
  60 ms: o jogo que lê as teclas uma vez por quadro perdia keydown e keyup no mesmo quadro.
  Com `steps`, `full_page`/`crop_selector` são ignorados (os quadros são da viewport).
  Medido com o `qwen-variant` (raciocínio Máximo) na tarefa "o jogo tá injogável, a movimentação
  tá bugada": em 2 execuções de 25 min com o recurso e com uma regra própria no prompt, ele não
  chamou o `capture_page` nenhuma vez — foi direto à geometria em scripts Node. A regra saiu do
  prompt (custo fixo sem efeito medido); ficou a menção na regra de bug e na descrição da ferramenta.
- **Jogo nunca assenta, e não é defeito** (`CAPTURE_LOOP_MS`): o laço pede quadro sem parar e o
  HUD muda a cada quadro, então cada print de jogo esperava os 8 s e voltava `not_settled` (20
  de 20 num chat real). A sonda troca o `requestAnimationFrame` e conta os pedidos: pedido em
  toda sonda por 2,5 s, sem rede nem animação CSS finita, é laço — o print sai com
  `animation_loop`. Pixel do canvas sozinho não serve: o jogo parado na largada redesenha igual.
  Script sem `return`/`await` roda num `try { }` e devolve a última expressão (o modelo escrevia
  `'s=' + player.s` no fim e recebia null); o `try` mantém `let`/`const` locais e o erro com a
  mensagem.
- **O modelo não pede `full_page` sozinho**: em 20 capturas reais, nenhuma — com a regra no
  prompt. Por isso o resultado diz `below_the_fold` (quanto da página, ou do painel com rolagem
  própria, ficou fora) em vez de mais uma linha no prompt. Lateral `fixed`/`sticky` de altura
  cheia é esticada até o fim na página inteira: parava nos primeiros 800 px.
- **GPU ocupada derruba a captura**: com a GPU a 99% (jogo aberto, modelo local gerando), o
  print offscreen voltava `UnknownVizError` ou não respondia em 9 a 17 de cada 32 capturas, e a
  mesma captura passava em seguida; a 45% não falhou nenhuma. Daí as três tentativas do
  `comQuadro` (soltando o debugger antes de repetir, senão o pedido antigo ainda mexe na
  viewport) e o `CAPTURE_STEP_MS` de 10 s. Página dada como travada no meio NÃO pode degradar
  calada: o resultado diz que aquilo é a primeira dobra, e não o recorte ou a página pedidos.
  `enableDeviceEmulation` numa janela offscreen derruba o processo — a viewport maior que a
  tela vira só o aviso `viewport_note`.
- **Captura de UMA janela** (`capture_screen` com `window`): o print do monitor inteiro trazia o
  que o usuário estava fazendo, e o programa testado precisava ficar na frente dele. A fonte
  `window:<HWND>:0` do `desktopCapturer` desenha a janela mesmo coberta e mesmo FORA da tela
  (medido com um formulário de outro processo: visível, coberto e em x = -4000 saíram iguais);
  minimizada não tem pixels, por isso é restaurada sem ativar antes. Três armadilhas medidas:
  (1) a miniatura é AMPLIADA até o `thumbnailSize` pedido (586 px viravam 1600) — pede-se o
  tamanho real da janela, que vem do retângulo do DWM (`DWMWA_EXTENDED_FRAME_BOUNDS`, sem as
  bordas invisíveis) — e NÃO é isso que se pede ao capturador: ele entrega o retângulo inteiro
  menos a borda de redimensionar (4 px dos lados e embaixo, 1 em cima; nada na janela de tamanho
  fixo), com faixas pretas, ajustado ao tamanho pedido. Pedindo o visível, a régua de 100 px
  media 99 e o texto saía borrado; o `exactWindow` pede o tamanho de origem (`inset`, previsto
  pelo helper) e recorta; (2) o `execute_command` devolve o PID do `cmd.exe`, e a janela é de um
  filho — a busca por PID sobe a árvore de processos (`Process32`), e um pai que já saiu continua
  valendo porque o Windows guarda o PID dele; (3) com o usuário em outro programa o
  `SetForegroundWindow` é recusado, e o clique caía no programa errado — o helper solta um ALT
  antes de tentar de novo. `offscreen` só move janela de processo do agente (`ownPids`, os PIDs de
  `procs`): sem isso o agente podia esconder o editor do usuário. O deslocamento fica guardado
  para `offscreen: false` devolver a janela ao mesmo lugar. A ação numa janela confere no helper
  que o retângulo não mudou (`Same`), senão o clique cairia no ponto errado.
- **`capture_page` espera a página ASSENTAR**, não um tempo fixo: os 700 ms de antes fotografavam
  "Loading..." e animação de entrada pela metade — num chat real o agente subiu o `wait_ms` até
  8 s e o dashboard continuou em "loading...". Assentou = nenhuma requisição aberta (rastreada
  pelo `webRequest`, menos WebSocket e SSE, que ficam abertos para sempre no HMR) e a página sem
  mudança de DOM, canvas, animação finita ou fonte por `CAPTURE_QUIET_MS`, sem "Loading..." ou
  `aria-busy` na tela, até `CAPTURE_SETTLE_MS`. Estourou → o print sai assim mesmo e
  `not_settled` diz o que ainda mudava. O `webRequest` aceita UM ouvinte por evento e por sessão:
  o ouvinte é registrado uma vez e despacha pelo `webContentsId` — registrar a cada captura
  fazia capturas simultâneas trocarem o ouvinte uma da outra. Cada captura limpa o cache HTTP e
  os service workers da sessão: com CSS servido com `max-age`, o agente corrigia a cor e recebia
  a cor antiga no print seguinte.
- **HTTP 500 do llama.cpp**: tool call malformado é transitório; existem `MAX_REQUEST_RETRIES`
  e limpeza do histórico. Preserve esse tratamento ao mexer no loop de request.
- **Novas tentativas** (`RetryPolicy`, `src/retry-policy.ts`): eram 3 com espera fixa de 10 s,
  e duas quedas seguidas de túnel matavam a tarefa. Agora são até `MAX_REQUEST_RETRIES` (6),
  com a escala `RETRY_DELAYS_MS` (2/4/8/15/30 s, como o opencode e o Hermes) e o `Retry-After`
  do servidor só AUMENTANDO a espera — lido também do corpo, porque o cabeçalho de outra
  origem não é legível sem `Access-Control-Expose-Headers`. O mesmo 500 três vezes seguidas
  encerra antes (erro de template não passa esperando) — só o 500: o 503 "Loading model" do
  llama.cpp e o 502 do túnel voltam idênticos enquanto o servidor sobe, e são o que a escala
  existe para esperar. A contagem é por etapa do
  agente: zera a cada requisição nova do `while`. Duas armadilhas que já aconteceram: (1)
  todo `continue` do laço precisa de limite PRÓPRIO — o reenvio "sem o `return_progress`"
  olhava só o texto do erro, e um 4xx com "invalid argument" por outro motivo reenviava em
  looping sem fim e sem espera; a marca agora vai no erro (`progressoRecusado`), só quando o
  campo foi enviado naquela requisição; (2) `result` precisa ser zerado a cada volta — uma
  resposta vazia seguida de uma queda mostrava "o modelo não enviou uma resposta" no lugar
  do erro de rede.
- **Erro DENTRO do stream também passa pela política de tentativas** (`statusDoErroNoStream`): servidor
  que falha depois de abrir o stream já respondeu 200, e o erro vem num `data: {"error": …}`. Ele
  encerrava a tarefa na primeira falha com "Erro da API", sem repetir nem compactar. Visto aos 24 min
  de uma execução no pofuserver ("the prompt names an image that is not registered"); continuar, com
  o mesmo payload, resolveu. Agora vira `HTTP <status>` com o código do corpo, e 500 sem código. O 424 também
  é repetido (TGI e Bedrock o usam para "a geração falhou"): parou a mesma execução uma segunda vez.
- **Resposta vazia é tentada de novo**: 200 com `finish_reason: stop` e nada além de
  raciocínio (o Qwen fecha depois do `<think>` ou escreve o tool_call DENTRO dele, mais
  comum com raciocínio alto e contexto cheio de saída de processo) era tratado como fim do
  turno, e o cartão "O modelo não enviou uma resposta" aparecia no meio de uma tarefa longa.
  Agora `respostaVazia` repete até `MAX_EMPTY_RETRIES` vezes, sem espera (o servidor está de
  pé, e o cache de prefixo deixa o reenvio barato) e com contagem PRÓPRIA — dividir a das
  falhas fazia duas vazias seguidas de um 500 encerrarem sem nova tentativa.
  Stream que FECHA sem `finish_reason`, sem `[DONE]` e sem nada (proxy/túnel derrubando a
  conexão enquanto o prompt longo processa) lança `Stream interrompido` e entra na espera de
  reconexão. Fechou no meio (sem esses dois e sem o `usage` do último chunk): com uma chamada
  de ferramenta pela metade também lança — executar o JSON quebrado devolveria ao modelo um
  erro que ele não cometeu —; com texto, a resposta segue marcada como `cortado`, com aviso e o
  botão de continuar. Texto não é repetido sozinho porque servidor que omita os marcadores
  existe e continuaria funcionando. A última linha do buffer é processada no fim do stream:
  sem o `\n` final, o chunk do `finish_reason` se perdia.
- **Servidor travado tem prazo** (`SERVIDOR_PARADO_MS`, 3 min): o llama.cpp já parou no meio de
  um prompt com print (2.403 de 8.261 tokens) e não respondeu mais nem a outro pedido — o app
  esperava para sempre. Tempo limite fixo não serve, porque prompt longo leva minutos de verdade
  (177 s medidos). Por isso o vigia mede SILÊNCIO: com llama.cpp (detectado pelo `/props`) vai
  `return_progress`, que manda um pedaço por lote do prompt, e o prazo vale desde o envio; nos
  outros servidores só vale depois do primeiro byte. O `return_progress` NÃO pode ir para quem
  não é llama.cpp: a OpenAI recusa a requisição inteira por campo desconhecido. Travou → uma
  nova tentativa só (servidor travado não volta sozinho) e o cartão manda reiniciar o servidor.
  O progresso também aparece no indicador ("Lendo o prompt · X de Y tokens").
- **Compactação de contexto** (`compactToolResults`): sem ela o histórico cresce até estourar
  o `n_ctx` e a sessão morre. Duas regras que não podem cair: a mensagem `tool` nunca é
  REMOVIDA (um `tool_call` órfão faz o servidor recusar a requisição inteira, só o `content`
  é trocado), e a poda vale só para o **payload** — `chat.messages` continua íntegro em disco
  e na tela. O orçamento desconta o prompt de sistema e `maxTokens` do `n_ctx`; por isso
  `runAgent` faz `await refreshModelContext()` na primeira requisição — sem o `n_ctx` a poda
  não teria como dimensionar nada, justamente na conversa longa recém-reaberta.
  Três decisões da poda existem por causa do CACHE DE PREFIXO, e desfazer qualquer uma delas
  custa dinheiro sem aparecer na tela: (1) encurta do MAIS ANTIGO para o mais novo — a versão
  original andava do fim para o começo e preservava o início da conversa, o oposto do que o
  comentário dizia; (2) quando dispara, desce até `PODA_FOLGA` do orçamento em vez do mínimo
  que cabe; (3) grava até onde podou em `chat.podaAutoAte` — o que foi encurtado CONTINUA
  encurtado. Sem a marca, cada turno recalcula o corte do zero, a fronteira anda alguns
  tokens por requisição e o prefixo muda sempre. Medido nas conversas reais do próprio app
  (chat de 270 requisições, teto de 64k): com a marca, 5 requisições mudam o prefixo; sem
  ela, 160 — e a conta com desconto de cache chegava a ficar MAIOR que a de não podar nada.
  O `historyCap` (Ajustes) só APERTA o orçamento, nunca afrouxa: com `n_ctx` de 262k a poda
  nunca dispararia e cada requisição reenviaria o histórico inteiro — ~30 milhões de tokens
  de prompt num único chat medido. Vem desligado porque em servidor local podar só faz o
  servidor reprocessar de graça.
  **A janela do `read_file` acompanha o teto** (`readCharBudget` recebe o `historyCap`
  quando ele existe, não só o `n_ctx`). Sem esse acoplamento a leitura podia ser MAIOR que o
  histórico inteiro: o arquivo era encurtado no turno seguinte ao de ter sido lido e o agente
  relia o mesmo trecho para sempre. Medido em execução real, mesma tarefa e temperatura 0:
  sem teto, 6 requisições e 130k tokens; com teto de 8k e sem o acoplamento, 44 requisições e
  503k; com o acoplamento, 24 e 262k. Ou seja: teto apertado ainda é ruim, mas deixou de ser
  catastrófico. Numa sessão longa com teto sensato (64k) a mesma tarefa custou 19% menos que
  sem teto. Cuidado com o número simulado: replay de conversa gravada NÃO modela o agente
  mudando de comportamento, e foi por isso que a primeira estimativa (-50%) ficou otimista.
  **O código das chamadas antigas também é podado** (`src/poda.ts`): antes da marca, todo
  argumento de `tool_call` com mais de `ARG_LONGO` caracteres vira o começo dele + "omitted",
  sempre em JSON válido (o template do servidor faz o parse). Era um piso intocável: numa
  conversa de 625 mensagens montando um carro pelo MCP do Blender, 366 mil caracteres de
  Python contra 78 mil de resultados, e a poda nunca chegava ao alvo. As chamadas dos
  resultados recentes ficam inteiras — o modelo precisa do código que acabou de rodar para
  corrigir o erro dele. O `content` do assistente continua de fora.
  **A marca só anda se o salto valer** (`PODA_SALTO_MIN`): sem chegar ao alvo, ela andava a
  cada turno encurtando um resultado de 200 caracteres uns 12 passos atrás. Num modelo
  HÍBRIDO (o Qwen do pofuserver), mudar qualquer coisa antes do último turno reprocessa a
  conversa INTEIRA: 0% de cache e 89 s até o primeiro token a cada passo. No replay daquela
  conversa (312 requisições, orçamento estimado), 9–31 quebras de cache viraram 1.
- **Escrita sem leitura, ou com leitura velha**: `write_file` recusa sobrescrever arquivo
  existente que não está em `arquivosLidos` — e também o que MUDOU em disco depois da leitura
  (usuário editou, formatador rodou, "Desfazer" clicado): o mapa guarda o `mtimeMs` do que o
  agente viu e o main compara (`expectedMtimeMs`, `stale: true`). A checagem mora no main,
  junto da escrita, para não haver intervalo entre verificar e gravar. Todo handler que grava
  devolve o `mtimeMs` novo, e o renderer atualiza o mapa — senão a trava acusaria a própria
  edição do agente. `edit_file` só ATUALIZA quem já estava no mapa: editar um trecho não prova
  que o arquivo inteiro foi visto. A chave é `chaveArquivo` (minúsculas quando o caminho tem
  letra de unidade: no Windows "SRC/x.ts" e "src/x.ts" são o mesmo arquivo). Criar arquivo
  novo passa livre. O mapa zera ao trocar de chat.
- **Releitura sem mudança vira aviso**: `leiturasEntregues` guarda, por janela pedida
  (caminho + offset/limit/char_offset/query), o `mtimeMs`/tamanho e o `tool_call_id` que
  entregou o conteúdo. Mesma janela, arquivo igual e mensagem ainda VISÍVEL → volta
  `{unchanged: true}` com o `history:<id>` de reserva. "Visível" é estar depois das marcas
  `podaManualAte`/`podaAutoAte`: antes delas o conteúdo já vai ao servidor como aviso de
  compactado, e o "use o resultado anterior" apontaria para o nada. Sem `toolCallId` (harness
  de teste) não há deduplicação.
- **Janela de console no Windows**: `windowsHide: true` sozinho NÃO esconde nada quando o
  spawn também usa `detached: true`. `detached` vira `DETACHED_PROCESS`, e o `CreateProcess`
  ignora o `CREATE_NO_WINDOW` (o que o `windowsHide` liga) quando os dois vêm juntos — sem
  console herdado e sem o flag de esconder, o `cmd.exe` aloca um console PRÓPRIO e visível.
  Medido: `detached:true + windowsHide:true` abre 2 janelas por comando; `detached:false +
  windowsHide:true` abre 0. Por isso o `execute-command` só usa `detached` fora do Windows —
  os dois motivos do `detached` são POSIX (sudo e grupo de processos), e quem derruba a
  árvore no Windows é o `taskkill /T` do `killTree`. Não volte a ligar `detached` lá.
- **Saída de comando**: `execute_command`/`read_process_output`/`wait_for_process` passam por
  `saidaDeProcesso` no renderer: `cleanTerminalOutput` tira cor ANSI, redesenho de barra de
  progresso (`\r`: fica o último, que é o que o terminal mostraria), CRLF (no JSON cada `\r\n`
  custa 4 caracteres) e linhas repetidas em sequência; campos vazios e o eco do comando saem.
  O main ainda liga `NO_COLOR=1`. Saída grande não é cortada: vai para o `ToolResultStore` e
  volta por `read_tool_result`. O antigo `cortaSaida` com teto de 3000 caracteres cortava um
  `dir` ou um teste no meio, e o contorno (repetir o comando despejando em arquivo) gastava
  mais tokens do que o corte poupava.
- **Busca e listagem vão ao modelo em TEXTO**: JSON com as mesmas chaves repetidas em cada
  item custava mais que o conteúdo. `formatSearch` agrupa por arquivo no formato do `rg`
  (`N:` casou, `N-` contexto, `--` entre blocos, contexto sobreposto uma vez só) e
  `formatTree` escreve o caminho da pasta uma vez. Medido neste repositório: busca de 6,5–8,7
  mil caracteres caiu para 2,5–3,5 mil; `output_mode: "files"` para 64. O IPC continua
  estruturado — quem formata é o renderer. O `ToolResultStore` guarda string como está (sem
  `JSON.stringify`, que escaparia cada aspa e quebra) e o `restore` aceita texto não-JSON.
  Arquivo maior que a janela do `read_file` sai com `(large)` e uma linha dizendo para usar
  `read_file` com `query`: com a regra só no prompt, o `qwen-variant` listava a pasta e ia
  para `ls -la` no terminal. No caso de 5 MiB do `test:api`, passou de 1/6 para 5/6
  execuções. O `test:api` usa o mesmo `formatListing` do app: com outro formato, mediria
  outra escolha.
- **Enxugar prompt se mede com o modelo REAL**: a revisão da v1.5.1 tirou do prompt o bullet
  "quando o usuário dá um nome de arquivo, chame read_file direto… arquivo grande não precisa
  de ls/stat" por repetir a descrição da ferramenta — e o `test:api` mostrou o Qwen 27B
  voltando a fazer `list_files` → `ls -la && wc -c` pelo terminal no arquivo de 5 MiB, nas
  duas execuções, contra `read_file(query)` direto com o prompt anterior. Voltou o bullet e
  voltou a descrição antiga do `read_file` ("milhões de caracteres numa linha", "o orçamento
  não limita até onde a query busca"), que também tirava um `list_files` no caso de 20 MiB.
  Redundância entre prompt e descrição às vezes É o que faz o modelo obedecer: antes de
  cortar texto que ensina a escolher ferramenta, rode `npm run test:api` antes e depois.
  A regra "não leia nem busque arquivo com comando de shell, nem para conferir um valor"
  (medida no 1.4.2 e perdida na reescrita do 1.5.0) também voltou: sem ela o modelo achava os
  dois valores com `read_file(query)` e ainda rodava `grep` para conferir. Com temperatura 0
  o llama.cpp repete a mesma escolha em sequência, mas o estado do cache de prefixo muda as
  contas o bastante para virar um token: rode a suíte mais de uma vez antes de concluir.
  Exemplo do 1.12: a regra de não gastar crédito sem aprovação veio com "Free alternatives come
  first", e o Qwen3.8-35B passou a responder "17 + 25" de cabeça em vez de chamar a ferramenta MCP
  pedida (fazer a conta é "grátis"). Sem a frase, 5/5 em duas execuções seguidas.
- **Custo fixo por requisição**: `tools` + `system_prompt` vão em TODA requisição. Eram 21,3
  mil caracteres; a revisão levou a 17,2 mil tirando do prompt o que a descrição da
  ferramenta já dizia. Ao mexer numa descrição, meça (o comprimento de
  `JSON.stringify(tools)`) e não repita a regra nos dois lugares.
- **Trava de looping pelo RESULTADO** (`src/loop-guard.ts`): o opencode pausa quando as 3
  últimas chamadas são idênticas, e o próprio projeto documenta onde isso falha (A, B, A, B e
  repetição entre turnos). Aqui bloqueia a chamada que já voltou com o MESMO resultado duas
  vezes, sem nada com efeito colateral entre elas — leituras no meio não zeram, um `npm
  install` zera, mensagem do usuário ou resposta ao `ask_user` zeram. Comparar o resultado é
  o que evita o falso positivo de esperar um servidor subir (mesmo `capture_page`, resposta
  que muda). A assinatura tira campos voláteis (`pid`, `result_id`, `uptimeSec`…): sem isso
  dois `cat` que falham igual nunca contariam. Ferramenta MCP conta como efeito colateral,
  exceto a que o servidor declara `readOnlyHint`. Resultado "em andamento" (`status`/`state`
  `running`, `queued`, `in_progress`…) tem teto próprio, `LIMITE_EM_ANDAMENTO` (12): acompanhar
  um render do Higgsfield repete o mesmo `get_operation` e recebe o mesmo `running` até ele
  terminar. Com o teto de 2, a trava bloqueou o acompanhamento e o modelo foi dormir com
  `time.sleep(75)` no terminal.
  **Três bloqueios seguidos param a execução** (`BLOQUEIOS_PARA_PARAR`), com ou sem a trava
  de iterações: a trava só recusa a chamada, e o modelo preso num atrator repete a MESMA
  resposta. Visto na 1.13.5: a edição recusada como `trailing_only` voltou ~466 vezes, 460
  delas bloqueadas, com `safetyInteractions` desligado — cada uma uma requisição com o
  contexto inteiro, a temperatura 0,7. Mensagem do usuário zera a contagem. As recusas do
  vaivém de edição têm contagem própria (`recusasVaivem`), que os prints entre uma volta e
  outra não zeram — senão o A, B, print nunca chegaria a três seguidos. Os pares bloqueados
  repetidos saem do payload (`bloqueiosRepetidos`, `src/poda.ts`): 918 mensagens de bloqueio
  iguais mantinham o modelo no atrator ao continuar.
- **Orçamento de contexto**: `reservaTokens` desconta resposta, prompt de sistema, definições
  das ferramentas (`ultimoToolsChars` — antes ficavam de fora, ~3 mil tokens) e folga. A
  resposta reserva no máximo `RESPOSTA_MAX_FRACAO` do `n_ctx`: com o `maxTokens` de 650 mil de
  um perfil real, maior que qualquer contexto local, o histórico ficava só com o piso de 20%.
  `charsPorToken` é calibrado pelo `usage.prompt_tokens` que o servidor devolve (média móvel,
  por modelo; razão fora de 1,2–5 é descartada — um servidor falso de teste com contagem
  absurda afrouxou a poda do teste seguinte). Estouro de contexto (`estourouContexto`:
  `exceed_context_size_error` do llama.cpp, `context_length_exceeded` da OpenAI) aperta a poda
  em 25% e reenvia, até duas vezes, em vez de encerrar o turno; o `n_prompt_tokens`/`n_ctx`
  do erro também calibram. O llama.cpp manda `timings` (`cache_n`, `prompt_n`,
  `prompt_per_second`) no último chunk do stream: é daí que sai o "cache N%" na tela.
- **MCP** (`src/mcp.ts` no main, conversão no renderer): a config é o JSON do Claude Desktop/
  Cursor/Cline (`mcpServers`), guardada como TEXTO em `settings.mcpConfig` para não perder a
  formatação de quem colou. Nome no modelo: `mcp__servidor__ferramenta` (convenção do Claude
  Code), limitado a 64 caracteres. Do schema saem `$schema`/`$id` — há servidor de modelo que
  recusa a requisição inteira ao montar a gramática com eles —, e a descrição é cortada em
  1024 caracteres porque vai em toda requisição. No Windows o stdio sobe com shell e linha de
  comando montada à mão: `npx`/`uvx` são `.cmd`, que o Node só roda com shell desde o
  CVE-2024-27980, e args em array com `shell: true` é depreciado; por isso o `fechar` derruba
  a ÁRVORE (o PID é do `cmd.exe`). `mcp-sync` mantém conectado o servidor cuja config não
  mudou (reconectar um `npx` custa segundos) e sobe tudo em segundo plano: nem a janela nem o
  modal esperam. O main avisa a CADA servidor (`mcp-changed`): aplicando o estado só no fim, um
  `uvx` que não respondia segurava por 90 s as ferramentas dos remotos que já tinham conectado. `isError` é erro da FERRAMENTA (vai ao modelo com o texto do servidor); sem
  `success` e sem `isError` é o transporte que caiu. Ferramenta MCP não segue o fluxo de
  quatro passos: o schema vem do servidor e o `TOOL_META` é preenchido na hora.
  **Servidor grande é carregado sob demanda** (`src/mcp-adiadas.ts`): acima de
  `MCP_ADIAR_ACIMA_TOKENS` o payload leva só o índice de nomes, na descrição do `load_mcp_tools`, e o
  schema entra quando o modelo carrega (`chat.mcpCarregadas`, persistido, na ordem — o que entra vai
  para o FIM da lista, para não mexer no prefixo em cache). Medido num chat real com o Higgsfield: o
  primeiro pedido, com 543 caracteres de histórico, cobrou 135.900 tokens de prompt. Chamar uma
  adiada sem carregar também roda (o nome está no índice) e ela passa a ir com o schema. O
  `toolset` é recalculado a cada etapa do `while` por causa disso. A busca por palavra-chave vê também
  as ferramentas DIRETAS e, quando a consulta cita um servidor, só as dele: procurando só nas adiadas,
  "blender render … batch camera" carregou oito do Higgsfield (três geradores pagos) com as do Blender
  já no payload, e o schema novo zerou o cache (45 s até o primeiro token). Argumento embrulhado num campo
  que o schema não tem (`{"prompt":{"preset":…}}`) é desembrulhado (`desembrulhaArgs`): o servidor
  ignorou o campo e devolveu 53 mil caracteres de lista de presets.
  Imagem no resultado vira print, pelo mesmo `gravaImagemParaModelo` do `view_image`: a
  primeira que decodifica vai para `screenshots/`, aparece no card e volta como pixels com
  visão. Antes ela virava só "[image … not shown as text]", e o agente de um servidor do
  Blender modelava às cegas, salvando render em disco para abrir com `view_image`. O texto só
  a anuncia como anexada quando o renderer manda `vision: true`; sem visão a descrição antiga
  fica, para o modelo não procurar pixels que não vai receber.
- **O helper do Windows entra pelo stdin** (`src/computer-windows.ts`): em `-EncodedCommand` o
  programa já ocupava 31,6 mil dos 32.767 caracteres da linha de comando, e uma função a mais fez
  todo spawn falhar com `ENAMETOOLONG`. A codificação do console é definida no bootstrap, antes
  da primeira leitura: trocá-la depois recria o leitor e perde o pedido já lido.
- **`execute_command` com `args` e a linha inteira em `command`**: o modelo faz isso (`args: []`
  ou os mesmos pedaços de novo) e o spawn sem shell devolvia `ENOENT` — 5 vezes nas conversas
  reais, com o agente concluindo que o `git` não existia. Linha com espaço que não é um arquivo
  roda no shell e `args` é ignorado.
- **Lista e objeto chegam como TEXTO JSON, às vezes quebrado** (`ajustaTipos`/`jsonDoModelo`):
  num chat real o `edits` do `edit_file` veio como string 47 vezes, 45 delas sem a aspa de
  abertura da segunda chave (`"new_text": "…",old_text":"…"`). O lote virava "Empty old_text"
  e o agente passou a editar pelo PowerShell. A aspa é reposta só nas chaves que o schema
  declara e só depois de o JSON falhar como veio; se nem assim abrir, o erro diz que o `edits`
  é texto inválido, em vez de "Empty old_text". Quebra de linha crua dentro da string
  (um `args` com script Python em que o modelo escapou todas menos uma) também é escapada antes de
  desistir; o que não abre volta dizendo que `args` é texto inválido.
- **Subagente no limite de turnos escreve o relatório**: antes voltava só a última frase solta
  ("Let me verify…") e as leituras se perdiam; em conversas reais, 8 de 12 pararam assim. O
  turno final mantém as ferramentas no payload (prefixo em cache) e proíbe chamá-las.
- **Processos longos**: comandos que passam de `cmdTimeout` viram background e retornam PID,
  acompanhados por `read_process_output`/`stop_process`. Não converta isso em execução bloqueante.
  `wait_for_process` existe para o agente ESPERAR num turno só: sem ele, o modelo chamava
  `read_process_output` em looping ("já acabou?"), gastando o contexto inteiro num `npm install`.
  A detecção de "servidor ocioso" só arma o cronômetro DEPOIS da primeira linha de saída e só
  backgroundiza se o processo ainda estiver vivo — comando mudo/travado (ex.: `git status` num
  disco lento) termina no `close` e devolve a saída direto, sem virar PID à toa.
- **Shell por plataforma**: no Windows o comando roda no `cmd.exe` (`;` vira argumento; use
  `&`/`&&`), em Linux/macOS no `bash` (`;` e `&&` ok). A descrição da tool já documenta isso.
  Não troque para PowerShell: o 5.1 do Windows rejeita `&&` com parser error e tem ~1s de
  start-up por comando (medido).
- **Diff e desfazer**: toda escrita/edição/remoção grava um instantâneo em
  `userData/instantaneos` e devolve `snapshotId` + `diff`. O diff é do USUÁRIO — `comAlteracao`
  o remove do que vai ao modelo, senão cada edição custaria em contexto o dobro do arquivo. No
  histórico fica só o `snapshotId` (o `antes`/`depois` mora no instantâneo, e `get-diff`
  remonta na recarga). O desfazer também cria um instantâneo, e é isso que permite refazer.
  `calculaDiff` apara prefixo/sufixo iguais ANTES do LCS — sem isso a matriz teria o tamanho do
  arquivo e travaria o main —, mas depois reinsere esse entorno como contexto, senão o diff vira
  uma lista de linhas soltas.
- **Falha de requisição**: `classificaErroDeRequisicao` traduz o erro em causa + passos e diz se
  vale repetir. 5xx, stream interrompido e 429 (fora cota esgotada) são transitórios; 401, 404 e
  os demais 4xx falham igual em todas as tentativas e só atrasariam o diagnóstico. "Failed to
  fetch" é o mesmo texto para porta errada e para conexão derrubada no meio: só vira
  transitório quando o endpoint já respondeu nesta sessão (`enderecosQueResponderam`). O teste
  de "contexto grande demais" vale só para 4xx — o corpo de um 500 do llama.cpp despeja o
  template Jinja, que cita "context" à toa, e a falha passageira perdia as tentativas. Não
  volte a mostrar a exceção crua.
- **Confirmação**: `CONFIRM_TOOLS` (`execute_command`, `delete_file`, `http_request` fora de
  GET/HEAD/OPTIONS) e `execMode` `manual`/`auto` controlam o modal de aprovação. O valor pode ser
  `true` ou um teste sobre os argumentos. Ferramentas destrutivas novas devem entrar aí — e quem
  ganhar rótulo próprio no modal precisa de um `else if` em `showConfirmModal`.
- **Busca na web**: buscador NÃO se raspa por `fetch`. Medido em 01/08/2026: DuckDuckGo e
  Startpage devolvem 202/captcha e o Bing cai num muro de consentimento — mas o MESMO
  DuckDuckGo responde normalmente dentro de uma `BrowserWindow` oculta. Por isso o provedor
  `ddg-navegador` (via `comJanelaOculta`) entra em `extraProviders` e é o que ganha na prática;
  os scrapers HTTP ficam como reserva para outras redes. Não troque isso por `fetch` "para
  simplificar" — volta a falhar. A instância de `WebSearch` é única de propósito: cache e
  cooldown por provedor só servem se sobreviverem entre as buscas.
- **`loadURL` sem prazo trava**: ele só resolve no `did-finish-load`; numa página que nunca
  termina de carregar (anúncio pendurado, websocket) fica preso PARA SEMPRE e o tool call do
  agente nunca retorna. Todo `loadURL` aqui corre contra um `sleep` e chama `stop()` no
  estouro, aproveitando o que já renderizou.
- **O resto da janela oculta também trava**: `executeJavaScript` e `capturePage` não têm
  cancelamento, e numa página presa (script do agente que espera algo que nunca chega, laço
  infinito) nunca resolvem — o `capture_page` ficava pendurado e o usuário precisava fechar o
  app. Cada etapa passa por `comPrazo` (`CAPTURE_*` em `src/constants.ts`; o teste encurta pelo
  ambiente, `POFU_CAPTURE_*`), há um teto para a chamada inteira, e a página que estourou um
  prazo é marcada (`travada`): as leituras seguintes não esperam de novo e o processo dela é
  derrubado (`forcefullyCrashRenderer`), porque o laço continua queimando CPU depois do
  `destroy()`. Só no `capture_page`: no `comJanelaOculta` os subagentes buscam em paralelo, e
  não se derruba processo que pode ser de outra janela. `disableDialogs: true` nas duas: um
  `alert()` da janela invisível vira DIÁLOGO NATIVO na tela do usuário e prende a página até
  alguém clicar (medido: o load passou de 6 s esperando). Não troque isso pelo protocolo de
  depuração: o `Page.enable` numa janela offscreen antes da primeira navegação nunca responde,
  e a "proteção" travava a captura.
- **Chamada sem resposta envenena o chat**: o histórico é salvo em vários momentos de uma
  execução (até o "Sempre" do modal de confirmação chama `persist()` no meio das ferramentas),
  então fechar o app com uma ferramenta pendurada deixava no disco um `tool_call` sem o `tool`
  — e o servidor recusava TODA requisição seguinte daquele chat. `reparaChamadasSemResposta`
  (`src/reparo-historico.ts`) roda ao carregar o store e no começo do `agentTurns`: cada
  chamada órfã ganha um resultado "No result…" logo depois das que voltaram, levando junto as
  marcas de poda (são índices).
- **Parar solta ferramenta pendurada**: chamada IPC não se cancela, então a espera do
  `runTool` no `agentTurns` corre contra `sinalDeParada` (recriado a cada execução, disparado
  no `stopAgent`). O resultado é descartado e o modelo recebe "Stopped by the user before this
  tool returned". `delegate_tasks` e `ask_user` ficam fora (`TRATAM_PARADA`): tratam o Parar
  por conta própria e devolvem o parcial. As chamadas que sobram na mesma resposta recebem
  "Not run" — não "rejected", que ensinaria o modelo a não repeti-las ao continuar.
- **`depends` substitui o default**: declarar `depends` em `build.rpm`/`build.deb` no
  package.json TROCA a lista inteira do electron-builder — não acrescenta. O default do rpm
  inclui `at-spi2-core` e `libuuid`, que são `NEEDED` de verdade do binário do Electron
  (`libatspi.so.0`, `libuuid.so.1`); sem eles o `dnf install` conclui e o app não abre num
  Fedora enxuto (Server, spin, toolbox) — no Workstation passa despercebido porque já vêm
  instalados. Compare com o default antes de mexer nessa lista.
- **O .rpm não sai no Ubuntu 26.04**: o runner `ubuntu-latest` passou a ser 26.04, com rpm
  6.0.1, e o fpm 1.9.3 que o electron-builder usa gera um `.spec` que esse rpmbuild recusa
  (só "rpmbuild failed" no log). O job do .rpm no `release.yml` fica fixo em `ubuntu-24.04`
  (rpm 4.18.2). Não volte para o latest sem ver o .rpm sair lá.
- **Atalho em branco no Windows = `description` longa demais**: o NSIS do electron-builder
  grava o `description` do package.json no atalho do Menu Iniciar, e o campo do `.lnk` guarda
  até 260 caracteres (`MAX_PATH`). Com 412, o excedente invadiu os campos seguintes: a pasta
  de trabalho virou um trecho da frase e o `IconLocation` virou `"eriza respostas em
  Markdown…<E:\…"`, um arquivo que não existe — daí o ícone em branco. Medido lendo o `.lnk`
  em binário e renderizando o ícone pelo `SHGetFileInfo` antes e depois de reparar os campos.
  O `.ico` com todas as imagens em PNG NÃO era a causa (o mesmo `.exe` renderiza normalmente
  depois do reparo). `scripts/package-metadata.test.mjs` barra descrição com 260 ou mais.
  Atalho já instalado com o defeito: reinstalar, ou regravar Description/WorkingDirectory/
  IconLocation (`WScript.Shell`), e `ie4uinit.exe -show` para o shell redesenhar.
- **Ícone branco na barra depois de MOVER a pasta do app**: o atalho do Menu Iniciar tem um
  bloco Tracker, e o Windows segue o `.exe` movido e corrige sozinho o ALVO e a pasta de
  trabalho — mas não o `IconLocation`, que fica apontando para a pasta antiga. A janela
  continua certa (ícone embutido no `.exe`) e a barra/notificações, que resolvem pelo AUMID →
  atalho, ficam em branco. Reinstalar NÃO conserta: com `KeepShortcuts=true` no registro o
  instalador do electron-builder mantém o atalho como está. Visto numa instalação real (v1.5.1
  instalada em `E:\pofuserver-coder\…` e movida para `E:\Pofu Code Studio`; o registro
  continuou apontando a pasta antiga). Por isso o app, instalado e no Windows, roda
  `reparaIconeDoAtalho` (`src/atalho-windows.ts`) ao abrir: atalho cujo ALVO é o próprio
  `.exe` e cujo ícone não existe ganha `icon = process.execPath` via
  `shell.writeShortcutLink('update')`, que preserva o AUMID, e o `ie4uinit -show` redesenha.
  Atalho de outro executável não é tocado.
- **Ícone no Windows vem de dois lugares**: a JANELA lê o ícone embutido no `.exe` (o
  `build/icon.ico`, gravado pelo electron-builder), mas a BARRA DE TAREFAS e as
  NOTIFICAÇÕES resolvem pelo AUMID → atalho do Menu Iniciar. Por isso um ícone pode estar
  certo na janela e errado nos outros dois ao mesmo tempo — não é defeito do `.ico`. O
  `setAppUserModelId` usa um AUMID **diferente em dev**: o toast do Windows exige um
  atalho carregando o AUMID e, quando não existe, o Electron cria um apontando para o
  `electron.exe` do `node_modules`. Com o AUMID de produção, esse atalho de dev disputa a
  resolução com o do instalador e VENCE (é mais antigo), e aí o app instalado exibe o
  ícone do Electron. Se acontecer de novo: apague o `.lnk` órfão em
  `%APPDATA%\Microsoft\Windows\Start Menu\Programs\` e confira com `Get-StartApps`.
- **Espera de contexto frio**: a primeira requisição de um chat REABERTO reprocessa o
  histórico inteiro no servidor, sem cache — medido em 177s num chat de 123k tokens, com
  três pontinhos na tela o tempo todo. Por isso `showTyping` aceita o tamanho do prompt e
  troca o indicador por um aviso com cronômetro quando o chat ainda não foi "aquecido"
  (`chatsAquecidos`, que vive só na memória: reabrir o app zera o cache do servidor junto).
  A estimativa de tokens é grosseira de propósito — contar caracteres deu 99k onde o
  servidor cobrou 123k —, então ela aparece arredondada e com "≈". O `renderActiveChat` é
  `async` pelo mesmo motivo: a montagem trava o renderer por segundos numa conversa longa,
  e o aviso precisa ser pintado ANTES de ela começar.
- **Fila de mensagens** (`filaMensagens`/`drenaFila`): mensagem escrita durante a geração
  NÃO entra no histórico na hora — cairia no meio de um par `tool_call`/`tool` e o servidor
  recusaria o payload inteiro pelo `tool_call` órfão. Ela espera a virada de turno, no topo
  do `while` do `agentTurns`, único ponto em que toda chamada já tem a sua resposta. Entrega
  de mensagem zera `iterations`: a trava existe contra o agente em looping, não contra a
  conversa. Não converta isso em envio imediato.
  A mensagem entregue assim leva `duranteExecucao` e, só no payload, `NOTA_DURANTE_EXECUCAO`
  ("answer it first… then continue"). Sem ela, "oq vc ta fazendo?" chegou quatro vezes numa
  conversa real e o modelo nunca respondeu; no replay daquele trecho, 0/3 sem a nota e 9/12
  com ela, todas no idioma do usuário (uma variante que dizia "before any tool call" fez uma
  resposta sair em inglês). `tool_choice: "none"` NÃO serve para forçar: no pofuserver o
  modelo escreveu o `<tool_call>` como texto cru em 2 de 3.
- **Continuar de onde parou**: `chat.interrompido` é PESSIMISTA — vira `true` no começo do
  `agentTurns` e só a resposta final completa o desliga; erro, Parar, trava de iterações, corte
  e até o app fechado no meio deixam o botão no fim do chat, inclusive ao reabrir (a marca é
  persistida; `precisaContinuar` também aceita histórico que termina em `user`/`tool`, o caso
  dos chats antigos). Continuar com pedido ou resultado de ferramenta sem resposta só roda o
  agente; só quando o modelo parou num TEXTO entra a mensagem `CONTINUE_PROMPT` — em inglês,
  com `[System: …]` (formato do Hermes) e a ordem de manter o idioma do usuário, porque uma
  mensagem em inglês fazia o modelo trocar de idioma. Na tela ela vira o marcador
  `.continuacao-marcador`, sem `messageIndex`: não é bolha editável nem aparece como pedido do
  usuário no controle remoto.
- **Tela parada durante o tool call**: os argumentos da ferramenta não passam por
  `onContent`, então sem o `onToolCall` a UI fica congelada do fim do texto até o resultado
  — num `write_file` grande, dezenas de segundos que parecem travamento. O
  `criaCardFerramentaViva` desenha o progresso a partir do JSON **ainda incompleto**
  (`criaLeitorStringJson`, que guarda escape partido entre deltas). O trabalho roda uma vez
  por quadro e só sobre o pedaço novo, pelo mesmo motivo de custo O(n²) do
  `criaEscritorStream` — não passe a varrer o acumulado inteiro a cada delta.
- **Andamento da execução**: a linha `#atividade` fica FORA do `#chat-box` (o indicador de espera
  também), e quem muda de etapa chama `mostraAtividade`. Dentro do chat, cada etapa entrava e saía
  do fim da conversa e a tela pulava. A espera nasce com a classe `cedo` (oculta por 2 s) pelo mesmo
  motivo. O card recolhido esconde argumentos e resultado por CSS: `innerText` dele vem incompleto,
  por isso o `remoteChatMessages` usa `textContent` e abre os `.tool-grupo`.
- **Configurações no boot**: o `init` chama `applySettingsToForm()` ANTES do `fetchModels()`.
  O `fetchModels` lê o endpoint do campo `#api-url`, e esse campo nasce com o valor fixo do
  index.html; enquanto o formulário só era preenchido ao ABRIR as configurações, a consulta da
  abertura ia para `localhost:8080` em vez do endpoint salvo — de calado, quando havia algo
  respondendo lá. É essa ordem que faz `n_ctx`, visão e níveis de raciocínio chegarem certos já
  na primeira mensagem. O `migraSettings` também valida o que veio do disco (store é JSON
  editável): endpoint vazio, `thinkLevel` que não existe mais, número fora de faixa.
- **Detecção do raciocínio**: não existe campo padrão no `/v1/models` para isso — quem responde
  são as `capabilities` (Ollama anuncia `thinking`), o `chat_template` do `/props` do llama.cpp
  e o `/api/show` do Ollama. Três situações diferentes, e juntá-las estraga o menu: detectou
  algo → só o confirmado; leu o template e ele não fala de raciocínio → só *Padrão*; não leu
  nada → mostra tudo, porque silêncio não é prova de que não suporta. A sonda roda uma vez por
  par endpoint+modelo: o `refreshModelContext` é chamado a cada requisição.
- **Erro de ferramenta na tela é pt-BR, e o `hint` NUNCA aparece**: o `error`/`hint` que volta
  de uma tool call é escrito para o MODELO — o `hint` é a instrução do próximo passo ("call
  read_file and try again"). Despejar esse bloco no card enchia a conversa de alerta vermelho
  em inglês, muitas vezes por uma trava que o próprio agente resolve na chamada seguinte. O
  `erroParaTela` (tabela `ERROS_NA_TELA`) traduz em UMA linha; o resultado que vai ao modelo
  continua íntegro. Erro sem tradução cai no texto cru — esconder a falha seria pior. O
  prefixo escolhe o tom: `↷` é orientação (o agente se corrige sozinho) e só o `⚠` é pintado
  de vermelho pelo `fillToolResult`. Mensagem nova do main que o usuário possa ver pede uma
  linha nessa tabela.
- **Aviso de raciocínio só depois do erro REAL**: a tentação é avisar antes de enviar, olhando
  o que o `/models` deixou de anunciar — e foi o que se fez primeiro. Só que servidor que
  aceita o campo caladamente é comum, e o aviso passou a aparecer em toda conversa sem nada
  ter dado errado (medido no llama.cpp da porta 5001: nível *Alto* responde 200 e o aviso
  preventivo mentia). Agora quem decide é a resposta: `recusouRaciocinio` só aceita 4xx/5xx
  cujo corpo cite `reasoning_effort`/`enable_thinking`/`chat_template_kwargs` — com espaço ou
  hífen também, porque o llama.cpp devolve a exceção do Jinja ("Unexpected reasoning effort
  max"), sem o nome do campo da API. Aí o campo sai do payload (`thinkRecusado`), a MESMA
  mensagem é reenviada e o aviso cita a resposta do servidor, que costuma listar os valores
  aceitos. Não volte a avisar por suspeita, e não deixe o turno morrer por causa de uma opção
  do menu.
- **O formulário de configurações não é o disco**: nada ali é gravado antes do "Salvar e
  Fechar", mas o "Recarregar" da lista de modelos usa o que está DIGITADO — digitar a API Key
  e recarregar é o fluxo natural de quem acabou de configurar, e ler a chave salva devolvia
  401 justamente no servidor que a chave nova abre. Como isso cria um estado "funciona aqui,
  mas não está salvo", o `atualizaEstadoSalvamento` realça o campo alterado e conta as
  pendências no rodapé. A comparação é contra `settingsSalvas` (retrato do disco, atualizado
  no `persist`), e não contra `state.settings`: trocar o modelo no `<select>` já mexe em
  `state.settings` na hora, e a troca por gravar apareceria como salva.
- **Pasta livre do agente** (`settings.freeDir`/`freeDirEnabled`, IPC `free-dir`): uma segunda
  raiz permitida às ferramentas de arquivo, para o descartável não ir ao projeto. Só vale com
  caminho ABSOLUTO (`caminhoPermitido`, `src/workspace-path.ts`): relativo continua sendo do
  projeto, senão "notas.md" poderia cair em qualquer das duas. Fica no `userData`, não no
  `%TEMP%`, que a limpeza automática do Windows esvazia no meio de uma tarefa. O caminho entra
  no `system_prompt`: mudá-lo nos Ajustes quebra o cache de prefixo uma vez.
- **Ordem dos chats é a ordem das chaves de `state.chats`**: é assim que o store guarda, então
  mover (`moveChat`) remonta o objeto. Os ids são `chat_…`, nunca numéricos — chave numérica
  seria reordenada pelo próprio JavaScript.
- **`ask_user` não passa pelo main**: a pergunta é UI pura, então ela quebra o fluxo de
  quatro passos da tabela acima — não tem `ipcMain.handle` nem entrada no preload, só o
  schema, o `case` no `runTool` e o modal. O turno do agente fica PARADO na promessa até
  o clique, igual ao modal de confirmação; por isso `stopAgent` precisa resolver
  `pendingQuestion` além do `pendingConfirm`, senão o botão Parar deixa o card aberto com
  o turno congelado atrás dele. Resposta vazia (nada marcado, nada escrito) vira "pulou":
  devolver `answered: true` sem conteúdo faria o agente seguir achando que foi respondido.
- **Opção de pergunta em dois formatos**: o schema do `ask_user` declara `options` como
  array de STRING porque é o que um modelo pequeno sob gramática consegue emitir, mas os
  modelos grandes mandam `{label, description}`. O `normalizaOpcoes` aceita os dois — o
  schema não é contrato, é sugestão, e recusar um dos formatos jogaria a chamada fora.
- **Skills entram INTEIRAS no prompt, a cada requisição**: não são anexo que se lê uma
  vez. Daí o `SKILL_MAX_CHARS` e o custo em tokens mostrado em cada linha da lista — sem
  isso, dois arquivos grandes comem o contexto antes da primeira mensagem e a sessão morre
  sem explicação na tela. Skill desligada não é enviada.
- **`promptMode: 'replace'` só vale com texto**: substituir o prompt de fábrica por vazio
  deixaria o modelo sem instrução nenhuma e ele para de chamar ferramenta — por isso o
  `buildSystem` só troca quando o campo tem conteúdo.
- **Atualização sem `electron-updater`**: o updater do electron-builder lê o `latest.yml`/
  `latest-linux.yml` do release, e o workflow monta o `.deb` e o `.rpm` em jobs SEPARADOS —
  cada um geraria o próprio `latest-linux.yml` e o segundo sobrescreveria o primeiro. Por isso
  o `src/updater.ts` usa o que o GitHub já publica: o asset do formato instalado e o `digest`
  (`sha256:…`) de cada arquivo. Sem `digest` a instalação automática é RECUSADA — instalar às
  cegas com `pkexec` não é aceitável. O formato vem de perguntar ao `dpkg -S`/`rpm -qf` quem é
  dono do executável: o Ubuntu pode ter o comando `rpm` instalado (o próprio CI instala). No
  Windows, `--updated /S --force-run` é a mesma linha do electron-updater: o instalador
  reaproveita pasta e modo da instalação atual e reabre o app.
- **Servidor local**: a porta e o modelo do llama.cpp variam — confirme com o usuário antes de
  assumir `http://localhost:8080/v1`.

## Git

Branch principal: `main`. O usuário costuma pedir "commit" significando commit + push na `main`.
Mensagens em português, com prefixo (`feat:`, `fix:`, `docs:`, `update:`).

## Validação automatizada

`npm test` cobre cursores, JSON, Unicode e limites do cache. `npm run test:integration`
abre o Electron com perfil e workspace temporários, exercitando o preload e os IPCs reais.
`npm run test:api` é opcional e faz chamadas reais: requer `POFU_TEST_API_URL` e
`POFU_TEST_API_KEY` no ambiente; nunca grave credenciais no repositório. `npm run test:agent`
usa as mesmas variáveis e roda cenários reais DENTRO do app (loop, poda, trava, MCP), com
perfil e workspace temporários. Mudou prompt, descrição de ferramenta ou o loop do agente?
Rode os dois antes e depois — o teste com servidor falso não mede escolha de ferramenta.
`test:agent:long` (maratona no mesmo chat), `test:agent:quality` (bugs, testes e revisão com nota
de testes ocultos e mutantes; `POFU_TEST_NIVEL=dificil`) e `test:computer:real` (mouse e teclado
de verdade) usam as mesmas variáveis. O de computador grava a chave num perfil temporário — o
main só libera o controle lendo o arquivo — e o apaga no fim.
