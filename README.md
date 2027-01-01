<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright 2026-present the Pofu Code Studio authors. All rights reserved. -->

# Pofu Code Studio

Um agente de código no desktop, com a identidade Pofu e o modelo que você escolher. Converse sobre o projeto, peça alterações e acompanhe a leitura dos arquivos, a execução dos comandos e os diffs no mesmo lugar.

O Studio conecta-se a **APIs compatíveis com OpenAI**, incluindo servidores locais como llama.cpp, Ollama e vLLM. O modelo precisa oferecer chamadas de ferramenta (*function calling*); recursos visuais também exigem um modelo multimodal.

[Baixar instaladores](https://github.com/Dspofu/Pofu-Code-Studio/releases/latest) · [Guias](docs/README.md) · [Comandos](docs/comandos.md) · [Consumo e controle remoto](docs/consumo-remoto.md)

![Tela atual do Pofu Code Studio, com projeto e modelo de demonstração](docs/img/studio-desktop.png)

## O que você pode fazer

| Recurso | No seu trabalho |
|---|---|
| Conversas por projeto | Novo chat mantém o projeto. Ao trocar de conversa, o rascunho e os anexos ficam na origem. |
| Subagentes | Divida investigações e revisões em até três análises simultâneas, com progresso e resultados por tarefa. |
| Edição de código | Leia e pesquise arquivos, consulte funções e classes, aplique alterações e revise o diff com opção de desfazer. |
| Terminal e processos | Execute testes, acompanhe servidores e watchers e consulte a saída de tarefas demoradas. |
| Pesquisa e páginas web | Busque informações, leia páginas e capture a interface para conferir o resultado. |
| Imagens e arquivos | Cole ou arraste anexos; use `@` para mencionar arquivos do projeto. Clique na miniatura de uma imagem anexada para abri-la em tela cheia. |
| Provedores e raciocínio | Salve conexões independentes e ajuste o modelo e o raciocínio pelo compositor. |
| Consumo | Veja tokens e, quando a API informa, cota ou saldo ao lado do uso de contexto. |
| Controle remoto | Continue a conversa e controle tarefas pela área Code do site, com as ferramentas executando no computador. |
| MCP e skills | Acrescente ferramentas de servidores MCP e instruções próprias para o agente. |

## Instalação

### Usar um instalador

Abra a página de [releases](https://github.com/Dspofu/Pofu-Code-Studio/releases/latest) e escolha o arquivo do seu sistema. Os instaladores incluem o runtime do aplicativo; não é necessário instalar Node.js separadamente.

| Sistema | Arquivo | Instalação |
|---|---|---|
| Windows | `.exe` | Execute o instalador e escolha a pasta de destino. |
| Ubuntu / Debian | `.deb` | `sudo apt install ./NOME_DO_ARQUIVO.deb` |
| Fedora | `.rpm` | `sudo dnf install ./NOME_DO_ARQUIVO.rpm` |

Nos comandos Linux, substitua `NOME_DO_ARQUIVO` pelo nome do pacote baixado. O pipeline publica esses três formatos; não há instalador macOS nesse fluxo.

### Atualizar pelo app

O Studio consulta o último release do GitHub ao abrir e a cada seis horas. Quando há versão nova, aparece **Atualização disponível** na lateral, uma notificação do sistema e o botão **Atualizar** em **Configurações → Visão geral**. Clique para ver as novidades e escolha **Atualizar agora**:

- **Windows:** o Studio baixa o instalador, fecha, instala na mesma pasta e abre de novo.
- **Ubuntu / Debian e Fedora:** o Studio baixa o `.deb` ou `.rpm` correspondente à instalação e o sistema pede a senha de administrador para instalar. Depois o app reabre.

O download mostra o progresso e pode ser cancelado. O instalador só é usado se o sha256 conferir com o publicado no release. As conversas são salvas antes de o app fechar. Execução a partir do código e formatos sem suporte mostram o link do release.

![Atualização disponível, com novidades e instalação pelo app](docs/img/studio-atualizacao.png)

### Executar a partir do código

Use Node.js 22 ou superior e npm. O CI usa Node.js 22; a versão 1.7.0 também foi validada localmente com Node.js 24.

```bash
git clone https://github.com/Dspofu/Pofu-Code-Studio.git
cd Pofu-Code-Studio
npm ci
```

No Linux:

```bash
npm start
```

No Windows:

```bash
npm run build
npx electron .
```

Execute os comandos dentro da pasta `Pofu-Code-Studio`, onde está o `package.json`. O script `npm start` compila antes de abrir o aplicativo e inclui opções específicas do Linux.

## Começar a usar

1. Abra **Configurações → Ajustes → Meus provedores** e informe o endereço da sua API, a chave se necessária e o modelo.
2. Clique em **Recarregar** para consultar os modelos. Se a API não oferecer essa listagem, use **ID manual**.
3. Clique em **Salvar e Fechar**. Cada perfil mantém sua conexão e seu modelo; o seletor abaixo do compositor alterna entre eles.
4. Clique em **Abrir projeto** e escolha a pasta em que o agente vai trabalhar.
5. Envie um pedido, por exemplo: “Revise esta API, corrija o erro de autenticação e execute os testes relevantes”.

O endereço é o endpoint compatível com OpenAI, geralmente terminado em `/v1`. Use o endereço e a porta do seu servidor. **Recarregar** já testa os valores digitados, mas as alterações só são gravadas em **Salvar e Fechar**.

<details>
<summary>Ver as configurações de provedor</summary>

![Configurações atuais com um segundo provedor de teste e alterações ainda não salvas](docs/img/studio-providers.png)

</details>

### Subagentes

Peça, por exemplo: “Use dois subagentes: um revisa a autenticação e outro procura problemas nos testes”. O modelo pode chamar `delegate_tasks` para criar até três análises em paralelo no mesmo projeto e provedor. Cada análise tem seu próprio contexto, consulta arquivos e, quando habilitada, pesquisa na web. O card mostra o andamento e permite abrir cada resultado.

O agente principal recebe os resultados e aplica as alterações. Os subagentes são de leitura: não executam comandos, não editam arquivos e não controlam o computador. **Parar** interrompe todas as análises. O consumo soma as requisições de todos os agentes; o indicador de contexto continua mostrando a conversa principal. Cada análise tem limite de 20 etapas; ao chegar nele, ela ainda entrega um relatório do que encontrou. Servidores locais com poucos slots podem processar as requisições em sequência.

### Durante a conversa

- Acima do compositor, uma linha mostra o que o agente está fazendo agora (“Editando parser.py”, “Rodando npm test”, “Pensando”), há quanto tempo trabalha e quantos tokens já gerou. Ela continua à vista quando você rola a conversa. Ao terminar, o chat registra a duração, as ações e os arquivos alterados.
- Se a resposta demorar mais de dois segundos, a linha abre os detalhes da espera. Quando a API fornece progresso, veja percentual, tokens e cache reais. Sem esse sinal, o app mostra que o estado não foi informado. Dez segundos sem atualização geram um aviso.
- Cada ferramenta ocupa uma linha, com o resumo do resultado embaixo; comando que falha mostra o código e a última linha da saída. Clique para abrir os argumentos, a saída completa ou o diff. No diff, **Desfazer** reverte a alteração no arquivo.
- Leituras, buscas e listagens seguidas ficam juntas (“Leu 4 arquivos, fez 2 buscas”), e o raciocínio encolhe para “Pensou por 5 s” quando termina. Os dois abrem com um clique.
- Digite enquanto o agente trabalha: a mensagem entra na fila e é entregue na próxima etapa, após a ferramenta em execução terminar.
- **Parar** continua acessível quando você escreve outro pedido, sem apagar o rascunho, e libera o turno na hora mesmo com uma ferramenta que não responde. O painel de processos permite acompanhar ou encerrar tarefas em segundo plano.
- Se a tarefa parar antes do fim — erro, **Parar**, resposta cortada pelo limite de tokens ou pela conexão —, o fim do chat mostra **Continuar de onde parou**. O agente retoma do ponto em que estava, sem você precisar escrever “continue”, e o botão continua lá ao reabrir o app.
- Use **Últimas mensagens** para voltar ao fim depois de rolar para cima. As quebras de linha aparecem durante a geração.
- Numa resposta longa, o pedido que a originou fica fixo no topo do chat quando sai da tela; clique nele para voltar até a mensagem.
- Digite `@` para mencionar um arquivo. Caminhos com espaços usam aspas. O clipe, arrastar e colar adicionam anexos. A miniatura de uma imagem, no compositor ou na mensagem enviada, abre a imagem em tela cheia com clique ou Enter, ampliada até ocupar a tela (no máximo 4x); clique ou Esc fecham.
- Com muitas conversas, digite no campo **Filtrar conversas**, logo abaixo de **Novo chat**. O filtro procura no nome e ignora acentos e maiúsculas. **Esc** limpa o campo.
- Passe o mouse sobre uma conversa para ver o lápis (renomear), a lixeira e o **⋯**. O **⋯**, ou o clique direito na conversa, abre um menu com **Renomear**, **Mover para cima**, **Mover para baixo** e **Apagar**. Apagar pede confirmação, porque não dá para desfazer.
- Para mudar a ordem das conversas, use o menu **⋯**, **Alt+↑/↓** com a conversa em foco, ou arraste. A ordem fica salva.
- Ajuste **Auto/Manual** e **Raciocínio** junto ao compositor. A troca de provedor fica bloqueada durante a geração.

Durante a geração, a troca de chat e projeto fica bloqueada. Ao terminar ou parar, a navegação volta a funcionar. Rascunhos, anexos e mensagens ainda na fila ficam separados por conversa enquanto o app está aberto. Sem modelo configurado, o envio mantém o pedido no compositor.

**Novo chat**, `/novo` e o comando remoto abrem uma conversa no mesmo projeto, com campo vazio e contexto zerado. As leituras da conversa anterior não autorizam sobrescrever arquivos na nova conversa. Se a conversa atual ainda está vazia (sem mensagens e sem rascunho), ela mesma é o chat novo: cliques seguidos não enchem a lista de conversas vazias.

O botão ao lado do nome do app (ou **Ctrl+B**) oculta a barra lateral para dar mais espaço ao chat; o botão no topo, ou o mesmo atalho, a traz de volta. A escolha fica guardada. No rodapé da barra lateral ficam a versão instalada e os atalhos para o tema, o repositório no GitHub e as configurações (**Ctrl+,**).

Avisos que não fazem parte da conversa — configurações salvas, pasta escolhida, conexão de servidores MCP — aparecem como notificação no canto da tela e somem sozinhos. No chat ficam só os eventos da tarefa, como geração interrompida, resposta cortada ou ação rejeitada.

![Execução de demonstração: edições e comando em uma linha cada, com a linha de atividade acima do compositor](docs/img/studio-andamento.png)

![Fila e rascunho de demonstração, com Parar acessível sem apagar o texto](docs/img/studio-draft-stop.png)

![Resposta de demonstração cortada pela conexão, com o botão Continuar de onde parou](docs/img/studio-continuar.png)

Nos modais de configurações e processos, **Esc** fecha e devolve o foco. **Tab** percorre os controles do modal. Fechar configurações com alterações pendentes mostra uma notificação de que elas não foram salvas.

A consulta do modelo tem prazo de cinco segundos. Sem metadados, o agente usa uma estimativa de contexto. **Parar** também cancela essa consulta.

![Progresso confirmado pela API, com percentual, tokens e cache de demonstração](docs/img/studio-conversation-wait.png)

O nível de raciocínio usa as capacidades anunciadas pelo servidor. Quando elas não estão disponíveis, o menu oferece os níveis para você escolher; se a API recusar um ajuste, o Studio tenta uma alternativa indicada pelo erro ou reenvia sem esse ajuste.

### Tema claro e escuro

O Studio abre no tema escuro. O ícone de sol/lua no rodapé da barra lateral alterna entre claro e escuro. Em **Configurações → Ajustes → Aparência**, escolha **Escuro**, **Claro** ou **Sistema**, que acompanha o claro/escuro do sistema operacional. A troca vale na hora, sem **Salvar e Fechar**, e continua ao reabrir o app. Os blocos de código, diffs e cartões de ferramenta mudam junto com o tema.

## Consumo ao lado do contexto

Contexto e cota aparecem como anéis discretos abaixo da caixa de mensagem, ao lado do modelo, com percentual e valores; clique na cota para ver o consumo. Sem relatório da API, a cota aparece como não informada.

Clique na **cota ao lado do modelo** ou digite `/consumo`, `/usage` ou `/cost`. O resumo segue o provedor ativo, sem exigir outro endereço de API ou uma aba de consumo nas configurações.

![Resumo atual de consumo, com saldo e tokens sintéticos de demonstração](docs/img/consumo-desktop.png)

O Studio identifica relatórios compatíveis pelo endpoint. A integração inclui Pofu Server, OpenRouter, DeepSeek, OpenAI, Anthropic e APIs próprias com o contrato `ai-usage/v1`. Cada provedor informa dados diferentes: saldo, limite da chave, ciclo ou custos. Relatórios de organização de OpenAI e Anthropic exigem credenciais administrativas específicas.

Quando não há relatório remoto acessível, fica disponível o **registro local** das chamadas do agente que retornam `usage`. Ele separa perfil, endpoint e chave; não inclui chamadas de outros aplicativos nem equivale à fatura inteira. Valores indisponíveis não são apresentados como saldo ou custo confirmado.

[Veja os relatórios, as credenciais aceitas e os limites de cada integração](docs/consumo-remoto.md).

![Medidores e conexão remota ativa no desktop, com dados de teste](docs/img/studio-conexao.png)

Falhas passageiras — erro interno do servidor, conexão que caiu, túnel que fechou o stream — são repetidas sozinhas, até seis tentativas, com espera crescente (2, 4, 8, 15 e 30 segundos) ou o tempo que o servidor pedir (`Retry-After`). O cartão mostra a contagem regressiva, **Tentar agora** e **Cancelar tentativa**, e a contagem recomeça a cada etapa do agente. Queda de conexão só é repetida quando o servidor já respondeu nesta sessão; porta errada falha na hora, com o diagnóstico. O mesmo erro interno (500) três vezes seguidas encerra antes, e requisição recusada (4xx) não é repetida; servidor ainda carregando o modelo (503) é esperado até o fim da escala. Uma chamada de ferramenta cortada pela conexão é pedida de novo em vez de executada pela metade. Resposta vazia do modelo (só raciocínio, sem texto nem ferramenta) é repetida sozinha, com contagem própria. Com llama.cpp, a espera mostra o progresso da leitura do prompt (“Lendo o prompt · X de Y tokens”); se o servidor ficar 3 minutos sem enviar nada, o Studio tenta mais uma vez e avisa que ele parou de responder, em vez de esperar indefinidamente. Erros mostram orientação e detalhes técnicos recolhidos. Pedidos enviados no encerramento do turno, como “continue”, seguem pela fila automaticamente.

## Controle remoto pelo site

Continue a conversa pela área **Code** do site, inclusive no celular. O Studio permanece aberto no computador, onde o projeto e as ferramentas continuam executando.

1. No site, entre na sua conta e abra **Code → Conectar computador**. O código aparece automaticamente.
2. Na lateral do desktop, clique em **Controle remoto → Ligar** e informe a origem HTTPS do site e o código.
3. Conecte e mantenha o Studio aberto. O código é de uso único e vence em cinco minutos.

A lateral tem um único botão **Ligar/Desligar**, com ponto verde e “Conectado” quando a ponte está ativa. Sem pareamento, Ligar abre a configuração. Em falha, mostra o tempo até reconectar. Cota e contexto seguem o visual da página Code, com anéis discretos e percentuais.

**O pareamento conecta uma instalação do Studio à sua conta, não uma API.** Um computador pode ter vários perfis de provedor e usar a mesma conexão remota. Outro computador precisa de seu próprio pareamento.

![Área Code com o layout atual, conversa e computador sintéticos de teste](docs/img/code-remoto.png)

Pelo site você pode conversar, enviar mensagens à fila, interromper a geração, responder perguntas, aprovar ou recusar ferramentas e consultar consumo. Com o agente parado, pode gerenciar chats e trocar projeto conhecido, provedor, raciocínio e modo de execução.

Chaves das APIs não são enviadas ao site. A credencial de pareamento é protegida pelo cofre do sistema. **Desligar** no desktop pausa a ponte; **Desconectar** no site revoga a conexão.

Na área Code, o site também edita/apaga/regenera mensagens, duplica/limpa conversas, recebe imagens e mostra diferenças/desfaz alterações por snapshots. O menu `/` inclui processos e compactação. Até três PNG/JPEG/WebP chegam ao modelo com visão e permanecem anexadas no desktop. Clicar na miniatura de uma imagem enviada abre a imagem em tamanho real, pedida ao Studio na hora. Ações respeitam execução, histórico atual e permissões do plano; editar/regenerar não desfaz ferramentas anteriores.

O espelho inclui os últimos 80 blocos/60 mil caracteres, nomes e miniaturas; o histórico completo permanece no desktop. Exportação baixa somente esse trecho. Arquivos gerais e abertura de pastas novas continuam no PC. API, site e desktop precisam oferecer recursos compatíveis.

## Comandos com `/`

Digite `/` no início da mensagem ou clique no botão `/` do compositor. Use ↑/↓ para escolher, **Enter** para executar, **Tab** para completar e **Esc** para fechar. **Shift+Enter** insere uma nova linha.

| Comando | Ação |
|---|---|
| `/ajuda` | Mostra os comandos disponíveis. |
| `/novo` | Cria uma conversa no mesmo projeto. |
| `/projeto` | Abre a seleção de pastas e projetos recentes. |
| `/config` / `/modelo` | Abre configurações ou seleção de modelo. |
| `/consumo` / `/usage` / `/cost` | Consulta o consumo do provedor ativo. |
| `/compactar` | Libera contexto sem apagar o histórico. |
| `/processos` / `/parar` | Acompanha processos ou interrompe a geração. |
| `/planejar`, `/revisar`, `/testar`, `/explicar` | Prepara um pedido no campo, para revisar antes de enviar. |

Exemplo: `/revisar src/main.ts` prepara uma revisão desse arquivo. Comandos locais não geram uma chamada ao modelo; pedidos preparados só são enviados quando você confirma a mensagem. Aliases em inglês, como `/help`, `/new` e `/review`, também funcionam.

## Ferramentas do agente

| Ferramenta | Função |
|---|---|
| `list_files` | Lista arquivos e pastas, com filtro glob e opção recursiva. |
| `read_file` | Lê o arquivo ou um trecho; aceita consulta direta e cursor de continuação. |
| `delegate_tasks` | Delega até três investigações simultâneas, com contextos isolados e resultados para o principal. |
| `read_tool_result` | Recupera saídas grandes por cursor ou termo, sem repetir a operação. |
| `search_files` | Busca texto ou regex com paginação, filtros e linhas de contexto. |
| `list_definitions` | Mostra funções, classes, métodos e tipos com suas linhas. |
| `write_file` / `edit_file` | Cria arquivos ou aplica alterações; edições em lote são atômicas. |
| `create_directory` / `delete_file` | Cria pastas ou remove arquivos. |
| `execute_command` | Executa comandos no projeto e acompanha o início de processos. |
| `wait_for_process` / `read_process_output` | Aguarda tarefas demoradas e consulta sua saída. |
| `list_processes` / `stop_process` | Lista ou encerra processos acompanhados pelo Studio. |
| `http_request` | Consulta APIs com status, cabeçalhos e corpo separados. |
| `capture_page` | Renderiza uma página (URL ou arquivo HTML do projeto) numa janela oculta, espera ela terminar de carregar (requisições, "Loading...", animações; até 8 s), captura a imagem e informa erros de console/rede. A página inteira inclui painéis com rolagem interna e barras laterais fixas sem esticar seções de `100vh`, e cada captura começa sem cache. O recorte por seletor mostra o elemento inteiro mesmo quando ele é maior que a área de rolagem em que está, e a captura da primeira dobra avisa quanto da página ficou de fora. Cada etapa tem prazo: página travada, script que nunca termina ou `alert()` não prendem o agente. Com `steps`, o agente usa a página ao longo do tempo com teclado e mouse de verdade (segura teclas, clica, digita, lê valores da página) e recebe vários quadros numa grade numerada: é assim que ele testa jogos e controles. Jogo ou animação contínua não fazem o print esperar à toa. |
| `view_image` | Abre imagens do projeto e envia os pixels ao modelo com visão. Quando o pedido parte de uma imagem e o agente trabalha num programa externo por MCP (Blender, por exemplo), o render aberto vai ao lado da referência. |
| `view_attachment` | Lista as imagens anexadas na conversa e reabre uma delas para o modelo com visão. Só as imagens recentes vão a cada requisição; com ela o agente volta a olhar um anexo antigo sem pedir que você reenvie. |
| `capture_screen` | Captura um monitor real, ou só a janela de um programa (pelo título ou pelo PID), e informa as dimensões para interação. A janela sai nos pixels reais, sem redução nem faixas pretas nas bordas. A janela de um programa aberto pelo agente pode rodar fora da tela, sem cobrir o seu trabalho. |
| `computer_action` | Usa mouse e teclado no Windows e devolve uma nova captura após a ação. |
| `web_search` / `fetch_url` | Pesquisa na web, lê as páginas encontradas e extrai o conteúdo. |
| `ask_user` | Pede uma escolha ou esclarecimento e aguarda sua resposta. |
| `mcp__servidor__ferramenta` | Executa ferramentas dos servidores MCP configurados. Imagens devolvidas por elas aparecem no card e chegam ao modelo com visão. |
| `load_mcp_tools` | Carrega, pelo nome ou por palavra-chave, as ferramentas de um servidor MCP grande que ficam fora de cada mensagem até o agente precisar delas. |

### Imagens e controle do computador

O envio de imagens reconhece tanto `capabilities` quanto as modalidades de entrada anunciadas pelo endpoint, incluindo `architecture.input_modalities` do llama.cpp. Quando o endpoint não diz nada sobre as entradas do modelo, o Studio testa uma vez com uma imagem minúscula (uma requisição de 1 token) e guarda o resultado para aquele endpoint e modelo. `view_image` abre imagens dentro do projeto e guarda uma cópia da versão observada; os pixels seguem pelo mesmo fluxo dos anexos e prints de páginas. O mesmo vale para a imagem que uma ferramenta MCP devolve (o print da janela de um servidor do Blender, por exemplo): ela aparece no card da ferramenta e, com um modelo de visão, vai ao agente como pixels.

Para interagir com programas do PC, ative **Configurações → Ajustes → Ferramentas → Controle do computador**, com **Enviar prints para o modelo** ligado e um modelo que anuncie visão. A opção começa desligada. `capture_screen` informa os monitores e um `screenshot_id`; o agente usa as coordenadas da imagem para clicar, mover o ponteiro, rolar, digitar texto Unicode ou acionar atalhos. Mouse e teclado estão implementados para **Windows**; a captura depende das permissões de tela do sistema.

Para testar um programa de desktop que ele mesmo criou, o agente captura **só a janela dele**, mesmo atrás de outras janelas, em vez do monitor inteiro. No Windows, com `offscreen`, a janela vai para fora da área visível: o programa continua rodando e sendo capturado, mas não aparece na sua tela. Só a janela de um programa que o agente abriu com `execute_command` pode sair da tela. Lá fora ela não recebe cliques, então o agente a traz de volta antes de interagir. Uma janela minimizada é restaurada antes da captura, porque o Windows não a desenha.

Cada captura autoriza uma ação durante dois minutos. Depois, a ferramenta devolve outra imagem para conferir o resultado. No modo **Manual**, ações de mouse e teclado pedem aprovação; no **Auto**, executam diretamente. Use **Parar** ou **Ctrl+Alt+Esc** para interromper uma ação pendente. O controle do computador alcança programas fora da pasta do projeto.

![Configuração do controle do computador](docs/img/studio-computer-tools.png)

### MCP, instruções e skills

Em **Configurações → Servidores MCP**, clique em **Adicionar servidor** e escolha o tipo:

![Aba Servidores MCP com um servidor conectado e outro desligado](docs/img/studio-mcp.png)

- **Local**: um nome e o comando inteiro, como no terminal (`npx -y @modelcontextprotocol/server-filesystem C:/projetos`). Variáveis de ambiente, opcionais, vão uma por linha (`NOME=valor`).
- **Remoto**: um nome e a URL do servidor (Streamable HTTP). Cabeçalhos, opcionais, vão um por linha (`Nome: valor`).
- **Colar JSON**: o trecho que o README do servidor manda colar no Claude Desktop, Cursor ou Cline. Pode trazer vários servidores de uma vez.

Cada servidor aparece na lista com o estado da conexão, o custo por mensagem e um interruptor para ligar e desligar sem apagar. **Editar** reabre o formulário; **Remover** tira da lista. Nada vale antes de **Salvar e Fechar**: fechar sem salvar desfaz. Quem prefere o JSON completo abre **Editar como JSON**, no fim da aba, no mesmo formato:

```json
{
  "mcpServers": {
    "arquivos": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/projetos"]
    },
    "remoto": { "url": "https://exemplo.com/mcp" }
  }
}
```

O interruptor grava `"disabled": true`, que desliga um servidor sem removê-lo; processos locais precisam ter seu comando disponível no sistema. Todos os servidores ficam dentro de um único `"mcpServers"`: com a chave repetida, a configuração é recusada, porque só a última valeria. Servidores remotos que exigem login (como o `https://mcp.higgsfield.ai/mcp`) aparecem como **precisa entrar**: o botão **Entrar** abre o navegador para você autorizar, e o Studio guarda o acesso cifrado e o renova sozinho. **Sair** apaga o login guardado. O navegador só abre quando você clica, nunca na partida. Um `"Authorization"` escrito em `"headers"` tem prioridade sobre o login. Servidor com poucas ferramentas manda as definições em cada mensagem. O de muitas (o Higgsfield tem 184, mais de 100 mil tokens) é **carregado sob demanda**: cada mensagem leva só a lista de nomes, e o agente carrega com `load_mcp_tools` as que vai usar. Elas ficam disponíveis pelo resto do chat. `"defer": false` na configuração do servidor manda tudo sempre, e `"defer": true` adia mesmo um servidor pequeno. Para limitar de vez o que o agente pode usar, preencha **Só estas ferramentas** no formulário (ou `"tools": ["models_explore", "generate_3d", "job_status"]` no JSON). A lista mostra "6 de 184 ferramentas", o custo por mensagem, se o servidor é carregado sob demanda e aponta nomes da lista que o servidor não tem. As ferramentas MCP rodam no servidor que as oferece: com um servidor remoto, só a decisão do agente é local.

Em **Instruções do agente**, acrescente regras próprias ao prompt ou importe arquivos de skills. Skills ativas são enviadas em cada requisição, com o custo estimado mostrado na lista. Substituir o prompt padrão também substitui as orientações de fábrica.

## Contexto, execução e dados

Arquivos e resultados grandes usam leitura por trecho e referências recuperáveis. A compactação encurta resultados antigos e o código de chamadas antigas **no envio ao modelo**, preservando o histórico local. **Teto de histórico por requisição** permite limitar o contexto reenviado em APIs pagas. Um teto menor que o necessário pode provocar releituras.

O agente consulta a estrutura de arquivos de código grandes antes de ler tudo, evita releituras sem mudanças e interrompe chamadas repetidas com o mesmo resultado. Busca, listagem e saída de terminal usam formatos compactos. As medições dependem do projeto, do modelo e do servidor: em uma sessão documentada, o teto de 64 mil tokens reduziu o uso de prompt em 19%; isso não é uma previsão de economia para qualquer tarefa.

No modo **Manual**, comandos, exclusões, ações no computador, requisições HTTP com alteração e ferramentas MCP que não declaram somente leitura pedem aprovação. Ferramentas de arquivo verificam os caminhos do projeto, e sobrescrever um arquivo exige leitura prévia sem mudança posterior no disco. Terminal e servidores MCP executam com as permissões do sistema; a pasta do projeto não é um sandbox para esses processos.

A **pasta livre do agente** (Ajustes, ligada por padrão) é uma pasta fora do projeto onde o agente pode criar à vontade o que é descartável, como scripts de teste, experimentos e downloads, sem sujar o projeto. As ferramentas de arquivo aceitam caminhos absolutos dentro dela além do projeto. Vazio usa `area-livre/` no diretório de dados; **Escolher…** troca a pasta e **Abrir** mostra o conteúdo.

Histórico e configurações ficam em `app-store.json`, no diretório de dados do Electron. Consumo local fica em `consumo.json`; prints e pontos de restauração ficam em `screenshots/` e `instantaneos/`. Bibliotecas da interface são incluídas em `vendor/`, sem depender de CDN; chamadas à IA e serviços externos dependem da conexão configurada.

## Desenvolvimento

O aplicativo usa Electron, TypeScript e DOM direto. A fonte vive em `src/`; o build gera `out/`, que não é versionado. `index.html` e `assets/studio.css` compõem a interface. O mapa detalhado está em [AGENTS.md](AGENTS.md) e as convenções em [CLAUDE.md](CLAUDE.md).

| Comando | Finalidade |
|---|---|
| `npm run build` | Compila e copia o módulo de pesquisa para `out/`. |
| `npm run typecheck` | Verifica os tipos sem emitir arquivos. |
| `npm test` | Executa os testes de unidade, incluindo consumo, controle remoto, isolamento de subagentes e a escala de novas tentativas. |
| `npm run test:subagents` | Testa requisições concorrentes, isolamento de leituras/histórico, Parar, fila e restauração dos cards no Electron. |
| `npm run test:subagents:real` | Pede ao modelo real duas revisões de arquivos em um projeto temporário e confere os resultados, sem inputs nativos. |
| `npm run test:integration` | Exercita preload, ferramentas e interface no Electron com perfil isolado, incluindo páginas que travavam a captura e o Parar com uma ferramenta pendurada. |
| `npm run test:agent:long` | Conversa longa com o modelo real: muitas chamadas, processos em segundo plano e saídas grandes; registra respostas vazias, streams sem fim e respostas que não aparecem na tela. `POFU_TEST_VOLTAS` repete a sequência no mesmo chat. |
| `npm run test:agent:quality` | Mede com o modelo real se o agente acha a causa de bugs, corrige sem mexer em teste, escreve testes que pegam mutantes e revisa sem alterar; a nota vem de testes ocultos. `POFU_TEST_NIVEL=dificil` usa o conjunto difícil. |
| `npm run test:computer:real` | Modelo real e mouse/teclado nativos (Windows): clicar, digitar, marcar, rolar, abrir um editor de teste e salvar notas com acentos, emoji e atalhos. Confere a janela e o arquivo salvo. Não use o PC durante o teste. |
| `npm run test:update` | Abre o app com um release simulado: aviso na lateral, notificação, novidades, progresso, cancelamento e erro da instalação. |
| `npm run test:reconnect` | Verifica a escala de espera, Tentar agora, cancelamento, queda de conexão, resposta e chamada de ferramenta cortadas, o botão Continuar de onde parou, medidores, status remoto e “continue” durante o salvamento. |
| `npm run test:conversation` | Verifica consulta inicial com prazo, preparação, espera pelo primeiro token, avisos e cancelamento. |
| `npm run test:ux` | Verifica rascunhos, anexos, fila, navegação, Parar, contexto, teclado e rolagem no Electron. |
| `npm run test:consumption` | Testa o painel e os IPCs de consumo com dados sintéticos. |
| `npm run test:startup` | Verifica os avisos de atualização em diferentes cenários. |
| `npm run dist:win` | Gera o instalador Windows. |
| `npm run dist:linux` | Gera o pacote Ubuntu/Debian. |
| `npm run dist:fedora` | Gera o pacote Fedora; exige `rpmbuild`. |

`npm run test:api`, `npm run test:agent`, `npm run test:subagents:real` e os `test:agent:*`/`test:computer:real` fazem chamadas reais e são opcionais. Use `POFU_TEST_API_URL`, `POFU_TEST_API_KEY` e, se necessário, `POFU_TEST_MODEL` no ambiente; não grave credenciais no repositório. `POFU_QA_OUTPUT` define a pasta das capturas reais do teste de integração.

No teste de computador real, as janelas ficam maximizadas e a chave permanece só na memória. `POFU_TEST_REPORT` salva os prompts, requisições HTTP, ações nativas e verificações. `POFU_QA_OUTPUT` também guarda capturas das janelas de teste. `POFU_TEST_THINK` escolhe o raciocínio e `POFU_TEST_TIMEOUT_MS` limita cada tarefa (30 a 600 segundos). `POFU_TEST_TASK` seleciona uma tarefa pelo nome. `POFU_TEST_NATIVE_ONLY=1` executa as seis verificações com o mouse/teclado real, sem pedir decisões ao modelo. `capture_screen` aceita `display_id: "primary"` para o monitor principal, além dos IDs devolvidos na captura.

O workflow de [release](.github/workflows/release.yml) gera os instaladores ao receber uma tag `vX.Y.Z`. A tag deve corresponder à versão em `package.json`.

As imagens deste README foram capturadas no aplicativo e no site reais, com contas, projetos e respostas sintéticos em ambientes isolados.

## Licença e créditos

[Apache License 2.0](LICENSE). Consulte também o [NOTICE](NOTICE), com avisos e bibliotecas de terceiros. Ao redistribuir, preserve os avisos exigidos pela licença e sinalize os arquivos alterados.

Criado por **Dspofu**. Ícone do aplicativo gerado com ChatGPT; referências de ícones: [Feather](https://feathericons.com).
