import { caminhoPermitido } from './workspace-path.js';
import { declaresInputs, supportsVision } from './model-vision.js';
import { delegateTasksTool, runSubagents, SUBAGENT_TOOL_NAMES, validateSubagentTasks } from './subagents.js';
import { computerTools, imageTools } from './computer-tools.js';
import { mountMentionHighlight, paintMentions } from './mention-highlight.js';
import { activateProvider, migrateProviders, rememberProvider, validateProvider, type ProviderConfig } from './providers.js';
import { consumptionKind, consumptionNames, type ConsumptionPeriod, type ConsumptionReport } from './consumption.js';
import { mountSlashCommands } from './slash-commands.js';
import { RemoteHistory } from './remote-history.js';
import { parseMcpConfig } from './mcp-config.js';
import { descricaoDoCarregador, desembrulhaArgs, resolveCarga, respostaDaCarga, SCHEMA_CARREGADOR, type FerramentaAdiada } from './mcp-adiadas.js';
import { formatFileWindow, readFileTool, readResultTool, ToolResultStore } from './tool-results.js';
import { cleanTerminalOutput, formatListing, formatSearch, formatTree, suggestPaths } from './tool-output.js';
import { LoopGuard, chaveDaChamada, temEfeito } from './loop-guard.js';
import { formataEstrutura, suportaEstrutura } from './outline.js';
import { RetryPolicy, retryAfterMs, statusDoErroNoStream } from './retry-policy.js';
import { reparaChamadasSemResposta } from './reparo-historico.js';
import { edicoesDaChamada, vezesJaAplicada } from './edit-match.js';
import { jsonDoModelo } from './json-modelo.js';
import { COMPARE_COM_A_REFERENCIA, lembreteDeConstruir, lembreteDeCopia, lembreteDeOlhar, medicoesSemConstruir, referenciaDoRender, rendersSemCopia, scriptsSemOlhar } from './lembrete-copia.js';
import { ehConsulta, fazendo, fmtTokens, resumoCurto, resumoDoGrupo } from './atividade.js';
import { imagensDaMensagem, janelaDeVisao, tetoDeImagens } from './janela-visao.js';
import { bloqueiosRepetidos, planoDePoda, podaRaciocinio } from './poda.js';
import { iconeSvg, poeIcone } from './icons.js';
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026-present the Pofu Code Studio authors. All rights reserved.
// Licensed under the Apache License, Version 2.0. See /LICENSE and /NOTICE.
// Source: https://github.com/Dspofu/Pofu-Code-Studio

import { APP_NAME, MCP_CALL_MS, MCP_TOKENS_ALERTA, MCP_ADIAR_ACIMA_TOKENS, ASSUMED_CTX_WHEN_UNKNOWN, CABECALHO_INSTRUCOES, CONTINUE_PROMPT, NOTA_DURANTE_EXECUCAO, BLOQUEIOS_PARA_PARAR, EDICAO_REPETIDA_MAX, CABECALHO_SKILLS, CHARS_PER_TOKEN, CLIP_MIN_CHARS, DEFAULT_SETTINGS, SKILL_MAX_CHARS, CONTEXT_MARGIN_TOKENS, HISTORY_MIN_FRACTION, KEEP_RECENT_TOOL_RESULTS, PODA_FOLGA, RACIOCINIO_FRACAO, PODA_SALTO_MIN, LIMIAR_CONTEXTO_FRIO, LIMIAR_CONVERSA_LONGA, MAX_EMPTY_RETRIES, MAX_LOOP_ITERATIONS, MAX_REQUEST_RETRIES, MAX_SUBAGENT_TURNS, MAX_RECENT_PATHS, MAX_REASONING_DOM_CHARS, MAX_VISION_IMAGES, VISAO_TETO_IMAGENS, VISAO_FRACAO_CONTEXTO, TOKENS_POR_IMAGEM,MODEL_DISCOVERY_TIMEOUT_MS, RESPONSE_WAIT_NOTICE_MS, readCharBudget, READ_OUTLINE_MIN_CHARS, RESPOSTA_MAX_FRACAO, SERVIDOR_PARADO_MS, system_prompt, THINK_LEVELS } from "./constants.js";

// A UI é DOM imperativo puro: quase tudo é buscado por id e usado logo em seguida como
// campo (.value, .checked, .disabled). Tipar cada busca no ponto de uso daria uma centena
// de casts idênticos espalhados pelo arquivo, então o tipo devolvido é um HTMLElement com
// as propriedades de campo OPCIONAIS: `.value` num <div> continua sendo erro de quem
// escreveu, mas a conversão não começa com 90 erros iguais para apagar à mão.
type CampoUI = HTMLElement & Partial<HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement>;

/** getElementById com o tipo que o resto do arquivo espera. */
function el<T extends HTMLElement = CampoUI>(id: string): T {
  return document.getElementById(id) as T;
}

/** querySelector com o mesmo tratamento; `raiz` permite buscar dentro de um card. */
function q<T extends HTMLElement = CampoUI>(seletor: string, raiz: ParentNode = document): T {
  return raiz.querySelector(seletor) as T;
}

const dialogOpeners = new Map<string, HTMLElement>();

function openDialog(id: string) {
  const modal = el(id);
  if (!modal.classList.contains('active') && document.activeElement instanceof HTMLElement) {
    dialogOpeners.set(id, document.activeElement);
  }
  modal.classList.add('active');
  q<HTMLButtonElement>('button:not(:disabled)', modal)?.focus();
}

function closeDialog(id: string) {
  el(id).classList.remove('active');
  const opener = dialogOpeners.get(id);
  dialogOpeners.delete(id);
  if (opener?.isConnected && opener.getClientRects().length) opener.focus();
  else el('user-input').focus();
}

function bindDialogKeyboard(id: string, close: () => void) {
  const modal = el(id);
  modal.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.defaultPrevented || !modal.classList.contains('active')) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key !== 'Tab') return;
    const targets = [...modal.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')]
      .filter(target => target.getClientRects().length && !target.hidden);
    const first = targets[0], last = targets.at(-1);
    if (!first) { e.preventDefault(); return; }
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}

let state: AppState = {
  chats: {},          // { id: { id, name, path, messages: [] } }
  activeChatId: null,
  settings: { ...DEFAULT_SETTINGS },
  recentPaths: [], // pastas seguras usadas antes, para a troca rápida no cabeçalho
  usage: { prompt: 0, completion: 0, requests: 0, history: [], lastTotal: 0 },
  modelCtx: 0
};

let isRunning = false;
let stopRequested = false;   // usuário pediu para parar a geração
let abortController = null;   // aborta o fetch em streaming em andamento
const subagentControllers = new Set<AbortController>();

// Sinal do Parar para quem espera uma ferramenta. Chamada IPC não tem cancelamento: uma
// ferramenta pendurada (o capture_page já travou numa página presa) segurava o turno para
// sempre, o Parar não soltava, e a saída era fechar o app. A espera corre contra este
// sinal; o que a ferramenta ainda fizer no main é descartado. Recriado a cada execução.
const PAROU = Symbol('parou');
const TRATAM_PARADA = new Set(['delegate_tasks', 'ask_user']);
function criaSinalDeParada() {
  let dispara = () => {};
  const promessa = new Promise<typeof PAROU>(resolve => { dispara = () => resolve(PAROU); });
  return { promessa, dispara: () => dispara() };
}
let sinalDeParada = criaSinalDeParada();

// Mensagens escritas ENQUANTO o agente responde. Não podem entrar no histórico na hora:
// cairiam no meio de um par tool_call/tool e o servidor recusa o payload inteiro por causa
// do tool_call órfão. Ficam aqui até a próxima virada de turno do loop (drenaFila), único
// ponto em que toda chamada de ferramenta já tem a sua resposta e cabe um 'user' novo.
let filaMensagens: { content: string, attachments?: any[] }[] = [];

function enfileiraMensagem(content, attachments) {
  filaMensagens.push({ content, attachments });
  renderFila();
  updateInputState();
}

// Renderiza os chips do que está esperando a vez, logo acima do campo de texto.
function renderFila() {
  const caixa = el('fila-msgs');
  if (!caixa) return;
  caixa.innerHTML = '';
  caixa.style.display = filaMensagens.length ? 'flex' : 'none';
  filaMensagens.forEach((m, i) => {
    const chip = document.createElement('div');
    chip.className = 'fila-chip';
    const icone = document.createElement('span');
    icone.className = 'fila-icone';
    poeIcone(icone, m.content ? 'clock' : 'paperclip', 12);
    const texto = document.createElement('span');
    texto.className = 'fila-texto';
    const resumo = m.content || (m.attachments && m.attachments.length ? m.attachments[0].name : '(vazio)');
    texto.innerText = resumo;
    texto.title = resumo;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'attach-remove';
    rm.innerHTML = iconeSvg('close', 13);
    rm.title = 'Tirar da fila';
    rm.setAttribute('aria-label', 'Tirar da fila');
    rm.addEventListener('click', () => { filaMensagens.splice(i, 1); renderFila(); updateInputState(); });
    chip.append(icone, texto, rm);
    caixa.appendChild(chip);
  });
}

// Passa a fila para o histórico do chat. Só é chamada na virada de turno; devolve quantas
// mensagens entraram para quem precisa reagir (reiniciar a trava de iterações, persistir).
function drenaFila(chat, duranteExecucao = false) {
  if (!filaMensagens.length || !chat) return 0;
  const lote = filaMensagens;
  filaMensagens = [];
  renderFila();
  for (const m of lote) {
    const msg: ChatMessage = { role: 'user', content: m.content };
    if (duranteExecucao) msg.duranteExecucao = true;
    if (m.attachments && m.attachments.length) msg.attachments = m.attachments;
    chat.messages.push(msg);
    renderUserMessage(m.content, m.attachments, chat.messages.length - 1);
  }
  forceScrollBottom();
  return lote.length;
}

function stopAgent() {
  stopRequested = true;
  sinalDeParada.dispara();
  mostraAtividade('Parando');
  if (pendingConfirm) resolveConfirm('reject'); // fecha o modal de confirmação, se aberto
  if (pendingQuestion) resolveQuestion(true);   // e o card de pergunta, que também segura o turno
  if (abortController) { try { abortController.abort(); } catch (e) { } }
  for (const controller of subagentControllers) controller.abort();
  window.electronAPI.cancelComputer?.().catch(() => {});
  updateInputState();
}

// ---- Confirmação de execução (modo manual) ----
let pendingConfirm = null;
// O valor pode ser `true` (sempre confirma) ou um teste sobre os argumentos, para não
// pedir confirmação onde a chamada é inofensiva.
const CONFIRM_TOOLS = {
  execute_command: true,
  delete_file: true,
  computer_action: true,
  // Sem isto, um DELETE/POST via http_request escaparia do modal que o mesmo comando
  // passando por `curl` no execute_command teria enfrentado. Leitura (GET) segue direto,
  // que é o caso comum ao validar uma API.
  http_request: (args) => !['GET', 'HEAD', 'OPTIONS'].includes(String(args.method || 'GET').toUpperCase())
};

function precisaConfirmar(name, args) {
  // Ferramenta de servidor MCP pode fazer qualquer coisa: só passa direto a que o próprio
  // servidor declara somente-leitura (annotations.readOnlyHint).
  if (mcpRota.has(name)) return !mcpRota.get(name).readOnly;
  const regra = CONFIRM_TOOLS[name];
  return typeof regra === 'function' ? regra(args || {}) : !!regra;
}

// Retorna 'approve' | 'reject' (e pode alternar para 'auto' via "sempre permitir")
async function maybeConfirmTool(name, args) {
  if (stopRequested) return 'reject'; // usuário já pediu para parar
  if (!precisaConfirmar(name, args) || state.settings.execMode !== 'manual') return 'approve';
  mostraAtividade('Aguardando sua aprovação', TOOL_META[name]?.label || name);
  const decision = await askExecConfirm(name, args);
  if (decision === 'always') {
    state.settings.execMode = 'auto';
    updateExecModeUI();
    persist();
    return 'approve';
  }
  return decision; // 'approve' | 'reject'
}

function askExecConfirm(name, args) {
  return new Promise((resolve) => {
    pendingConfirm = { resolve, remoteId: crypto.randomUUID(), remoteTool: name, remoteDescription: JSON.stringify(args, null, 2).slice(0, 12000) };
    showConfirmModal(name, args);
  });
}

function resolveConfirm(decision) {
  hideConfirmModal();
  if (pendingConfirm) {
    const done = pendingConfirm.resolve;
    pendingConfirm = null;
    done(decision);
  }
}

function commandLabel(args) {
  return (args.command || '') + (Array.isArray(args.args) ? ' ' + args.args.map(arg => JSON.stringify(arg)).join(' ') : '');
}

function showConfirmModal(name, args) {
  const modal = el('confirm-modal');
  const label = el('confirm-label');
  const cmd = el('confirm-command');
  if (name === 'execute_command') {
    label.innerText = 'Executar comando no terminal?';
    cmd.innerText = '$ ' + commandLabel(args);
  } else if (name === 'delete_file') {
    label.innerText = 'Apagar arquivo?';
    cmd.innerText = args.filename || '';
  } else if (name === 'http_request') {
    label.innerText = 'Enviar requisição que altera dados?';
    cmd.innerText = `${String(args.method || 'GET').toUpperCase()} ${args.url || ''}` +
      (args.body ? `\n\n${truncate(String(args.body), 400)}` : '');
  } else if (name === 'computer_action') {
    label.innerText = 'Controlar mouse ou teclado do computador?';
    cmd.innerText = summarizeToolCall(name, args);
  } else if (mcpRota.has(name)) {
    label.innerText = 'Executar ferramenta de servidor MCP?';
    cmd.innerText = `${TOOL_META[name]?.label || name}\n${JSON.stringify(args)}`;
  } else {
    label.innerText = 'Confirmar ação?';
    cmd.innerText = JSON.stringify(args);
  }
  modal.classList.add('active');
  const ok = el('confirm-approve');
  if (ok) ok.focus();
}

function hideConfirmModal() {
  const modal = el('confirm-modal');
  if (modal) modal.classList.remove('active');
}

// --------------------------------------------------------------------------
//  Skills importadas
// --------------------------------------------------------------------------
// Uma skill é um arquivo de instruções (o SKILL.md do Claude Code e parecidos). O
// conteúdo das ATIVAS entra no prompt de sistema a cada requisição — é por isso que a
// lista mostra o tamanho: não é um anexo, é orçamento de contexto gasto em toda mensagem.

// O frontmatter YAML é o formato que os arquivos de skill usam, mas não dá para exigir:
// arquivo de instrução escrito à mão raramente tem. Sem ele, o nome sai do arquivo e a
// descrição, da primeira linha de texto de verdade.
function leSkill(nomeArquivo, texto) {
  const conteudo = String(texto || '').replace(/\r\n/g, '\n').trim();
  let nome = '', descricao = '', corpo = conteudo;

  const fm = conteudo.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    corpo = conteudo.slice(fm[0].length).trim();
    for (const linha of fm[1].split('\n')) {
      const par = linha.match(/^\s*(name|description)\s*:\s*(.*)$/i);
      if (!par) continue;
      const valor = par[2].trim().replace(/^["']|["']$/g, '');
      if (par[1].toLowerCase() === 'name') nome = valor; else descricao = valor;
    }
  }
  if (!nome) {
    const titulo = corpo.match(/^#\s+(.+)$/m);
    nome = titulo ? titulo[1].trim() : nomeArquivo.replace(/\.(md|markdown|txt)$/i, '');
  }
  if (!descricao) {
    const primeira = corpo.split('\n').find(l => l.trim() && !l.trim().startsWith('#'));
    descricao = (primeira || '').trim().slice(0, 160);
  }
  return {
    id: 'skill_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    name: nome.slice(0, 80),
    description: descricao,
    content: corpo.slice(0, SKILL_MAX_CHARS),
    arquivo: nomeArquivo,
    ativa: true,
    cortada: corpo.length > SKILL_MAX_CHARS
  };
}

async function importarSkills(fileList) {
  const arquivos = Array.from<File>(fileList || []);
  let importadas = 0;
  for (const arq of arquivos) {
    const texto = await readFileAsText(arq);
    if (texto == null) { appendError(`Não consegui ler ${arq.name}.`); continue; }
    const skill = leSkill(arq.name, texto);
    if (!skill.content) { appendError(`${arq.name} está vazio — nada para importar.`); continue; }
    if (skill.cortada) {
      notifica(`A skill "${skill.name}" foi cortada em ${SKILL_MAX_CHARS} caracteres: ela vai inteira no prompt a cada mensagem, e o resto não caberia no contexto.`);
    }
    delete skill.cortada;
    // Reimportar o mesmo arquivo ATUALIZA a skill em vez de duplicar: editar o SKILL.md
    // e importar de novo é o fluxo normal de quem está escrevendo uma.
    const antiga = state.settings.skills.findIndex(k => k.arquivo === skill.arquivo);
    if (antiga >= 0) { skill.ativa = state.settings.skills[antiga].ativa; state.settings.skills[antiga] = skill; }
    else state.settings.skills.push(skill);
    importadas++;
  }
  if (importadas) { renderSkillList(); persist(); }
}

function renderSkillList() {
  const lista = el('skill-list');
  if (!lista) return;
  lista.innerHTML = '';
  const skills = state.settings.skills || [];
  if (!skills.length) {
    const vazio = document.createElement('div');
    vazio.className = 'skill-empty';
    vazio.innerText = 'Nenhuma skill importada.';
    lista.appendChild(vazio);
    return;
  }
  for (const skill of skills) {
    const linha = document.createElement('div');
    linha.className = 'skill-row' + (skill.ativa ? '' : ' inativa');

    const corpo = document.createElement('div');
    corpo.className = 'skill-body';
    const nome = document.createElement('span');
    nome.className = 'skill-name';
    nome.innerText = skill.name;
    const desc = document.createElement('span');
    desc.className = 'skill-desc';
    desc.innerText = skill.description || '(sem descrição)';
    const meta = document.createElement('span');
    meta.className = 'skill-meta';
    // O custo aparece em tokens porque é assim que ele é sentido: some do contexto da
    // conversa toda, não do arquivo.
    meta.innerText = `${skill.arquivo} · ~${Math.round(skill.content.length / charsPorToken()).toLocaleString('pt-BR')} tokens por mensagem`;
    corpo.append(nome, desc, meta);

    const liga = document.createElement('label');
    liga.className = 'switch';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = !!skill.ativa;
    check.title = 'Usar esta skill';
    check.addEventListener('change', () => { skill.ativa = check.checked; renderSkillList(); persist(); });
    const slider = document.createElement('span');
    slider.className = 'switch-slider';
    liga.append(check, slider);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn-icon';
    remove.innerHTML = iconeSvg('trash', 15);
    remove.title = 'Remover skill';
    remove.setAttribute('aria-label', `Remover a skill ${skill.name}`);
    remove.addEventListener('click', () => {
      state.settings.skills = state.settings.skills.filter(k => k.id !== skill.id);
      renderSkillList(); persist();
    });

    linha.append(corpo, liga, remove);
    lista.appendChild(linha);
  }
}

// O que as skills e as instruções do usuário acrescentam ao prompt de sistema.
function blocoInstrucoes() {
  let extra = '';
  const proprio = String(state.settings.customPrompt || '').trim();
  if (proprio && state.settings.promptMode !== 'replace') {
    extra += `\n\n${CABECALHO_INSTRUCOES}\n${proprio}`;
  }
  const ativas = (state.settings.skills || []).filter(k => k.ativa && k.content);
  if (ativas.length) {
    extra += `\n\n${CABECALHO_SKILLS}\n` +
      ativas.map(k => `\n## ${k.name}${k.description ? ` — ${k.description}` : ''}\n${k.content}`).join('\n');
  }
  return extra;
}

// --------------------------------------------------------------------------
//  Card de pergunta ao usuário (ferramenta ask_user)
// --------------------------------------------------------------------------
// Mesmo desenho do modal de confirmação — promessa guardada, resolvida no clique —,
// e não um card solto no chat: o turno do agente fica PARADO esperando a resposta, e
// um card que rola para fora da tela deixaria o app parecendo travado. Pular é uma
// resposta válida: o agente segue com o que já sabe em vez de ficar preso.
let pendingQuestion = null;
const MAX_OPCOES_PERGUNTA = 6;   // acima disso vira formulário, e a pergunta perde a graça

function askUserQuestion(args) {
  return new Promise((resolve) => {
    pendingQuestion = { resolve, remoteId: crypto.randomUUID(), remoteArgs: args };
    showQuestionModal(args);
  });
}

// O schema pede opção como STRING (é o que um modelo pequeno com gramática consegue
// emitir), mas modelo grande manda {label, description}. Recusar um dos dois formatos
// desperdiçaria a chamada inteira, então os dois são aceitos.
function normalizaOpcoes(brutas): OpcaoPergunta[] {
  if (!Array.isArray(brutas)) return [];
  return brutas
    .map(o => (o && typeof o === 'object')
      ? { label: String(o.label ?? o.name ?? o.value ?? ''), description: o.description ? String(o.description) : '' }
      : { label: String(o ?? ''), description: '' })
    .filter(o => o.label.trim())
    .slice(0, MAX_OPCOES_PERGUNTA);
}

function showQuestionModal(args) {
  const modal = el('question-modal');
  const opcoes = normalizaOpcoes(args.options);
  const multi = !!args.multi_select;

  el('question-chip').innerText = String(args.header || 'Pergunta').slice(0, 24);
  el('question-title').innerText = String(args.question || 'O agente fez uma pergunta.');

  // O turno para aqui até a resposta: se o app está em segundo plano, a notificação do
  // sistema é o que avisa que há uma pergunta esperando (clique foca e rola até o card).
  window.electronAPI?.notify?.('Uma caixa de pergunta foi aberta',
    String(args.question || 'O agente fez uma pergunta.').slice(0, 200));

  const caixa = el('question-options');
  caixa.innerHTML = '';
  const escolhidas = new Set<number>();

  opcoes.forEach((op, i) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'question-opt';
    const marca = document.createElement('span');
    marca.className = 'opt-mark';
    const texto = document.createElement('span');
    texto.className = 'opt-text';
    const rotulo = document.createElement('span');
    rotulo.className = 'opt-label';
    rotulo.innerText = op.label;
    texto.appendChild(rotulo);
    if (op.description) {
      const desc = document.createElement('span');
      desc.className = 'opt-desc';
      desc.innerText = op.description;
      texto.appendChild(desc);
    }
    item.append(marca, texto);
    item.addEventListener('click', () => {
      if (multi) {
        escolhidas.has(i) ? escolhidas.delete(i) : escolhidas.add(i);
      } else {
        escolhidas.clear();
        escolhidas.add(i);
      }
      caixa.querySelectorAll<HTMLElement>('.question-opt').forEach((btn, idx) => {
        const marcado = escolhidas.has(idx);
        btn.classList.toggle('selected', marcado);
        q<HTMLElement>('.opt-mark', btn).innerText = marcado ? '✓' : '';
      });
    });
    caixa.appendChild(item);
  });

  const livre = el('question-free');
  livre.value = '';
  // Sem opção nenhuma a pergunta é aberta, e o campo de texto passa a ser a resposta
  // inteira — não um "outro" ao lado das alternativas.
  livre.placeholder = opcoes.length
    ? (multi ? 'Outro — pode marcar mais de uma opção acima e complementar aqui' : 'Outro — escreva sua resposta')
    : 'Escreva sua resposta';

  pendingQuestion.coletar = () => ({
    answered: true,
    selected: [...escolhidas].sort((a, b) => a - b).map(i => opcoes[i].label),
    notes: String(livre.value || '').trim()
  });

  modal.classList.add('active');
  setTimeout(() => { const alvo = caixa.querySelector('button') || livre; alvo && alvo.focus(); }, 30);
}

// Uma resposta vazia (nada marcado, nada escrito) não ajuda o agente em nada e ainda o
// faz seguir achando que foi respondido — vira "pulou", que é o que de fato aconteceu.
function resolveQuestion(pulou) {
  const pendente = pendingQuestion;
  if (!pendente) return;
  const modal = el('question-modal');
  if (modal) modal.classList.remove('active');
  pendingQuestion = null;
  let resposta = pulou ? null : (pendente.coletar ? pendente.coletar() : null);
  if (resposta && !resposta.selected.length && !resposta.notes) resposta = null;
  pendente.resolve(resposta || {
    answered: false,
    reason: 'The user skipped the question. Decide with what you already know, state the assumption you made, and carry on.'
  });
}

function updateExecModeUI() {
  document.querySelectorAll<HTMLElement>('#exec-mode .exec-opt').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === state.settings.execMode);
  });
}

// ---- Nível de raciocínio (no rodapé do compositor) ----
function nivelThinkAtual(): ThinkLevel {
  return THINK_LEVELS[state.settings.thinkLevel] ? state.settings.thinkLevel : 'padrao';
}

function updateThinkUI() {
  const chave = nivelThinkAtual();
  const btn = el('btn-think');
  if (!btn) return;
  const rotulo = q('#think-label', btn);
  if (rotulo) rotulo.innerText = THINK_LEVELS[chave].rotulo;
  btn.classList.toggle('custom', chave !== 'padrao');
  document.querySelectorAll<HTMLElement>('#think-menu .think-item').forEach(item => {
    item.classList.toggle('active', item.dataset.level === chave);
    item.setAttribute('aria-checked', String(item.dataset.level === chave));
  });
  const slider = el<HTMLInputElement>('think-slider');
  if (slider) {
    slider.value = String(niveisDisponiveis().indexOf(chave));
    const span = Number(slider.max) - Number(slider.min);
    const percent = span > 0 ? Math.max(0, Math.min(100, (Number(slider.value) - Number(slider.min)) / span * 100)) : 0;
    slider.style.setProperty('--range-pct', `${percent}%`);
    slider.setAttribute('aria-valuetext', THINK_LEVELS[chave].rotulo);
  }
  const value = el('think-current');
  if (value) value.innerText = THINK_LEVELS[chave].rotulo;
  const scale = q<HTMLElement>('#think-menu .think-scale');
  const selected = scale && q<HTMLElement>('.active', scale);
  if (selected && !el('think-menu').hidden) scale.scrollLeft = Math.max(0, selected.offsetLeft - scale.offsetLeft - scale.clientWidth / 2 + selected.clientWidth / 2);
}

// --------------------------------------------------------------------------
//  O que o SERVIDOR aceita de raciocínio
// --------------------------------------------------------------------------
// Não existe campo padrão no /v1/models dizendo "este modelo tem modo de pensar", então
// a detecção junta as três fontes que EXISTEM de verdade:
//   1. `capabilities` do /v1/models — o Ollama anuncia "thinking" ali;
//   2. `chat_template` do /props do llama.cpp — é o template que decide se
//      `enable_thinking` e `reasoning_effort` significam alguma coisa; se o nome não
//      aparece nele, mandar o campo não muda nada (ou o servidor recusa);
//   3. `/api/show` do Ollama, que devolve capabilities e template do modelo.
// Vale a pena: `reasoning_effort` num servidor que não conhece o campo volta 400 e
// derruba a conversa, e o usuário só descobria isso na primeira mensagem.
const suporteThink: SuporteRaciocinio = {
  detectado: false, enableThinking: false, reasoningEffort: false, valores: null, origem: '',
  templateLido: false
};

// Marca no `suporteThink` o que este texto (chat template, JSON do /props) revela.
function leSinaisDeRaciocinio(texto: string, origem: string) {
  if (!texto) return;
  let achou = false;
  if (texto.includes('enable_thinking')) { suporteThink.enableThinking = true; achou = true; }
  if (texto.includes('reasoning_effort')) {
    suporteThink.reasoningEffort = true;
    achou = true;
    // Quando o template ENUMERA os níveis aceitos (o gpt-oss escreve "low"/"medium"/
    // "high" no prompt), oferecer um nível fora da lista é pedir 400 na primeira
    // mensagem. Sem enumeração, `valores` fica null e todos os níveis seguem valendo.
    const vistos = new Set<string>();
    for (const v of ['low', 'medium', 'high', 'xhigh', 'max']) {
      if (texto.includes("'" + v + "'") || texto.includes('"' + v + '"')) vistos.add(v);
    }
    if (vistos.size) suporteThink.valores = vistos;
  }
  if (achou) { suporteThink.detectado = true; suporteThink.origem = origem; }
}

// Capacidades declaradas no próprio /v1/models (mesma leitura que o detectVision faz).
// "thinking" diz que dá para LIGAR/DESLIGAR o raciocínio; não promete os níveis do
// reasoning_effort — esses só entram se aparecerem no template.
function detectThinkCapabilities(json, modelId: string) {
  const all = [...(json.models || []), ...(json.data || [])];
  const daMesmaId = all.filter(m => [m.id, m.name, m.model].filter(Boolean).includes(modelId));
  const pool = daMesmaId.length ? daMesmaId : all;
  const temThink = pool.some(m =>
    (m.capabilities || []).some(c => /think|reason/i.test(String(c))));
  if (temThink) {
    suporteThink.enableThinking = true;
    suporteThink.detectado = true;
    suporteThink.origem = suporteThink.origem || 'capabilities do /models';
  } else if (suporteThink.templateLido) {
    // Template já lido e sem raciocínio: a memória de níveis aceitos (vista num
    // erro) era de outro servidor — limpa, senão o menu ofereceria níveis que
    // este modelo não entende.
    suporteThink.valores = null;
  }
}

// O /props e o /api/show ficam na RAIZ do servidor, não sob /v1.
const raizDoEndpoint = (apiUrl: string) =>
  String(apiUrl).replace(/\/+$/, '').replace(/\/v\d+$/, '');

// A detecção roda uma vez por (endpoint, modelo): o refreshModelContext é chamado a CADA
// requisição e sondar sempre custaria duas conexões por mensagem sem mudar nada.
let sondaThinkFeita = '';
let sondaThinkRevision = 0;

// Nível de raciocínio que o SERVIDOR recusou (ver recusouRaciocinio). Fica guardado para
// as requisições seguintes não reenviarem o campo que acabou de dar erro — repeti-lo
// gastaria as três tentativas na mesma falha. Zera quando a detecção roda de novo (outro
// endpoint/modelo) ou quando o usuário escolhe outro nível no menu.
let thinkRecusado: ThinkLevel | '' = '';

// Ponto ÚNICO de detecção, chamado pelo fetchModels (modal de configurações) e pelo
// refreshModelContext (antes de cada requisição). Reavalia do zero quando o par
// endpoint+modelo muda: o que o modelo anterior anunciava não vale para o novo.
function detectThink(json, apiUrl: string, modelo: string) {
  const chave = `${apiUrl}::${modelo}`;
  if ((json.data || []).some(m => m.id === modelo && m.owned_by === 'llamacpp')) servidorLlamaCpp = chave;
  if (!modelo || sondaThinkFeita === chave) return;
  sondaThinkFeita = chave;
  Object.assign(suporteThink, {
    detectado: false, enableThinking: false, reasoningEffort: false, valores: null, origem: '',
    templateLido: false
  });
  thinkRecusado = ''; // o par endpoint+modelo mudou: o servidor novo pode aceitar o campo
  detectThinkCapabilities(json, modelo);
  buildThinkMenu();   // já reflete o que veio no /models
  updateThinkUI();
  sondaRaciocinio(apiUrl, modelo, state.settings.apiKey);  // /props e /api/show chegam depois
}

// O teste de integração encurta o prazo pelo global: esperar três minutos reais por cenário
// tornaria a suíte inviável.
const prazoParado = () => Number((window as any).POFU_SERVIDOR_PARADO_MS) || SERVIDOR_PARADO_MS;

// Par endpoint+modelo confirmado como llama.cpp pelo /models ou /props.
let servidorLlamaCpp = '';
// Endpoint+modelo que RECUSOU o return_progress (4xx citando o campo). O campo sai por
// padrão (é o que mantém a conexão viva no túnel durante o prefill); só um servidor que
// o rejeitar desliga o envio para aquele par — a OpenAI, na prática, ignora campos extras.
let progressRecusado = '';

async function sondaRaciocinio(apiUrl: string, modelo: string, apiKey: string) {
  const revision = ++sondaThinkRevision;
  const chave = `${apiUrl}::${modelo}`;
  const raiz = raizDoEndpoint(apiUrl);
  const auth: Record<string, string> = {};
  if (apiKey) auth['Authorization'] = `Bearer ${apiKey}`;

  // llama.cpp / llama-server
  try {
    const res = await fetch(`${raiz}/props`, { headers: auth, signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const props = await res.json();
      if (sondaThinkFeita !== chave || revision !== sondaThinkRevision) return;
      if (props.default_generation_settings || props.build_info) servidorLlamaCpp = chave;
      const template = String(props.chat_template || '');
      // Só o TEMPLATE conta como resposta conclusiva. Versão do llama.cpp que não o
      // devolve deixa `templateLido` falso, e aí o silêncio volta a valer como "não sei".
      if (template) suporteThink.templateLido = true;
      leSinaisDeRaciocinio(template || JSON.stringify(props), 'chat_template do /props');
    }
  } catch (e) { /* endpoint sem /props (vLLM, OpenAI, gateways): tenta a próxima fonte */ }
  if (sondaThinkFeita !== chave || revision !== sondaThinkRevision) return;

  // Ollama — as capacidades do modelo só existem no /api/show, que é POST.
  try {
    const res = await fetch(`${raiz}/api/show`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo }),
      signal: AbortSignal.timeout(3000)
    });
    if (res.ok) {
      const info = await res.json();
      if (sondaThinkFeita !== chave || revision !== sondaThinkRevision) return;
      if ((info.capabilities || []).some(c => /think|reason/i.test(String(c)))) {
        suporteThink.enableThinking = true;
        suporteThink.detectado = true;
        suporteThink.origem = suporteThink.origem || 'capabilities do /api/show';
      }
      const template = String(info.template || '');
      if (template) suporteThink.templateLido = true;
      leSinaisDeRaciocinio(template, 'template do /api/show');
    }
  } catch (e) { /* não é Ollama */ }
  if (sondaThinkFeita !== chave || revision !== sondaThinkRevision) return;

  buildThinkMenu();
  updateThinkUI();
}

// Níveis que o endpoint confirmou aceitar. São três situações diferentes, e tratar as
// três como uma só é o que estragaria a lista:
//   • detectou algo  → só o que foi confirmado;
//   • leu o template e ele não fala de raciocínio → o modelo NÃO tem modo de pensar,
//     e oferecer "Desligado"/"Alto" seria oferecer botão que não faz nada;
//   • não conseguiu ler nada (vLLM, OpenAI, gateways) → mostra todos, porque silêncio
//     do servidor não é prova de que ele não suporta.
function niveisDisponiveis(): ThinkLevel[] {
  const todos = Object.keys(THINK_LEVELS) as ThinkLevel[];
  if (!suporteThink.detectado) {
    return suporteThink.templateLido ? todos.filter(c => !THINK_LEVELS[c].requer) : todos;
  }
  return todos.filter(chave => {
    const nivel = THINK_LEVELS[chave];
    if (!nivel.requer) return true;  // 'padrao' não acrescenta campo nenhum
    if (nivel.requer === 'enable_thinking') return suporteThink.enableThinking;
    if (!suporteThink.reasoningEffort) return false;
    const valor = String((nivel.payload as any)?.reasoning_effort || '');
    return !suporteThink.valores || suporteThink.valores.has(valor);
  });
}

// O menu sai do próprio THINK_LEVELS: uma lista fixa no HTML sairia de sincronia com as
// constantes assim que um nível novo entrasse (foi o que aconteceu com o <select> antigo).
function buildThinkMenu() {
  const menu = el('think-menu');
  if (!menu) return;
  menu.innerHTML = '';
  const disponiveis = niveisDisponiveis();
  // O nível salvo pode ter sumido ao trocar de modelo ou de endpoint. Mantê-lo escolhido
  // mandaria na próxima requisição justamente o campo que este servidor não conhece.
  if (!disponiveis.includes(nivelThinkAtual())) {
    state.settings.thinkLevel = 'padrao';
    state.settings.noThink = false;
    persist();
  }
  const heading = document.createElement('div'); heading.className = 'think-heading';
  heading.innerHTML = '<span>Thinking</span><strong id="think-current"></strong>';
  menu.appendChild(heading);
  const slider = document.createElement('input'); slider.type = 'range'; slider.id = 'think-slider';
  slider.className = 'generator-input';
  slider.min = '0'; slider.max = String(disponiveis.length - 1); slider.step = '1';
  slider.setAttribute('aria-label', 'Nível de raciocínio'); slider.disabled = disponiveis.length < 2;
  const choose = (chave: ThinkLevel) => {
    state.settings.thinkLevel = chave; state.settings.noThink = chave === 'desligado';
    thinkRecusado = ''; updateThinkUI();
  };
  slider.addEventListener('input', () => choose(disponiveis[Number(slider.value)]));
  slider.addEventListener('change', () => persist());
  menu.appendChild(slider);
  const scale = document.createElement('div'); scale.className = 'think-scale';
  scale.setAttribute('role', 'radiogroup'); scale.setAttribute('aria-label', 'Thinking');
  menu.appendChild(scale);
  for (const chave of disponiveis) {
    const nivel = THINK_LEVELS[chave];
    const item = document.createElement('button'); item.type = 'button'; item.setAttribute('role', 'radio');
    item.className = 'think-item';
    item.dataset.level = chave;
    const titulo = document.createElement('span');
    titulo.innerText = chave === 'padrao' ? 'Padrão' : nivel.rotulo;
    item.appendChild(titulo);
    item.title = nivel.dica;
    item.addEventListener('click', () => {
      state.settings.thinkLevel = chave;
      // O legado `noThink` continua sendo lido no runAgent; deixá-lo true com nível
      // 'alto' escolhido mandaria /no_think junto e anularia a escolha.
      state.settings.noThink = chave === 'desligado';
      thinkRecusado = ''; // nível novo escolhido: a recusa do anterior não diz nada sobre ele
      updateThinkUI();
      persist();
    });
    scale.appendChild(item);
  }

  // Sem esta nota o usuário não entende por que os níveis mudaram sozinhos ao trocar de
  // modelo — nem saberia que a lista veio do servidor, e não de um palpite do app.
  const nota = document.createElement('div');
  nota.className = 'think-menu-nota';
  nota.innerText = suporteThink.detectado
    ? `Níveis confirmados pelo servidor (${suporteThink.origem}).`
    : suporteThink.templateLido
      ? 'O template deste modelo não tem modo de raciocínio — não há o que ajustar.'
      : suporteThink.valores
        ? `Níveis aceitos pelo servidor (visto no erro): ${[...suporteThink.valores].join(', ')}.`
        : 'O servidor não informou o que aceita — todos os níveis estão à mostra.';
  menu.appendChild(nota);
  updateThinkUI();
}

function fechaThinkMenu() {
  const menu = el('think-menu');
  if (menu) menu.hidden = true;
  el('btn-think')?.setAttribute('aria-expanded', 'false');
}

// Campos que SÓ o nível de raciocínio manda: é a citação de um deles no corpo do erro que
// separa "o servidor recusou o ajuste" de "a requisição falhou por outro motivo".
// O espaço/hífen no meio não é preciosismo: o llama.cpp devolve a exceção do Jinja do
// próprio chat template ("Unexpected reasoning effort max"), sem o nome do campo da API.
const CAMPOS_RACIOCINIO = /reasoning[ _-]?effort|enable[ _-]?thinking|chat_template_kwargs/i;

// Escala dos níveis do mais fraco ao mais forte — usada para achar o valor aceito
// mais próximo quando o servidor rejeita o pedido ("max" → "xhigh").
const ORDEM_NIVEIS_RACIOCINIO = ['low', 'medium', 'high', 'xhigh', 'max'];

// O erro traz os valores que o servidor aceita ("Supported types are xhigh (default),
// medium, and low"). Se o nível pedido não está na lista, devolve o payload adaptado
// para o mais próximo na escala; null se não dá para adaptar.
function adaptaNivelRaciocinio(payload: Record<string, unknown>, msgErro: string): Record<string, unknown> | null {
  const campo = 'reasoning_effort' in payload ? 'reasoning_effort' : null;
  if (!campo) return null; // enable_thinking é booleano — não há o que adaptar
  const atual = String(payload[campo] ?? '').toLowerCase();
  if (!atual) return null;

  const aceitos = new Set(
    (msgErro.match(/\b(xhigh|high|medium|low|max)\b/gi) || []).map(s => s.toLowerCase())
  );
  // O valor recusado sempre é citado no erro ("reasoning effort max"). Tira ele do
  // conjunto: o que sobra é o que o servidor de fato aceita. Sem isso a checagem
  // "já era aceito" daria positivo e a adaptação nunca aconteceria.
  aceitos.delete(atual);
  if (!aceitos.size) return null; // nenhum outro valor citado — não há o que adaptar

  const idxAtual = ORDEM_NIVEIS_RACIOCINIO.indexOf(atual);
  if (idxAtual === -1) return null;

  let melhor: string | null = null;
  let melhorDist = Infinity;
  for (const a of aceitos) {
    const idx = ORDEM_NIVEIS_RACIOCINIO.indexOf(a);
    if (idx === -1) continue;
    const dist = Math.abs(idx - idxAtual);
    if (dist < melhorDist) { melhorDist = dist; melhor = a; }
  }
  if (!melhor) return null;

  // Atualiza a memória do app: o menu de níveis se adapta na próxima vez que abrir.
  suporteThink.valores = aceitos;
  suporteThink.reasoningEffort = true;

  return { ...payload, [campo]: melhor };
}

// A explicação do servidor costuma trazer os valores que ELE aceita ("Supported types are
// xhigh (default), medium, and low") — é o que decide para qual nível mudar, e vem enterrado
// no despejo do template. Sem as aspas e barras do JSON, para não sujar a nota na tela.
function valoresAceitosNoErro(msg: string): string {
  const m = msg.match(/[^"\\]*[Ss]upported[^"\\]*/);
  if (!m) return '';
  // O corpo chega como JSON CRU: a barra do escape de quebra de linha fica de fora do
  // recorte e sobra um "n" solto na frente. O llama.cpp ainda prefixa a exceção do Jinja,
  // que não diz nada a quem está usando o app — o que interessa é a frase depois dela.
  return m[0].replace(/^.*?Jinja Exception:\s*/, '').replace(/^n(?=[A-Z])/, '').trim();
}

// O servidor RECUSOU o ajuste de raciocínio? Só o erro real responde isso. Nenhum endpoint
// anuncia de forma confiável o que aceita (ver detectThink), então avisar por SUSPEITA —
// antes de enviar, olhando só o que o /models deixou de dizer — alarmava em servidor que
// aceita o campo caladamente: o aviso aparecia em toda conversa sem nada ter dado errado.
// Aqui a recusa é fato: resposta 4xx/5xx cujo corpo cita justamente um desses campos.
function recusouRaciocinio(err): boolean {
  const msg = String((err && err.message) || err || '');
  if (!/^HTTP [45]\d\d/.test(msg)) return false; // servidor fora do ar não recusou campo nenhum
  return CAMPOS_RACIOCINIO.test(msg);
}

// Nota no fluxo do chat, entre a recusa e o reenvio: é o único momento em que o
// usuário tem como ligar "escolhi um nível no menu" ao erro que veio do servidor.
// `adaptadoPara` vem quando o erro lista os valores aceitos e a requisição foi
// reenviada com o nível mais próximo ("max" → "xhigh"), e não sem o ajuste.
function avisaRaciocinioRecusado(rotulo: string, err, adaptadoPara: string | null = null) {
  const msg = String((err && err.message) || '');
  const campo = (msg.match(CAMPOS_RACIOCINIO) || [])[0];
  const aceitos = valoresAceitosNoErro(msg);
  const info = document.createElement('div');
  info.className = 'info-warn';
  info.innerText = `Atenção: o servidor recusou o nível de raciocínio "${rotulo}"` +
    (campo ? ` (${campo}).` : '.') +
    (adaptadoPara
      ? ` Reenviei automaticamente com o nível mais próximo aceito ("${adaptadoPara}").`
      : ' Reenviei a mensagem sem esse ajuste; escolha outro nível no menu para tentar de novo.') +
    (aceitos ? `\nResposta do servidor: ${aceitos}` : '');
  el('chat-box').appendChild(info);
  scrollChat();
}

// ---- Painel de processos ativos (etapa 4) ----
let processList = [];
const procOutputTimers = {}; // pid -> intervalId dos "Ver saída" abertos

async function refreshProcesses() {
  try { processList = await window.electronAPI.listProcesses(); }
  catch (e) { processList = []; }
  const running = processList.filter(p => p.status === 'running').length;
  const badge = el('proc-badge');
  const btn = el('btn-processes');
  if (badge) { badge.innerText = String(running); badge.style.display = running > 0 ? 'flex' : 'none'; }
  if (btn) btn.classList.toggle('has-active', running > 0);
  const modal = el('processes-modal');
  if (modal && modal.classList.contains('active')) renderProcessList();
}

// Guarda as linhas já criadas por PID para reaproveitá-las (NÃO recriar a cada refresh,
// senão o <pre> de saída aberto é destruído e o polling perde o alvo — bug do "some").
const procRows = {}; // pid -> { row, dot, meta, out, viewBtn, stopBtn }

function buildProcRow(p) {
  const row = document.createElement('div');
  row.className = 'proc-row';

  const head = document.createElement('div');
  head.className = 'proc-head';
  const dot = document.createElement('span');
  const cmd = document.createElement('span');
  cmd.className = 'proc-cmd'; cmd.innerText = p.command; cmd.title = p.command;
  head.append(dot, cmd);

  const meta = document.createElement('div');
  meta.className = 'proc-meta';

  const out = document.createElement('pre');
  out.className = 'proc-output'; out.style.display = 'none';

  const actions = document.createElement('div');
  actions.className = 'proc-actions';
  const viewBtn = document.createElement('button');
  viewBtn.className = 'proc-btn'; viewBtn.innerText = 'Ver saída';
  viewBtn.addEventListener('click', () => toggleProcOutput(p.pid, out, viewBtn));
  const stopBtn = document.createElement('button');
  stopBtn.className = 'proc-btn danger'; stopBtn.innerText = 'Parar';
  stopBtn.addEventListener('click', () => stopProc(p.pid));
  actions.append(viewBtn, stopBtn);

  row.append(head, meta, actions, out);
  return { row, dot, meta, out, viewBtn, stopBtn };
}

function renderProcessList() {
  const container = el('proc-list');
  if (!container) return;

  if (!processList.length) {
    container.innerHTML = '';
    for (const k in procRows) delete procRows[k];
    const empty = document.createElement('div');
    empty.className = 'proc-empty estado-vazio';
    empty.innerHTML = iconeSvg('square-terminal', 30);
    const titulo = document.createElement('strong'); titulo.textContent = 'Nenhum processo nesta sessão';
    const texto = document.createElement('p');
    texto.textContent = 'Servidores, builds e watchers que o agente deixar rodando aparecem aqui, com a saída ao vivo e o botão de parar.';
    empty.append(titulo, texto);
    container.appendChild(empty);
    return;
  }
  const placeholder = container.querySelector('.proc-empty');
  if (placeholder) placeholder.remove();

  const seen = new Set();
  const sorted = [...processList].sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1));
  for (const p of sorted) {
    seen.add(String(p.pid));
    let r = procRows[p.pid];
    if (!r) { r = buildProcRow(p); procRows[p.pid] = r; }
    // atualiza no lugar (sem destruir o <pre> de saída que possa estar aberto)
    r.dot.className = 'proc-status ' + (p.status === 'running' ? 'running' : p.status === 'stopped' ? 'stopped' : 'exited');
    r.meta.innerText = `PID ${p.pid} · ${p.status} · ${p.uptimeSec}s`;
    r.stopBtn.disabled = p.status !== 'running';
    container.appendChild(r.row); // (re)posiciona mantendo running primeiro
  }
  // remove as linhas cujos processos sumiram do registro
  for (const pid in procRows) {
    if (!seen.has(pid)) {
      if (procOutputTimers[pid]) { clearInterval(procOutputTimers[pid]); delete procOutputTimers[pid]; }
      procRows[pid].row.remove();
      delete procRows[pid];
    }
  }
}

async function toggleProcOutput(pid, outEl, btn) {
  if (procOutputTimers[pid]) { // já aberto → fecha
    clearInterval(procOutputTimers[pid]); delete procOutputTimers[pid];
    outEl.style.display = 'none'; btn.innerText = 'Ver saída';
    return;
  }
  outEl.style.display = 'block'; btn.innerText = 'Ocultar saída';
  const poll = async () => {
    const res = await window.electronAPI.readProcessOutput(pid);
    if (res && res.success) {
      const txt = [(res.stdout || ''), (res.stderr || '')].filter(x => x.trim()).join('\n');
      const atBottom = outEl.scrollHeight - outEl.scrollTop - outEl.clientHeight < 30;
      outEl.innerText = txt || '(sem saída ainda)';
      if (atBottom) outEl.scrollTop = outEl.scrollHeight;
    } else {
      outEl.innerText = (res && res.error) || 'processo não encontrado';
    }
  };
  await poll();
  procOutputTimers[pid] = setInterval(poll, 1000); // acompanha a saída em tempo real
}

async function stopProc(pid) {
  if (procOutputTimers[pid]) { clearInterval(procOutputTimers[pid]); delete procOutputTimers[pid]; }
  await window.electronAPI.stopProcess(pid);
  await refreshProcesses();
}

function openProcessesModal() {
  openDialog('processes-modal');
  refreshProcesses();
}

function closeProcessesModal() {
  closeDialog('processes-modal');
  for (const pid in procOutputTimers) { clearInterval(procOutputTimers[pid]); delete procOutputTimers[pid]; }
}

// "Grudar no fim": só acompanha o final se o usuário já estiver perto do fim.
// Se ele rolar para cima (para ler), paramos de puxar — mesmo durante o streaming.
let stickToBottom = true;
function scrollChat() {
  if (!stickToBottom) { el('btn-chat-bottom').hidden = false; return; }
  const cb = el('chat-box');
  cb.scrollTop = cb.scrollHeight;
  el('btn-chat-bottom').hidden = true;
  agendaPedidoTopo();
}
// Numa resposta longa o pedido que a originou sobe e some, e para relê-lo era preciso caçá-lo
// rolando. A barra mostra o pedido do trecho que está na tela e leva até ele.
let pedidoNoTopo: HTMLElement | null = null;
function atualizaPedidoTopo() {
  const chatBox = el('chat-box'), btn = el('pedido-topo-btn');
  const topo = chatBox.getBoundingClientRect().top + 12;
  let atual: HTMLElement | null = null;
  for (const m of chatBox.querySelectorAll<HTMLElement>('.message.user')) {
    if (m.getBoundingClientRect().top < topo) atual = m; else break;
  }
  // ainda visível: a barra só repetiria o que está à vista
  if (!atual || atual.getBoundingClientRect().bottom > topo + 24) { btn.hidden = true; pedidoNoTopo = null; return; }
  const texto = (q('.user-message-text', atual)?.textContent ||
    [...atual.querySelectorAll('.msg-attach-name')].map(n => n.textContent).join(', ')).replace(/\s+/g, ' ').trim();
  pedidoNoTopo = atual;
  el('pedido-topo-texto').textContent = texto || '(pedido sem texto)';
  btn.title = texto.slice(0, 400) + (texto.length > 400 ? '…' : '') + '\n\nClique para ir até o pedido';
  btn.hidden = false;
}
// Um cálculo por rajada de rolagem. setTimeout e não requestAnimationFrame: com a janela
// oculta (teste, app minimizado) o quadro não vem e a barra ficava parada no estado antigo.
let pedidoAgendado: ReturnType<typeof setTimeout> | 0 = 0;
function agendaPedidoTopo() {
  if (!pedidoAgendado) pedidoAgendado = setTimeout(() => { pedidoAgendado = 0; atualizaPedidoTopo(); }, 60);
}

// Força ir ao fim e reativa o acompanhamento (ex.: ao enviar mensagem ou trocar de chat)
function forceScrollBottom() {
  stickToBottom = true;
  const cb = el('chat-box');
  if (cb) cb.scrollTop = cb.scrollHeight;
  el('btn-chat-bottom').hidden = true;
  agendaPedidoTopo();
}

// Imagem entra no DOM com altura ZERO e só empurra o conteúdo quando termina de carregar
// — depois do scrollChat() que rodou ao inseri-la. Sem reagir ao load, o acompanhamento
// do fim fica preso na imagem e não segue mais a conversa.
function seguirAposCarregarImagens(raiz) {
  if (!raiz) return;
  for (const img of raiz.querySelectorAll('img')) {
    if (img.dataset.rolagemLigada) continue;
    img.dataset.rolagemLigada = '1';
    if (img.complete) continue; // já carregada: o layout não vai mais mudar
    img.addEventListener('load', scrollChat, { once: true });
    img.addEventListener('error', scrollChat, { once: true });
  }
}

// Atualiza o título da janela: "Pofu Code Studio — <status>" (ou só o nome quando ocioso)
let ultimoTitulo = '';
function setAppTitle(status) {
  const title = status ? `${APP_NAME} — ${status}` : APP_NAME;
  // O streaming chama isto a CADA token. Sem esta guarda, cada token virava um send de
  // IPC e uma chamada nativa win.setTitle no processo main — dezenas de milhares delas
  // num raciocínio longo, enfileiradas mais rápido do que o main conseguia drenar.
  if (title === ultimoTitulo) return;
  ultimoTitulo = title;
  document.title = title;
  if (window.electronAPI && window.electronAPI.setTitle) window.electronAPI.setTitle(title);
}

// --------------------------------------------------------------------------
//  Persistência (via IPC para o diretório de dados do usuário)
// --------------------------------------------------------------------------
// Retrato do que está NO DISCO. Comparar o formulário com state.settings não serviria:
// escolher outro modelo no <select> já mexe em state.settings na hora, e a troca ainda por
// gravar apareceria como salva.
let settingsSalvas: Partial<Settings> = {};

async function persist() {
  rememberProvider(state.settings);
  const saved = await window.electronAPI.saveStore({
    chats: state.chats,
    activeChatId: state.activeChatId,
    settings: state.settings,
    recentPaths: state.recentPaths
  });
  if (!saved.success) throw new Error(saved.error || 'Não foi possível salvar as configurações.');
  settingsSalvas = { ...state.settings };
  atualizaEstadoSalvamento();
}

// O controle de raciocínio era um liga/desliga (noThink) e virou um nível. Quem já tinha
// desligado precisa continuar desligado depois de atualizar, senão o modelo volta a
// pensar sozinho e o usuário não faz ideia do porquê.
// Faixa aceita de cada número. O store é um JSON no disco: uma versão mais nova, uma
// edição à mão ou um campo que mudou de significado deixam ali valores que o app não
// aguenta (maxTokens negativo, temperatura 50), e o sintoma só apareceria na primeira
// requisição — longe demais da causa para o usuário ligar uma coisa à outra.
const LIMITES_SETTINGS = {
  // historyCap aceita 0 porque 0 é "sem teto" — é o valor de fábrica, não um erro.
  temperature: [0, 2], topP: [0, 1], maxTokens: [256, 1000000], cmdTimeout: [1, 3600],
  historyCap: [0, 10000000]
};

function migraSettings(salvas) {
  const s = { ...DEFAULT_SETTINGS, ...(salvas || {}) };
  if (salvas && salvas.thinkLevel === undefined && salvas.noThink) s.thinkLevel = 'desligado';

  // A barra no fim faria o endpoint virar ".../v1//models" e a raiz do /props sair errada.
  s.apiUrl = String(s.apiUrl || '').trim().replace(/\/+$/, '') || DEFAULT_SETTINGS.apiUrl;
  s.computerUse = s.computerUse === true;
  s.freeDirEnabled = s.freeDirEnabled !== false;
  s.freeDir = String(s.freeDir || '').trim();
  s.model = String(s.model || '');
  s.apiKey = String(s.apiKey || '');
  for (const chave of Object.keys(LIMITES_SETTINGS)) {
    const [min, max] = LIMITES_SETTINGS[chave];
    const num = Number(s[chave]);
    s[chave] = Number.isFinite(num) ? Math.min(Math.max(num, min), max) : DEFAULT_SETTINGS[chave];
  }
  // Nível salvo por uma versão que tinha outros níveis não existe mais no THINK_LEVELS,
  // e o menu ficaria sem nenhum item marcado.
  if (!THINK_LEVELS[s.thinkLevel]) s.thinkLevel = DEFAULT_SETTINGS.thinkLevel;
  if (s.execMode !== 'manual' && s.execMode !== 'auto') s.execMode = DEFAULT_SETTINGS.execMode;
  s.customPrompt = String(s.customPrompt || '');
  if (s.promptMode !== 'append' && s.promptMode !== 'replace') s.promptMode = DEFAULT_SETTINGS.promptMode;
  if (!['dark', 'light', 'system'].includes(s.theme)) s.theme = DEFAULT_SETTINGS.theme;
  // Skill sem conteúdo (store editado à mão, importação interrompida) entraria no prompt
  // como um cabeçalho solto, que só confunde o modelo.
  s.skills = (Array.isArray(s.skills) ? s.skills : [])
    .filter(k => k && k.content)
    .map(k => ({
      id: String(k.id || 'skill_' + Math.random().toString(36).slice(2)),
      name: String(k.name || k.arquivo || 'skill'),
      description: String(k.description || ''),
      content: String(k.content).slice(0, SKILL_MAX_CHARS),
      arquivo: String(k.arquivo || ''),
      ativa: k.ativa !== false
    }));
  migrateProviders(s);
  return s;
}

async function loadPersisted() {
  const data = await window.electronAPI.loadStore();
  state.recentPaths = Array.isArray(data && data.recentPaths) ? data.recentPaths : [];
  if (data && data.chats && Object.keys(data.chats).length > 0) {
    state.chats = data.chats;
    state.activeChatId = data.activeChatId && data.chats[data.activeChatId]
      ? data.activeChatId
      : Object.keys(data.chats)[0];
    state.settings = migraSettings(data.settings);
    for (const chat of Object.values(state.chats)) reparaChamadasSemResposta(chat);
    // Store antigo não tem recentPaths: semeia com as pastas que os chats já usam, senão
    // o menu de troca rápida nasceria vazio para quem já tem projetos abertos.
    if (!state.recentPaths.length) {
      for (const chat of Object.values(state.chats)) {
        if (chat.path && !state.recentPaths.includes(chat.path)) state.recentPaths.push(chat.path);
      }
      state.recentPaths = state.recentPaths.slice(0, MAX_RECENT_PATHS);
    }
  } else {
    state.settings = migraSettings(data && data.settings);
    createChat('Chat Inicial');
  }
  // Referência inicial do "salvo": sem ela o primeiro atualizaEstadoSalvamento acharia
  // que TODOS os campos estão pendentes.
  settingsSalvas = { ...state.settings };
}

// --------------------------------------------------------------------------
//  Gerenciamento de Chats
// --------------------------------------------------------------------------
const rascunhos = new Map<string, { text: string, attachments: Attachment[], queue: typeof filaMensagens }>();

function guardarRascunho() {
  if (!state.activeChatId) return;
  rascunhos.set(state.activeChatId, { text: el('user-input').value, attachments: pendingAttachments, queue: filaMensagens });
}

function restaurarRascunho(id: string) {
  const draft = rascunhos.get(id);
  el('user-input').value = draft?.text || '';
  pendingAttachments = draft?.attachments || [];
  filaMensagens = draft?.queue || [];
  renderAttachments();
  renderFila();
  el('user-input').dispatchEvent(new Event('input', { bubbles: true }));
}

function resetConversationContext() {
  mentionFiles = []; mentionFilesFor = null;
  closeMention();
  arquivosLidos = new Map();
  leiturasEntregues = new Map();
  ultimaPoda = 0;
  avisouPoda = false;
  ultimasImagens = 0;
  state.usage.lastTotal = 0;
  const messages = activeChat()?.messages || [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant' && messages[i].stats) {
      state.usage.lastTotal = messages[i].stats.total || 0;
      break;
    }
  }
  renderUsage();
}

function createChat(name) {
  if (isRunning) return null;
  const path = activeChat()?.path || '';
  guardarRascunho();
  const id = 'chat_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  state.chats[id] = { id, name: name || 'Novo Chat', path, messages: [] };
  state.activeChatId = id;
  resetConversationContext();
  restaurarRascunho(id);
  return id;
}

function chatIntocado(id: string) {
  const chat = state.chats[id];
  if (!chat || chat.messages.length) return false;
  const r = id === state.activeChatId
    ? { text: el('user-input').value, attachments: pendingAttachments, queue: filaMensagens }
    : rascunhos.get(id);
  return !r || (!String(r.text || '').trim() && !r.attachments?.length && !r.queue?.length);
}

// Cada clique em "Novo chat" criava uma conversa vazia, e cliques seguidos enchiam a lista.
// Conversa sem mensagem e sem rascunho já É um chat novo: fica nela, ou vai para a do
// mesmo projeto que estiver assim.
function abreNovoChat(): string | null {
  if (isRunning) return null;
  if (chatIntocado(state.activeChatId)) return state.activeChatId;
  const path = activeChat()?.path || '';
  const livre = Object.keys(state.chats).find(id => (state.chats[id].path || '') === path && chatIntocado(id));
  if (livre) { switchChat(livre); return livre; }
  const id = createChat('Novo Chat');
  renderChatList();
  renderActiveChat();
  persist();
  return id;
}

function activeChat() {
  return state.chats[state.activeChatId];
}

// A ordem da lista É a ordem das chaves de `state.chats` (é assim que o store a guarda em
// disco), então mover um chat é remontar o objeto na ordem nova.
function moveChat(id: string, destino: number) {
  const ids = Object.keys(state.chats);
  const de = ids.indexOf(id);
  const para = Math.max(0, Math.min(ids.length - 1, destino));
  if (de < 0 || de === para) return;
  ids.splice(para, 0, ...ids.splice(de, 1));
  state.chats = Object.fromEntries(ids.map(k => [k, state.chats[k]]));
  renderChatList();
  persist();
  q<HTMLElement>(`.chat-item[data-chat-id="${CSS.escape(id)}"]`, el('chat-list-container'))?.scrollIntoView({ block: 'nearest' });
}

let filtroChats = '';
const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function renderChatList() {
  const container = el('chat-list-container');
  container.innerHTML = '';
  const ordem = Object.keys(state.chats);
  let visiveis = 0;

  ordem.forEach((id, pos) => {
    const chat = state.chats[id];
    const item = document.createElement('div');
    item.className = `chat-item ${id === state.activeChatId ? 'active' : ''}`;
    item.dataset.chatId = id;
    // Escondido em vez de pulado: o índice de cada item continua sendo a posição na ordem
    // completa, que é o que o moveChat e o arrastar usam.
    item.hidden = !!filtroChats && !semAcento(chat.name).includes(filtroChats);
    if (!item.hidden) visiveis++;
    item.draggable = true;
    item.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-pofu-chat', id);
      e.dataTransfer.effectAllowed = 'move';
      item.classList.add('arrastando');
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('arrastando');
      for (const c of container.querySelectorAll('.drop-antes, .drop-depois')) c.classList.remove('drop-antes', 'drop-depois');
    });
    const metade = (e: DragEvent) => e.clientY > item.getBoundingClientRect().top + item.offsetHeight / 2;
    item.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('application/x-pofu-chat')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const depois = metade(e);
      item.classList.toggle('drop-depois', depois);
      item.classList.toggle('drop-antes', !depois);
    });
    item.addEventListener('dragleave', () => item.classList.remove('drop-antes', 'drop-depois'));
    item.addEventListener('drop', (e) => {
      const origem = e.dataTransfer.getData('application/x-pofu-chat');
      item.classList.remove('drop-antes', 'drop-depois');
      if (!origem || origem === id) return;
      e.preventDefault();
      const de = ordem.indexOf(origem);
      // Tirar o item de cima desloca em uma posição tudo o que vem depois dele.
      let para = pos + (metade(e) ? 1 : 0);
      if (de < para) para--;
      moveChat(origem, para);
    });
    item.addEventListener('keydown', (e) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      moveChat(id, pos + (e.key === 'ArrowUp' ? -1 : 1));
      q<HTMLElement>(`.chat-item[data-chat-id="${CSS.escape(id)}"] .chat-name`, container)?.focus();
    });

    const nameSpan = document.createElement('button');
    nameSpan.type = 'button';
    nameSpan.className = 'chat-name';
    nameSpan.innerText = chat.name;
    nameSpan.title = 'Duplo clique para renomear';
    nameSpan.addEventListener('dblclick', (e) => { e.stopPropagation(); beginRenameChat(id, nameSpan); });
    item.appendChild(nameSpan);

    const actions = document.createElement('div');
    actions.className = 'chat-item-actions';

    const rename = document.createElement('button');
    rename.type = 'button';
    rename.className = 'chat-action';
    rename.title = 'Renomear chat';
    rename.innerHTML = iconeSvg('pencil', 13);
    rename.addEventListener('click', (e) => { e.stopPropagation(); beginRenameChat(id, nameSpan); });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'chat-action chat-delete';
    del.title = 'Apagar chat';
    del.innerHTML = iconeSvg('trash', 14);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      confirmaApagarChat(id);
    });

    const mais = document.createElement('button');
    mais.type = 'button';
    mais.className = 'chat-action chat-more';
    mais.title = 'Mais ações';
    mais.setAttribute('aria-label', `Mais ações de ${chat.name}`);
    mais.setAttribute('aria-haspopup', 'menu');
    mais.innerHTML = iconeSvg('more', 15);
    mais.addEventListener('click', (e) => { e.stopPropagation(); abreMenuChat(id, mais); });
    actions.append(rename, del, mais);
    item.appendChild(actions);

    item.addEventListener('contextmenu', (e) => { e.preventDefault(); abreMenuChat(id, mais, { x: e.clientX, y: e.clientY }); });
    item.addEventListener('click', () => { if (id !== state.activeChatId) switchChat(id); });
    container.appendChild(item);
  });
  if (filtroChats && !visiveis) {
    const vazio = document.createElement('p');
    vazio.className = 'chat-list-vazio';
    vazio.textContent = 'Nenhuma conversa com esse nome.';
    container.appendChild(vazio);
  }
  updateChatNavigation();
}

function abreMenuChat(id: string, origem: HTMLElement, ponto?: { x: number, y: number }) {
  const ordem = Object.keys(state.chats);
  const pos = ordem.indexOf(id);
  if (pos < 0) return;
  const linha = () => q<HTMLElement>(`.chat-item[data-chat-id="${CSS.escape(id)}"] .chat-name`, el('chat-list-container'));
  abreMenu([
    { rotulo: 'Renomear', icone: 'pencil', acao: () => { const nome = linha(); if (nome) beginRenameChat(id, nome); } },
    { rotulo: 'Mover para cima', icone: 'arrow-up', atalho: 'Alt+↑', classe: 'chat-move', titulo: 'Mover para cima (Alt+↑ · ou arraste)', desligado: pos === 0, acao: () => moveChat(id, pos - 1) },
    { rotulo: 'Mover para baixo', icone: 'arrow-down', atalho: 'Alt+↓', classe: 'chat-move', titulo: 'Mover para baixo (Alt+↓ · ou arraste)', desligado: pos === ordem.length - 1, acao: () => moveChat(id, pos + 1) },
    'sep',
    { rotulo: 'Apagar', icone: 'trash', perigo: true, desligado: isRunning, acao: () => confirmaApagarChat(id) },
  ], origem, ponto, origem.closest<HTMLElement>('.chat-item'));
}

type ItemMenu = 'sep' | { rotulo: string, icone: string, acao: () => void, atalho?: string, titulo?: string, classe?: string, perigo?: boolean, desligado?: boolean };
let fechaMenuAberto: (() => void) | null = null;
let menuFechadoPor: { origem: HTMLElement, quando: number } | null = null;
// Um menu por vez; fecha com Esc, clique fora, rolagem, janela redimensionada ou sem foco, e
// devolve o foco a quem abriu.
function abreMenu(itens: ItemMenu[], origem: HTMLElement, ponto?: { x: number, y: number }, dono?: HTMLElement | null) {
  fechaMenuAberto?.();
  // O pointerdown no ⋯ fecha o menu antes do click chegar; sem isto o click o reabriria.
  if (!ponto && menuFechadoPor?.origem === origem && performance.now() - menuFechadoPor.quando < 400) return;
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.id = 'ctx-menu';
  menu.setAttribute('role', 'menu');
  const fecha = (devolveFoco = true) => {
    if (fechaMenuAberto !== fecha) return;
    fechaMenuAberto = null;
    menu.remove();
    dono?.classList.remove('menu-aberto');
    document.removeEventListener('pointerdown', fora, true);
    document.removeEventListener('keydown', teclas, true);
    document.removeEventListener('scroll', rolou, true);
    window.removeEventListener('resize', semFoco);
    window.removeEventListener('blur', semFoco);
    if (devolveFoco && origem.isConnected) origem.focus();
  };
  const fora = (e: PointerEvent) => {
    if (menu.contains(e.target as Node)) return;
    if (origem.contains(e.target as Node)) menuFechadoPor = { origem, quando: performance.now() };
    fecha(false);
  };
  const semFoco = () => fecha(false);
  // Só a rolagem que leva o botão embora fecha: o chat rola sozinho enquanto o modelo responde.
  const rolou = (e: Event) => { if (e.target === document || (e.target as Node).contains?.(origem)) fecha(false); };
  const teclas = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecha(); return; }
    if (e.key === 'Tab') { fecha(false); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault(); e.stopPropagation();
    const ativos = [...menu.querySelectorAll<HTMLButtonElement>('.ctx-item:not(:disabled)')];
    if (!ativos.length) return;
    const i = ativos.indexOf(document.activeElement as HTMLButtonElement);
    const prox = e.key === 'Home' ? 0 : e.key === 'End' ? ativos.length - 1
      : e.key === 'ArrowDown' ? (i + 1) % ativos.length : (i <= 0 ? ativos.length - 1 : i - 1);
    ativos[prox].focus();
  };
  for (const it of itens) {
    if (it === 'sep') {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      sep.setAttribute('role', 'separator');
      menu.appendChild(sep);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.className = 'ctx-item' + (it.perigo ? ' perigo' : '') + (it.classe ? ' ' + it.classe : '');
    if (it.titulo) b.title = it.titulo;
    b.disabled = !!it.desligado;
    b.innerHTML = iconeSvg(it.icone, 15);
    const rotulo = document.createElement('span');
    rotulo.textContent = it.rotulo;
    b.appendChild(rotulo);
    if (it.atalho) { const k = document.createElement('small'); k.textContent = it.atalho; b.appendChild(k); }
    b.addEventListener('click', (e) => { e.stopPropagation(); fecha(false); it.acao(); });
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  // Antes de medir: o ⋯ só existe na tela com a linha em hover ou com o menu aberto.
  dono?.classList.add('menu-aberto');
  const r = origem.getBoundingClientRect();
  const largura = menu.offsetWidth, altura = menu.offsetHeight;
  let x = ponto ? ponto.x : r.left, y = ponto ? ponto.y : r.bottom + 4;
  if (y + altura > innerHeight - 8) y = (ponto ? ponto.y : r.top - 4) - altura;
  menu.style.left = Math.round(Math.min(Math.max(8, x), innerWidth - largura - 8)) + 'px';
  menu.style.top = Math.round(Math.max(8, y)) + 'px';
  fechaMenuAberto = fecha;
  document.addEventListener('pointerdown', fora, true);
  document.addEventListener('keydown', teclas, true);
  document.addEventListener('scroll', rolou, true);
  window.addEventListener('resize', semFoco);
  window.addEventListener('blur', semFoco);
  menu.querySelector<HTMLButtonElement>('.ctx-item:not(:disabled)')?.focus();
}

function updateChatNavigation() {
  const reason = 'Aguarde a resposta ou use Parar.';
  const newChat = q<HTMLButtonElement>('.btn-new-chat');
  newChat.disabled = isRunning;
  newChat.title = isRunning ? reason : 'Nova conversa no mesmo projeto';
  el('btn-select-folder').disabled = isRunning;
  el('btn-select-folder').title = isRunning ? reason : 'Escolher projeto';
  if (isRunning) el('folder-menu').hidden = true;
  for (const item of el('chat-list-container').querySelectorAll<HTMLElement>('.chat-item')) {
    const name = q<HTMLButtonElement>('.chat-name', item);
    if (name) {
      name.disabled = isRunning;
      name.title = isRunning ? reason : 'Abrir conversa · duplo clique para renomear';
    }
    q<HTMLButtonElement>('.chat-delete', item).disabled = isRunning;
    item.classList.toggle('navigation-locked', isRunning);
  }
}

// Renomeia um chat com edição inline no próprio item da lista
function beginRenameChat(id, nameSpan) {
  const chat = state.chats[id];
  if (!chat) return;
  const input = document.createElement('input');
  input.className = 'chat-rename-input';
  input.value = chat.name;
  // Item arrastável não deixa selecionar texto com o mouse dentro do campo.
  const item = nameSpan.closest('.chat-item');
  if (item) item.draggable = false;
  nameSpan.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    if (save) {
      const v = input.value.trim();
      if (v) { chat.name = v; persist(); }
    }
    renderChatList();
    if (id === state.activeChatId) el('active-chat-title').innerText = state.chats[id].name;
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

// Renomeia o chat ativo pelo título do cabeçalho (duplo clique)
function renameActiveChat() {
  const titleEl = el('active-chat-title');
  const chat = activeChat();
  if (!chat || titleEl.querySelector('input')) return;
  const input = document.createElement('input');
  input.className = 'chat-rename-input header-rename';
  input.value = chat.name;
  titleEl.innerHTML = '';
  titleEl.appendChild(input);
  input.focus();
  input.select();
  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    if (save) { const v = input.value.trim(); if (v) { chat.name = v; persist(); } }
    titleEl.innerText = chat.name;
    renderChatList();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

function switchChat(id) {
  if (isRunning || !state.chats[id]) return;
  guardarRascunho();
  state.activeChatId = id;
  resetConversationContext();
  restaurarRascunho(id);
  renderChatList();
  renderActiveChat();
  persist();
}

// Apagar não tem desfazer e o × fica colado no nome: um clique errado levava a conversa inteira.
// O foco começa em Cancelar para um Enter distraído não confirmar.
function confirmaApagarChat(id: string) {
  const chat = state.chats[id];
  if (isRunning || !chat) return;
  const modal = el('delete-chat-modal'), cancelar = el('delete-chat-cancel'), apagar = el('delete-chat-confirm');
  const mensagens = chat.messages.filter(m => m.role === 'user' || m.role === 'assistant').length;
  el('delete-chat-sub').innerText = `O chat "${chat.name}"` +
    (mensagens ? ` e ${mensagens === 1 ? 'a única mensagem dele' : `as ${mensagens} mensagens dele`} serão apagados` : ' será apagado') +
    '. Não dá para desfazer.';
  const fecha = () => {
    modal.classList.remove('active');
    cancelar.removeEventListener('click', fecha); apagar.removeEventListener('click', confirma);
    modal.removeEventListener('click', foraDaCaixa); document.removeEventListener('keydown', tecla, true);
  };
  const confirma = () => { fecha(); deleteChat(id); };
  const foraDaCaixa = (e: Event) => { if (e.target === modal) fecha(); };
  const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecha(); } };
  cancelar.addEventListener('click', fecha); apagar.addEventListener('click', confirma);
  modal.addEventListener('click', foraDaCaixa); document.addEventListener('keydown', tecla, true);
  modal.classList.add('active');
  cancelar.focus();
}

function deleteChat(id) {
  if (isRunning || !state.chats[id]) return;
  const wasActive = state.activeChatId === id;
  const path = activeChat()?.path || '';
  delete state.chats[id];
  rascunhos.delete(id);
  if (wasActive) {
    state.activeChatId = null;
    const remaining = Object.keys(state.chats);
    if (remaining.length === 0) { createChat('Chat Inicial'); activeChat().path = path; }
    switchChat(remaining[0] || state.activeChatId);
  } else {
    renderChatList();
    persist();
  }
}

// Reconstrói a visualização do chat ativo a partir do histórico real de mensagens
async function renderActiveChat() {
  const chat = activeChat();
  el('active-chat-title').innerText = chat.name;
  mostraCaminhoAtivo(chat.path);

  const chatBox = el('chat-box');
  chatBox.innerHTML = '';
  el('pedido-topo-btn').hidden = true; pedidoNoTopo = null;
  stickToBottom = true; // ao (re)carregar/trocar de chat, começa acompanhando o fim

  // A montagem é síncrona e trava o renderer enquanto dura (medido: ~4s em 1733 mensagens),
  // então o aviso precisa ser PINTADO antes de ela começar — daí a espera de um quadro.
  // Sem isso o usuário encara a área do chat vazia achando que a conversa se perdeu.
  if (chat.messages.length > LIMIAR_CONVERSA_LONGA) {
    const aviso = document.createElement('div');
    aviso.className = 'montando-conversa';
    aviso.innerText = `Montando a conversa — ${chat.messages.length.toLocaleString('pt-BR')} mensagens…`;
    chatBox.appendChild(aviso);
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
    if (activeChat() !== chat) return; // trocaram de chat enquanto o quadro era pintado
    chatBox.innerHTML = '';
  }

  // Indexa os resultados de ferramenta por tool_call_id para parear com suas chamadas
  const toolResults = {};
  for (const m of chat.messages) {
    if (m.role === 'tool' && m.tool_call_id) toolResults[m.tool_call_id] = m;
  }

  for (let i = 0; i < chat.messages.length; i++) {
    const msg = chat.messages[i];
    if (msg.role === 'user' && msg.continuacao) {
      renderMarcadorContinuacao();
    } else if (msg.role === 'user') {
      renderUserMessage(msg.content, msg.attachments, i);
    } else if (msg.role === 'assistant') {
      if (msg.content) {
        const div = appendMessage(msg.content, 'agent', i);
        if (msg.stats) renderMsgStats(div, msg.stats);
      }
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
          const name = (tc.function && tc.function.name) || 'ferramenta';
          let args = {};
          try { args = JSON.parse((tc.function && tc.function.arguments) || '{}'); } catch (e) { args = {}; }
          const tr = tc.id != null ? toolResults[tc.id] : undefined;
          renderToolInvocation(name, args, tr ? tr.content : null,
            tr ? { image: tr.image, alteracao: tr.alteracao } : undefined);
        }
      }
    }
    // mensagens 'tool' são renderizadas junto com sua chamada (acima) — nada a fazer aqui
  }

  if (!isRunning && precisaContinuar(chat)) mostraBarraContinuar();
  updateInputState();
  atualizarBotaoCompactar();
}

const SEND_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';
const STOP_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';

// Qual desenho o botão está exibindo agora. updateInputState roda a cada tecla digitada
// (o botão alterna entre parar e enfileirar conforme o campo tem texto) e reescrever o
// innerHTML a cada letra descartaria e recriaria o SVG à toa.
let botaoAtual = '';

function updateWelcome() {
  const chat = activeChat();
  const empty = !!chat && !chat.messages.some(m => m.role === 'user' || m.role === 'assistant');
  el('chat-box').classList.toggle('is-empty', empty);
  if (!empty) { el('studio-welcome')?.remove(); return; }
  if (!el('studio-welcome')) {
    el('chat-box').prepend(el<HTMLTemplateElement>('welcome-template').content.cloneNode(true));
    el('welcome-folder').onclick = async () => defineWorkspace(await window.electronAPI.selectFolder());
    el('welcome-settings').onclick = () => el('btn-open-settings').click();
    for (const button of el('studio-welcome').querySelectorAll<HTMLButtonElement>('[data-prompt]')) {
      button.onclick = async () => {
        if (!activeChat().path) defineWorkspace(await window.electronAPI.selectFolder());
        if (!activeChat().path) return;
        el('user-input').value = button.dataset.prompt;
        el('user-input').dispatchEvent(new Event('input', { bubbles: true }));
        el('user-input').focus();
      };
    }
  }
  el('welcome-path').innerText = chat.path ? 'Projeto pronto para começar.' : 'Comece escolhendo uma pasta.';
  el('welcome-folder').innerText = chat.path ? 'Trocar projeto' : 'Abrir projeto';
}

let syncMentionHighlight = () => {};

function updateInputState() {
  syncMentionHighlight();
  updateWelcome();
  updateChatNavigation();
  el('studio-model').innerText = state.settings.model ? shortModelName(state.settings.model) : 'Configure seu modelo';
  const hasPath = !!(activeChat() && activeChat().path);
  const input = el('user-input');
  const btn = el('btn-send');
  const attach = el('btn-attach');
  const hint = q<HTMLElement>('.composer-footer .composer-hint');
  // O campo continua LIBERADO durante a geração: é o que permite escrever no meio da
  // resposta. O que muda é o destino do texto — vai para a fila, não para uma requisição
  // nova (ver enfileiraMensagem/drenaFila).
  input.disabled = false; // Comandos locais continuam acessíveis sem projeto.
  if (attach) attach.disabled = !hasPath;
  document.body.classList.toggle('agent-running', isRunning);
  el('active-provider').disabled = isRunning;

  const temTexto = !!(input.value.trim() || pendingAttachments.length);
  el('btn-stop').hidden = !isRunning || !temTexto;
  el('btn-stop').disabled = stopRequested;
  el('btn-stop').textContent = stopRequested ? 'Parando…' : 'Parar';
  // Rodando e sem nada escrito, o botão é PARAR; com texto no campo ele volta a enviar
  // (para a fila), senão não haveria como despachar a mensagem sem antes abortar a run.
  const modo = (isRunning && !temTexto) ? 'parar' : (isRunning ? 'fila' : 'enviar');
  if (modo !== botaoAtual) {
    botaoAtual = modo;
    btn.classList.toggle('is-stop', modo === 'parar');
    btn.innerHTML = modo === 'parar' ? STOP_SVG : SEND_SVG;
  }
  btn.disabled = (!hasPath && !input.value.startsWith('/') && modo !== 'parar') || (modo === 'parar' && stopRequested);
  btn.title = modo === 'parar' ? 'Parar geração'
    : modo === 'fila' ? 'Enviar para a fila — o agente lê na próxima etapa'
    : 'Enviar mensagem';
  btn.setAttribute('aria-label', btn.title);

  input.placeholder = !hasPath
    ? 'Digite / ou abra um projeto…'
    : isRunning
      ? 'Escreva para a próxima etapa…'
      : 'Peça uma alteração · / comandos · @ arquivos';

  if (hint) {
    hint.innerText = isRunning
      ? 'Enter põe na fila · Parar interrompe'
      : 'Enter envia · Shift+Enter nova linha · / comandos · @ arquivos';
  }
}

// --------------------------------------------------------------------------
//  Renderização de mensagens
// --------------------------------------------------------------------------
// Configura o marked uma vez (se disponível)
if (window.marked && window.marked.setOptions) {
  window.marked.setOptions({ gfm: true, breaks: true });
}

// Renderiza markdown com sanitização e realce de código dentro de um container
function renderMarkdownInto(container, text) {
  const hasLibs = window.marked && window.DOMPurify;
  if (!hasLibs) {
    container.innerText = text; // fallback seguro
    return;
  }
  const rawHtml = window.marked.parse(text);
  container.innerHTML = window.DOMPurify.sanitize(rawHtml);

  // Todo link do Markdown deve abrir no navegador padrão do sistema, nunca dentro do app.
  // target="_blank" faz o clique passar pelo setWindowOpenHandler do main.js (que abre
  // externamente e nega a navegação interna).
  container.querySelectorAll('a[href]').forEach(a => {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });

  seguirAposCarregarImagens(container); // imagem no Markdown da resposta também empurra o conteúdo

  // Realça e decora cada bloco de código
  container.querySelectorAll('pre > code').forEach(codeEl => {
    if (window.hljs) {
      try { window.hljs.highlightElement(codeEl); } catch (e) { /* ignora */ }
    }
    const pre = codeEl.parentElement;
    const lang = (codeEl.className.match(/language-(\w+)/) || [])[1]
      || (codeEl.className.match(/\blang-(\w+)/) || [])[1]
      || (window.hljs && codeEl.result && codeEl.result.language)
      || 'código';

    // Envolve em .code-block com cabeçalho e botão de copiar
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    const header = document.createElement('div');
    header.className = 'code-header';
    const langSpan = document.createElement('span');
    langSpan.innerText = lang;
    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.innerText = 'Copiar';
    copyBtn.addEventListener('click', () => {
      const done = () => {
        copyBtn.innerText = 'Copiado!';
        copyBtn.classList.add('copied');
        setTimeout(() => { copyBtn.innerText = 'Copiar'; copyBtn.classList.remove('copied'); }, 1500);
      };
      const text = codeEl.innerText;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    });
    header.appendChild(langSpan);
    header.appendChild(copyBtn);

    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(header);
    wrapper.appendChild(pre);
  });
}

function fallbackCopy(text, onDone) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); onDone && onDone(); } catch (e) { /* ignora */ }
  document.body.removeChild(ta);
}

function appendMessage(text, sender, index) {
  const chatBox = el('chat-box');
  el('studio-welcome')?.remove();
  chatBox.classList.remove('is-empty');
  const msgDiv = document.createElement('div');
  msgDiv.className = `message ${sender}`;
  if (sender === 'agent') {
    const body = document.createElement('div');
    body.className = 'md-body';
    renderMarkdownInto(body, text);
    msgDiv.appendChild(body);
    attachMsgAction(msgDiv, 'regenerate', index);
  } else {
    msgDiv.innerText = text; // mensagens do usuário sempre como texto puro
  }
  chatBox.appendChild(msgDiv);
  scrollChat();
  return msgDiv;
}

// Bolha do usuário, com chips de anexos (usada ao vivo e no reload do histórico)
function renderUserMessage(text, attachments, index) {
  const chatBox = el('chat-box');
  el('studio-welcome')?.remove();
  chatBox.classList.remove('is-empty');
  const msgDiv = document.createElement('div');
  msgDiv.className = 'message user';
  if (attachments && attachments.length) {
    const wrap = document.createElement('div');
    wrap.className = 'msg-attachments';
    attachments.forEach(a => {
      const chip = document.createElement('span');
      chip.className = 'msg-attach-chip' + (a.mention ? ' mention-chip' : '');
      if (a.thumb) {
        // Miniatura da imagem colada/anexada: aparece na bolha da mensagem.
        chip.classList.add('has-thumb');
        const im = document.createElement('img');
        im.className = 'msg-attach-thumb';
        im.src = a.thumb;
        im.alt = a.name;
        im.draggable = false;
        tornaImagemAbrivel(im, a);
        chip.appendChild(im);
        const nm = document.createElement('span');
        nm.className = 'msg-attach-name';
        nm.innerText = a.name;
        chip.appendChild(nm);
      } else {
        chip.innerHTML = iconeSvg(a.mention ? 'at-sign' : (a.binary ? 'file' : 'file-text'), 12);
        const nm = document.createElement('span');
        nm.className = 'msg-attach-name';
        nm.innerText = a.name;
        chip.appendChild(nm);
      }
      chip.title = a.name;
      wrap.appendChild(chip);
    });
    msgDiv.appendChild(wrap);
  }
  if (text) {
    const t = document.createElement('div');
    t.className = 'user-message-text';
    paintMentions(t, text);
    msgDiv.appendChild(t);
  }
  attachMsgAction(msgDiv, 'edit', index);
  chatBox.appendChild(msgDiv);
  scrollChat();
}

// Barra de ações da mensagem (aparece no hover): editar (usuário) / regenerar (agente)
function attachMsgAction(msgDiv, kind, index) {
  if (index == null) return;
  msgDiv.dataset.messageIndex = String(index);
  const bar = document.createElement('div');
  bar.className = 'msg-actions';
  const btn = document.createElement('button');
  btn.className = 'msg-action-btn';
  if (kind === 'edit') {
    btn.title = 'Editar e reenviar (descarta as respostas seguintes)';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg><span>Editar</span>';
    btn.addEventListener('click', () => editUserMessage(index));
  } else {
    btn.title = 'Regenerar resposta';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg><span>Regenerar</span>';
    btn.addEventListener('click', () => regenerateFromAssistant(index));
  }
  bar.appendChild(btn);
  msgDiv.appendChild(bar);
}

// As marcas de poda são ÍNDICES em chat.messages, então truncar o histórico tem de levá-las
// junto. Uma marca velha maior que o histórico novo fazia o `Math.min(marca, length)` da poda
// virar "compactar tudo": cada resultado de ferramenta chegava ao modelo já como aviso de
// compactado, ele pedia de volta com read_tool_result, recebia compactado de novo e acabava
// lendo arquivo pelo terminal (visto num chat de 1794 mensagens reeditado desde a primeira).
function truncaHistorico(chat, n) {
  chat.messages = chat.messages.slice(0, n);
  if ((chat.podaManualAte || 0) > n) chat.podaManualAte = n;
  if ((chat.podaAutoAte || 0) > n) chat.podaAutoAte = n;
  if ((chat.visaoDesde || 0) > n) chat.visaoDesde = n;
  if (chat.visaoFixa >= n) chat.visaoFixa = undefined;
}

// Reenvia a partir de uma mensagem do usuário: coloca no composer e trunca o histórico
function editUserMessage(index) {
  if (isRunning) return;
  const chat = activeChat();
  const msg = chat.messages[index];
  if (!msg || msg.role !== 'user') return;
  const input = el('user-input');
  input.value = msg.content || '';
  pendingAttachments = (msg.attachments || []).map(a => ({ ...a }));
  renderAttachments();
  truncaHistorico(chat, index); // remove esta solicitação e tudo depois
  chat.interrompido = false;    // a tarefa interrompida era a que está sendo reescrita
  renderActiveChat();
  persist();
  input.focus();
  input.dispatchEvent(new Event('input')); // recalcula a altura do textarea
}

// Regenera a resposta: descarta do 'assistant' clicado em diante e roda de novo
async function regenerateFromAssistant(index) {
  if (isRunning) return;
  const chat = activeChat();
  let userIdx = -1;
  for (let i = Math.min(index, chat.messages.length) - 1; i >= 0; i--) {
    if (chat.messages[i].role === 'user') { userIdx = i; break; }
  }
  if (userIdx === -1) return;
  truncaHistorico(chat, userIdx + 1); // mantém até a solicitação do usuário
  // O await não é decoração: numa conversa longa o render espera um quadro (ver
  // renderActiveChat) e limpa a caixa DEPOIS. Sem esperar, ele apagaria o indicador e o
  // texto que o runAgent já tivesse começado a escrever.
  await renderActiveChat();
  runAgent();
}

// No chat fica só o que é da CONVERSA (geração parada, resposta cortada, ação rejeitada):
// aviso de configuração, MCP ou atalho ia parar no meio do histórico e se acumulava ali.
function logSystem(text) {
  const chatBox = el('chat-box');
  const logDiv = document.createElement('div');
  logDiv.className = 'system-log';
  logDiv.textContent = text;
  chatBox.appendChild(logDiv);
  scrollChat();
}

// O 'system' segue o sistema pelo prefers-color-scheme, que no Electron obedece ao
// nativeTheme.themeSource: por isso o main recebe a escolha e o 'change' reaplica o tema.
const temaClaroDoSistema = matchMedia('(prefers-color-scheme: light)');
function aplicaTema() {
  const tema = state.settings.theme;
  const claro = tema === 'light' || (tema === 'system' && temaClaroDoSistema.matches);
  document.documentElement.dataset.theme = claro ? 'light' : 'dark';
  try { localStorage.setItem('pofu.tema', tema); } catch { /* armazenamento indisponível */ }
  const botao = el('btn-theme');
  if (botao) {
    poeIcone(botao, claro ? 'moon' : 'sun', 16);
    botao.title = claro ? 'Tema escuro' : 'Tema claro';
  }
  for (const b of document.querySelectorAll<HTMLElement>('[data-theme-opt]')) {
    const marcado = b.dataset.themeOpt === tema;
    b.classList.toggle('on', marcado);
    b.setAttribute('aria-checked', String(marcado));
  }
}
function escolheTema(tema: Tema) {
  state.settings.theme = tema;
  aplicaTema();
  void window.electronAPI.setTheme(tema);
  persist().catch(() => notifica('Não foi possível salvar o tema escolhido.', 'erro'));
}

type TomAviso = 'info' | 'ok' | 'erro';
// O mesmo texto repetido (MCP reconectando a cada "Salvar") renova o aviso em vez de empilhar.
function notifica(texto: string, tom: TomAviso = 'info') {
  const area = el('toast-area');
  if (!area) return;
  const fecha = (t: HTMLElement) => { t.classList.add('saindo'); setTimeout(() => t.remove(), 180); };
  let toast = [...area.querySelectorAll<HTMLElement>('.toast')].find(t => t.dataset.texto === texto && !t.classList.contains('saindo'));
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.dataset.texto = texto;
    toast.setAttribute('role', tom === 'erro' ? 'alert' : 'status');
    const icone = document.createElement('span'); icone.className = 'toast-icone';
    const corpo = document.createElement('span'); corpo.className = 'toast-texto'; corpo.textContent = texto;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'toast-fechar'; x.title = 'Fechar'; x.setAttribute('aria-label', 'Fechar aviso'); x.innerHTML = iconeSvg('close', 14);
    x.addEventListener('click', () => fecha(toast));
    toast.append(icone, corpo, x);
    area.appendChild(toast);
    const visiveis = area.querySelectorAll<HTMLElement>('.toast:not(.saindo)');
    if (visiveis.length > 4) fecha(visiveis[0]);
  }
  toast.dataset.tom = tom;
  poeIcone(q<HTMLElement>('.toast-icone', toast), tom === 'ok' ? 'circle-check' : tom === 'erro' ? 'alert' : 'info', 15);
  clearTimeout(Number(toast.dataset.timer));
  toast.dataset.timer = String(setTimeout(() => fecha(toast), tom === 'erro' ? 9000 : 4500));
}

function appendToolLog(text) {
  const chatBox = el('chat-box');
  const div = document.createElement('div');
  div.className = 'tool-log';
  div.innerText = text;
  chatBox.appendChild(div);
  scrollChat();
}

// ---- Cards de ferramenta (exibição amigável, sem JSON cru) ----
// `icon` é um nome de src/icons.ts; `tom` agrupa a cor do ícone pelo que a ação faz (ler,
// alterar, apagar, terminal, rede, agente, computador), que é o que o usuário bate o olho
// para conferir numa sequência longa de chamadas.
type MetaFerramenta = { icon: string; label: string; tom?: string };
const TOOL_META: Record<string, MetaFerramenta> = {
  delegate_tasks: { icon: 'bot', label: 'Subagentes', tom: 'agente' },
  list_files: { icon: 'folder', label: 'Listar arquivos', tom: 'leitura' },
  read_tool_result: { icon: 'layers', label: 'Continuar resultado', tom: 'leitura' },
  read_file: { icon: 'file-text', label: 'Ler arquivo', tom: 'leitura' },
  write_file: { icon: 'file-plus', label: 'Escrever arquivo', tom: 'escrita' },
  edit_file: { icon: 'pencil', label: 'Editar arquivo', tom: 'escrita' },
  search_files: { icon: 'text-search', label: 'Buscar no projeto', tom: 'leitura' },
  list_definitions: { icon: 'list-tree', label: 'Estrutura do código', tom: 'leitura' },
  create_directory: { icon: 'folder-plus', label: 'Criar pasta', tom: 'escrita' },
  delete_file: { icon: 'trash', label: 'Apagar arquivo', tom: 'perigo' },
  http_request: { icon: 'plug', label: 'Requisição HTTP', tom: 'rede' },
  capture_page: { icon: 'camera', label: 'Print da página', tom: 'rede' },
  view_image: { icon: 'image', label: 'Ver imagem', tom: 'leitura' },
  view_attachment: { icon: 'paperclip', label: 'Ver anexo', tom: 'leitura' },
  capture_screen: { icon: 'monitor', label: 'Ver tela do computador', tom: 'computador' },
  computer_action: { icon: 'pointer', label: 'Controlar computador', tom: 'computador' },
  execute_command: { icon: 'terminal', label: 'Terminal', tom: 'terminal' },
  read_process_output: { icon: 'square-terminal', label: 'Saída do processo', tom: 'terminal' },
  wait_for_process: { icon: 'hourglass', label: 'Aguardar processo', tom: 'terminal' },
  list_processes: { icon: 'activity', label: 'Processos', tom: 'terminal' },
  stop_process: { icon: 'circle-stop', label: 'Parar processo', tom: 'perigo' },
  ask_user: { icon: 'message-question', label: 'Pergunta', tom: 'agente' },
  web_search: { icon: 'search', label: 'Buscar na web', tom: 'rede' },
  fetch_url: { icon: 'globe', label: 'Ler página', tom: 'rede' },
  load_mcp_tools: { icon: 'puzzle', label: 'Carregar ferramentas MCP', tom: 'agente' }
};

function poeIconeDaFerramenta(alvo: HTMLElement, meta: MetaFerramenta) {
  poeIcone(alvo, meta.icon);
  if (meta.tom) alvo.dataset.tom = meta.tom; else delete alvo.dataset.tom;
}

// Resumo legível dos argumentos da chamada
function summarizeToolCall(name, args) {
  args = args || {};
  switch (name) {
    case 'delegate_tasks': return Array.isArray(args.tasks) ? `${args.tasks.length} análise${args.tasks.length === 1 ? '' : 's'} em paralelo` : '';
    case 'execute_command': return '$ ' + commandLabel(args);
    case 'read_file':
      return (args.filename || '') + (args.offset > 1 ? ` (a partir da linha ${args.offset})` : '');
    case 'write_file':
    case 'view_image':
    case 'delete_file': return args.filename || '';
    case 'view_attachment': return args.name || (args.index ? `${args.index}ª imagem mais recente` : 'Listar imagens anexadas');
    case 'capture_screen':
      if (args.window) return 'Janela: ' + args.window + (args.offscreen === true ? '   (fora da tela)' : args.offscreen === false ? '   (de volta à tela)' : '');
      return args.display_id ? 'Monitor ' + args.display_id : 'Monitor principal';
    case 'computer_action': {
      const labels = { click: 'Clique', double_click: 'Clique duplo', move: 'Mover ponteiro', scroll: 'Rolar', key: 'Atalho', type: 'Digitar' };
      const action = labels[args.action] || args.action;
      if (args.action === 'type') return action + ': ' + truncate(String(args.text || ''), 200);
      if (args.action === 'key') return action + ': ' + (args.keys || []).join(' + ');
      if (args.action === 'scroll') return action + ': ' + ({ up: 'para cima', down: 'para baixo', left: 'para a esquerda', right: 'para a direita' }[args.direction] || '') + ' · ' + (args.amount ?? 3);
      return action + ' em (' + args.x + ', ' + args.y + ')' + (args.button && args.button !== 'left' ? ' · ' + ({ right: 'botão direito', middle: 'botão do meio' }[args.button] || args.button) : '');
    }
    case 'edit_file': {
      // Mostra o trecho trocado, não o arquivo inteiro — é o que o usuário precisa
      // conferir para saber se a edição foi a esperada.
      const trocas = edicoesDaChamada(args) || [];
      const corte = (s) => {
        const t = String(s ?? '');
        const linhas = t.split('\n');
        return linhas.length > 6 ? linhas.slice(0, 6).join('\n') + '\n…' : t;
      };
      const alvo = (args.filename || '') + (args.replace_all ? '  (todas as ocorrências)' : '');
      return [alvo, ...trocas.filter(t => t?.old_text).map(t =>
        `− ${corte(t.old_text).replace(/\n/g, '\n− ')}\n+ ${corte(t.new_text).replace(/\n/g, '\n+ ')}`)].join('\n\n');
    }
    case 'ask_user': {
      const opcoes = normalizaOpcoes(args.options);
      return String(args.question || '') +
        (opcoes.length ? '\n' + opcoes.map(o => '• ' + o.label).join('\n') : '');
    }
    case 'list_definitions': return (args.path || './') + (args.pattern ? `   (${args.pattern})` : '');
    case 'search_files':
      return (args.query || '') + (args.file_pattern ? `   em ${args.file_pattern}` : '');
    case 'http_request': return `${(args.method || 'GET').toUpperCase()} ${args.url || ''}`;
    case 'capture_page': return (args.url || '') +
      (args.crop_selector ? `   recorte: ${args.crop_selector}` : '') +
      (args.full_page ? '   (página inteira)' : '') +
      (args.selector ? `   aguardando ${args.selector}` : '') +
      (Array.isArray(args.steps) && args.steps.length ? `   (${args.steps.length} passo${args.steps.length > 1 ? 's' : ''} de interação)` : '');
    case 'create_directory': return (args.dirname || '') + '/';
    case 'list_files': return args.subpath ? args.subpath + '/' : './';
    case 'read_process_output':
    case 'wait_for_process':
    case 'stop_process': return 'PID ' + (args.pid ?? '?');
    case 'list_processes': return '';
    case 'web_search': return args.query || '';
    case 'fetch_url': return args.url || '';
    case 'load_mcp_tools': return [Array.isArray(args.names) ? args.names.join(', ') : '', args.query ? `"${args.query}"` : ''].filter(Boolean).join(' · ');
    default: {
      const keys = Object.keys(args);
      return keys.map(k => `${k}: ${String(args[k]).slice(0, 60)}`).join('  ');
    }
  }
}

// Os `error`/`hint` que voltam de uma tool call são escritos em INGLÊS e endereçados ao
// MODELO: o `hint` é a instrução do próximo passo ("call read_file and try again"), não
// informação para quem está olhando a tela. Despejar esse bloco no card enchia a conversa
// de alerta vermelho em inglês — muitas vezes por uma trava que o próprio agente resolve
// na chamada seguinte. Aqui o erro vira UMA linha em pt-BR e o texto original segue
// íntegro para o modelo, que é quem precisa dele; o `hint` NUNCA aparece na tela.
// O prefixo escolhe o tom: '↷' é orientação (o agente se corrige e continua) e '⚠' é falha
// de verdade — é só o '⚠' que o fillToolResult pinta de vermelho.
// O card já mostra o arquivo na linha de argumentos, então a mensagem não repete o caminho.
const ERROS_NA_TELA: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^HTTP (401|403):/i, m => `⚠ O servidor recusou o acesso (HTTP ${m[1]}). Confira a chave e as permissões.`],
  [/^HTTP 404:/i, () => '⚠ Endereço ou modelo não encontrado. Confira a conexão.'],
  [/Subagent cancelled by the user/i, () => '↷ Análise interrompida pelo usuário.'],
  [/^Stopped by the user before this tool returned/i, () => '↷ Interrompida pelo Parar antes de terminar.'],
  [/^Not run: the user stopped the agent/i, () => '↷ Não executada: o agente foi parado antes.'],
  [/^MCP request "[^"]+" timed out after (\d+)s/i, m => `⚠ O servidor MCP não respondeu em ${m[1]} s. Se ele controla outro programa (como o Blender), confira se o programa está aberto e com o add-on ligado.`],
  [/^No result: the app closed or the run broke/i, () => '↷ Sem resultado: o app fechou ou a execução quebrou antes de a ferramenta voltar.'],
  [/did not produce a frame to capture|capture_page did not finish/i, () => '⚠ A página travou e a captura foi interrompida (algum script dela ficou preso).'],
  [/did not respond to text extraction/i, () => '⚠ A página travou antes de entregar o texto.'],
  [/Subagent turn limit reached/i, () => '↷ A análise chegou ao limite de etapas. Confira os resultados parciais.'],
  [/Subagent context limit reached/i, () => '↷ A análise ultrapassou o contexto. Peça uma tarefa menor.'],
  [/Subagent returned no text or tool calls|Subagent received no assistant message/i, () => '⚠ O subagente não enviou um resultado.'],
  [/Subagent response was cut off by the token limit/i, () => '⚠ O resultado do subagente foi cortado pelo limite de tokens.'],
  [/delegate_tasks requires between 1 and 3 tasks/i, () => '↷ A delegação precisa ter de uma a três tarefas.'],
  [/Open a project before delegating/i, () => '↷ Abra um projeto antes de criar subagentes.'],
  [/The user rejected this action/i, () => '↷ Ação recusada pelo usuário.'],
  [/Malformed tool call|must be a complete JSON object/i, () => '↷ A chamada veio incompleta e precisa ser corrigida pelo agente.'],
  [/Computer action cancelled/i, () => '↷ Ação interrompida pelo usuário.'],
  [/Computer (?:use|access) is disabled/i, () => '↷ Ative o controle do computador nas configurações.'],
  [/requires a vision model/i, () => '↷ Selecione um modelo com visão e ative o envio de prints.'],
  [/screenshot.*(expired|stale|invalid|not found|already used)|capture_screen.*first/i, () => '↷ A tela precisa ser capturada novamente antes desta ação.'],
  [/^No open window matches/i, () => '↷ Nenhuma janela aberta com esse nome; o agente vai procurar outra.'],
  [/^offscreen only moves windows of programs you started/i, () => '⚠ Só a janela de um programa aberto pelo agente pode sair da tela.'],
  [/point of the window is outside the visible screen/i, () => '↷ A janela está fora da tela; o agente precisa trazê-la de volta antes de clicar.'],
  [/The window moved or was resized/i, () => '↷ A janela mudou de lugar; o agente vai capturá-la de novo.'],
  [/The window is no longer open/i, () => '↷ A janela foi fechada.'],
  [/The window could not be captured/i, () => '⚠ Não foi possível capturar a janela (outra área de trabalho ou programa elevado).'],
  [/only supported on Windows|supported on Windows only/i, () => '↷ O controle de mouse e teclado está disponível no Windows.'],
  [/outside.*workspace|outside.*project|inside the active workspace/i, () => '↷ O arquivo precisa estar dentro do projeto.'],
  [/not a decodable image|did not decode as an image|could not be decoded as an image|Unsupported image format/i, () => '↷ O arquivo não pôde ser aberto como imagem.'],
  [/already exists and has not been read/i,
    () => '↷ O arquivo já existe e ainda não foi lido nesta conversa — o agente vai lê-lo antes de sobrescrever.'],
  [/has not been read in this conversation/i,
    () => '↷ O arquivo ainda não foi lido nesta conversa — o agente vai lê-lo antes de apagar.'],
  [/changed on disk after you last read it/i,
    () => '↷ O arquivo mudou em disco depois da última leitura — o agente vai relê-lo antes de sobrescrever.'],
  [/^Snippet not found/i, () => '↷ Trecho não encontrado — o agente vai reler o arquivo antes de tentar de novo.'],
  [/^The snippet appears (\d+) times/i,
    m => `↷ O trecho aparece ${m[1]} vezes no arquivo — o agente precisa de mais contexto para escolher.`],
  [/^old_text and new_text are identical/i, () => '↷ Nada a fazer: o trecho novo é igual ao antigo.'],
  [/^new_text is the same as old_text except/i, () => '↷ Edição sem mudança: o trecho novo só difere do antigo na quebra de linha do fim — nada foi gravado.'],
  [/^Empty old_text/i, () => '↷ Edição sem trecho de busca.'],
  [/^edits arrived as a string/i, () => '↷ Lote de edições chegou em texto que não é JSON válido — nada foi aplicado.'],
  [/^Empty query/i, () => '↷ Busca sem termo.'],
  [/^Loop detected: this exact edit_file was already applied/i, () => '↷ Edição já aplicada e desfeita várias vezes — recusada para o agente parar de alternar entre versões.'],
  [/^Loop detected/i, () => '↷ Mesma chamada, mesmo resultado, de novo — bloqueada para o agente mudar de abordagem.'],
  [/does not support this file type/i, () => '↷ Sem estrutura para esse tipo de arquivo — o agente vai ler o arquivo.'],
  [/^Path not found/i, () => '⚠ Caminho não encontrado.'],
  [/^No attached image/i, () => '↷ Nenhuma imagem anexada com esse nome nesta conversa — o agente recebeu a lista das que existem.'],
  [/^The attached image ".*" is no longer available/i, () => '⚠ A imagem anexada não está mais no disco (saiu na limpeza automática).'],
  [/^WARNING: the file had (\d+) lines and now has (\d+)/i,
    m => `⚠ O arquivo tinha ${m[1]} linhas e agora tem ${m[2]} — confira se a redução foi intencional.`],
  [/^File not found/i, () => '⚠ Arquivo não encontrado.'],
  [/is a directory/i, () => '⚠ Isso é uma pasta, não um arquivo.'],
  [/^File too large \(([^)]+)\)/i, m => `⚠ Arquivo grande demais (${m[1]}).`],
  [/^Binary file \((\d+) bytes\)/i, m => `⚠ Arquivo binário (${fmtSize(Number(m[1]))}) — não tem texto legível.`],
  [/^The file has (\d+) line\(s\); offset (\d+) is past the end/i,
    m => `⚠ O arquivo tem ${m[1]} linha(s): a linha ${m[2]} passa do fim.`],
  [/^(char_offset|offset|limit) must be/i, () => '↷ Ajustando o intervalo da leitura.'],
  [/^Result unavailable|^Original output is no longer/i, () => '↷ O resultado não está mais disponível nesta conversa.'],
  [/^Unknown managed process/i, () => '⚠ Esse processo não pertence à sessão.'],
  [/^Tool output exceeds/i, () => '↷ A saída excede o limite de memória; refine a solicitação.'],
  [/^Could not write to .+?: (.+)$/i, m => `⚠ Não consegui gravar no arquivo: ${m[1]}`],
  [/^Invalid regex: (.+)$/i, m => `⚠ Expressão de busca inválida: ${m[1]}`],
  [/^No background process with PID (\d+)/i, m => `⚠ Nenhum processo em segundo plano com o PID ${m[1]}.`],
  [/^No search provider returned a useful result/i, () => '⚠ Nenhum buscador devolveu resultado útil.'],
  [/^The capture came out empty/i, () => '⚠ A captura saiu em branco — a página não chegou a renderizar.'],
  [/^The page returned no readable text/i, () => '⚠ A página não devolveu texto legível.'],
  [/^Process exited with code (\d+)/i, m => `⚠ O processo terminou com código ${m[1]}.`],
  // Os dois últimos não são ancorados: chegam como mensagem de exceção do Node, com prefixo
  // variável. Por isso ficam no fim — a busca para no primeiro padrão que casa.
  [/ECONNREFUSED|connection refused/i, () => '⚠ Nada está escutando nesse endereço/porta.'],
  // Códigos do Chromium, que aparecem no capture_page. O -2 é o caso comum de o agente
  // tirar o print antes de o servidor que ele mesmo subiu terminar de abrir a porta.
  [/ERR_CONNECTION_REFUSED|ERR_FAILED/i, () => '⚠ A página não carregou — nada respondeu nesse endereço (o servidor pode ainda não estar de pé).'],
  [/ERR_NAME_NOT_RESOLVED/i, () => '⚠ Endereço não encontrado (falha de DNS).'],
  [/ERR_TIMED_OUT|ERR_ABORTED/i, () => '⚠ O carregamento da página expirou ou foi interrompido.'],
  [/timed out|TimeoutError/i, () => '⚠ A requisição estourou o tempo de espera.']
];

// Uma linha, em pt-BR, para o card — nunca o `hint`.
function erroParaTela(erro): string {
  // Num lote do edit_file o erro vem prefixado com a posição ("edits[2]: ..."); a tabela
  // casa a mensagem, e o número volta na frente da tradução.
  const bruto = String(erro == null ? '' : erro).trim();
  const lote = bruto.match(/^edits\[(\d+)\]: /);
  const texto = lote ? bruto.slice(lote[0].length) : bruto;
  if (!texto) return '⚠ A ferramenta falhou sem dizer o motivo.';
  if (lote) return erroParaTela(texto).replace(/^(\S+) /, `$1 Edição ${Number(lote[1]) + 1} do lote: `);
  for (const [padrao, traduz] of ERROS_NA_TELA) {
    const m = texto.match(padrao);
    if (m) return traduz(m);
  }
  // Sem tradução (exceção do Node, erro de um servidor remoto): mostra o texto cru, que é
  // melhor do que esconder a falha — mas ainda sem o hint, que só interessa ao modelo.
  return `⚠ ${texto}`;
}

// Resumo legível do resultado (a maioria vem como JSON string)
function summarizeToolResult(name, resultStr) {
  if (resultStr == null) return '';
  if (name === 'read_file') {
    // Falha de leitura vem como JSON; sem isto ela seria contada como "1 linha lida"
    if (resultStr.startsWith('{')) {
      try {
        const erro = JSON.parse(resultStr);
        if (erro && erro.error) return erroParaTela(erro.error) +
          (Array.isArray(erro.did_you_mean) && erro.did_you_mean.length ? `\nTalvez: ${erro.did_you_mean.join(', ')}` : '');
        if (erro && erro.unchanged) return '↷ Sem mudanças desde a última leitura — o agente reaproveita o que já leu.';
      } catch (e) { /* não era JSON: segue como conteúdo do arquivo */ }
    }
    if (/^\[File ".*?" is large:/.test(resultStr)) return '↷ Arquivo grande: o agente recebeu a estrutura e vai ler só o trecho de que precisa.';
    const m = resultStr.match(/^\[File ".*?" — lines (\d+)–(\d+) of (\d+)[;\]]/);
    if (m) {
      const restam = Number(m[3]) - Number(m[2]);
      return restam > 0
        ? `✓ linhas ${m[1]}–${m[2]} de ${m[3]} (restam ${restam})`
        : `✓ linhas ${m[1]}–${m[2]} de ${m[3]}`;
    }
    const lines = resultStr.split('\n').length;
    return `✓ ${lines} linha(s) lidas`;
  }
  if (name === 'load_mcp_tools') {
    const nomes = [...resultStr.matchAll(/^- (mcp__\S+?)(?: \(already loaded\))?:/gm)].map(m => TOOL_META[m[1]]?.label || m[1]);
    return nomes.length ? `✓ ${nomes.length} ferramenta(s) disponível(is)\n${nomes.join('\n')}` : '↷ Nenhuma ferramenta MCP encontrada com esse nome — o agente vai procurar de outro jeito.';
  }
  let data;
  try { data = JSON.parse(resultStr); } catch { return resultStr; }
  // Comando que saiu com código diferente de zero rodou: o motivo está na saída, e a tradução do
  // erro ("terminou com código 1") a escondia do usuário.
  const saiuComErro = name === 'execute_command' && data?.exitCode && (data.stdout || data.stderr);
  if (data && data.error && !saiuComErro) return erroParaTela(data.error);
  if (data?.result_id && typeof data.content === 'string') return `✓ ${data.content.length.toLocaleString('pt-BR')} de ${data.total_chars.toLocaleString('pt-BR')} caracteres · resultado preservado na sessão`;

  switch (name) {
    case 'delegate_tasks': {
      const agents = Array.isArray(data.agents) ? data.agents : [];
      const completed = agents.filter(a => a.status === 'completed').length;
      return `${completed}/${agents.length} análises concluídas` + (agents.some(a => a.status === 'cancelled') ? ' · interrompido' : agents.some(a => a.status === 'failed') ? ' · houve falha' : '');
    }
    case 'execute_command': {
      if (data.backgrounded) {
        const head = `▸ rodando em segundo plano · PID ${data.pid} (${data.reason || 'contínuo'})`;
        const out = (data.stdout || '').trim();
        return out ? `${head}\n${out}` : head;
      }
      const parts = [];
      if (data.stdout && data.stdout.trim()) parts.push(data.stdout.trim());
      if (data.stderr && data.stderr.trim()) parts.push(data.stderr.trim());
      let body = parts.join('\n').trim() || '(sem saída)';
      if (data.exitCode) body += `\n[código de saída: ${data.exitCode}]`;
      return body;
    }
    case 'list_files':
      return Array.isArray(data)
        ? (data.map(f => f.name + (f.isDirectory ? '/' : '') + (f.size != null ? `  (${fmtSize(f.size)})` : '')).join('\n') || '(pasta vazia)')
        : resultStr;
    case 'write_file': {
      if (!data.success) return erroParaTela(data.error || resultStr);
      const cabec = data.created ? `✓ Arquivo criado · ${data.lines} linha(s)` : `✓ Arquivo salvo · ${data.lines} linha(s)`;
      return data.warning ? `${cabec}\n${erroParaTela(data.warning)}` : cabec;
    }
    case 'edit_file': {
      if (!data.success) return erroParaTela(data.error);
      const onde = data.edits_applied > 1 ? `${data.edits_applied} trechos (linhas ${data.lines_edited.join(', ')})`
        : data.replacements > 1 ? `${data.replacements} ocorrências` : `linha ${data.line}`;
      // Só mostra o saldo quando os dois contadores vieram: sem a guarda, um campo
      // ausente vira "(NaN linha)" na tela.
      const temContagem = Number.isFinite(data.linesAfter) && Number.isFinite(data.linesBefore);
      const delta = temContagem ? data.linesAfter - data.linesBefore : 0;
      const saldo = delta === 0 ? '' : `  (${delta > 0 ? '+' : ''}${delta} linha${Math.abs(delta) > 1 ? 's' : ''})`;
      const avisos = [
        data.whitespace_only ? '↷ Só mudou espaço em branco, não o código.' : '',
        data.repeated_edit ? `↷ Esta mesma edição já tinha sido aplicada ${data.repeated_edit.match(/(\d+) times/)?.[1] || 'várias'} vezes nesta conversa.` : ''
      ].filter(Boolean);
      return [`✓ Editado · ${onde}${saldo}${data.matched_ignoring_whitespace ? ' · casou ignorando espaços' : ''}`, ...avisos].join('\n');
    }
    case 'ask_user': {
      if (!data.answered) return '↷ pergunta pulada';
      const partes = [];
      if (data.selected && data.selected.length) partes.push(data.selected.join(' · '));
      if (data.notes) partes.push(data.notes);
      return '✓ ' + partes.join('\n');
    }
    case 'search_files': {
      if (!data.success) return erroParaTela(data.error);
      if (!data.count) return '(nenhuma ocorrência)';
      const linhas = data.matches.map(m => `${m.file}:${m.line}  ${m.text.trim()}`);
      return linhas.join('\n') + (data.truncated ? `\n… (limite de ${data.count} resultados atingido)` : `\n\n${data.count} ocorrência(s)`);
    }
    case 'http_request': {
      if (!data.success) return erroParaTela(data.error);
      const ct = (data.headers && data.headers['content-type']) || '';
      return `${data.status} ${data.statusText || ''} · ${data.ms}ms${ct ? ' · ' + ct.split(';')[0] : ''}\n\n${data.body || '(corpo vazio)'}`;
    }
    case 'capture_page': {
      if (data.error) return erroParaTela(data.error);
      const partes = [`${data.title || data.titulo || '(sem título)'} · HTTP ${data.status ?? '?'} · ${data.size || data.tamanho || ''}`];
      if ((data.selector_found ?? data.seletor_encontrado) === false) partes.push('⚠ seletor não apareceu');
      if (data.not_settled) partes.push('⚠ a página ainda carregava ou mudava na hora do print');
      if (Array.isArray(data.steps)) {
        partes.push(data.steps.map(p => `  ${p.step}. ${p.did}${p.frames ? ` → quadro${p.frames.length > 1 ? 's' : ''} ${p.frames.join(', ')}` : ''}${p.value !== undefined ? ` = ${p.value}` : ''}${p.error ? ` ⚠ ${p.error}` : ''}`).join('\n'));
      }
      if (data.steps_note) partes.push(`⚠ ${data.steps_note}`);
      if (data.horizontal_overflow) partes.push('⚠ o conteúdo passa da largura da tela');
      if (data.script_error || data.erro_no_script) partes.push(`⚠ erro no script: ${data.script_error || data.erro_no_script}`);
      const scriptResult = data.script_result ?? data.resultado_do_script;
      if (scriptResult !== undefined) partes.push(`script → ${typeof scriptResult === 'object' ? JSON.stringify(scriptResult) : scriptResult}`);
      const consoleErrors = data.console_errors || data.erros_de_console || [];
      if (consoleErrors.length) {
        partes.push('Erros de console:\n' + consoleErrors.map(e => '  ' + e).join('\n'));
      }
      const networkFailures = data.network_failures || data.falhas_de_rede || [];
      if (networkFailures.length) {
        partes.push('Falhas de rede:\n' + networkFailures.map(e => `  ${e.error} — ${e.url}`).join('\n'));
      }
      return partes.join('\n');
    }
    case 'view_attachment':
      if (!data.success) return erroParaTela(data.error || resultStr);
      if (Array.isArray(data.attachments)) return data.attachments.length ? `${data.attachments.length} imagem(ns) anexada(s) nesta conversa\n` + data.attachments.map(a => `${a.index}. ${a.name}`).join('\n') : '(nenhuma imagem anexada nesta conversa)';
      return `✓ Anexo aberto · ${data.name} · ${data.width} × ${data.height}`;
    case 'view_image':
    case 'capture_screen':
      if (!data.success) return erroParaTela(data.error || resultStr);
      if (data.window_id) return `✓ Janela capturada · ${data.title} · ${data.width} × ${data.height}` + (data.offscreen ? '\nFora da tela: o programa roda sem cobrir o seu trabalho.' : '');
      return '✓ ' + (name === 'view_image' ? 'Imagem aberta' : 'Tela capturada') + ' · ' + data.width + ' × ' + data.height;
    case 'computer_action':
      return data.success ? '✓ Ação executada' + (data.observation_error ? '\n⚠ Não foi possível capturar a tela após a ação.' : '') : erroParaTela(data.error || resultStr);
    case 'create_directory': return data.success ? '✓ Pasta criada' : erroParaTela(data.error || resultStr);
    case 'delete_file': return data.success ? (data.already_absent ? '✓ Arquivo já ausente · nenhuma alteração' : '✓ Arquivo apagado') : erroParaTela(data.error || resultStr);
    case 'stop_process': return data.success ? `✓ Processo ${data.pid} encerrado` : erroParaTela(data.error || resultStr);
    case 'web_search': {
      if (!data.success) return erroParaTela(data.error || 'falha na busca');
      if (!data.results || !data.results.length) return '(nenhum resultado)';
      const paginas = data.paginas || [];
      const cabec = `via ${data.source} · ${data.count} resultado(s)` +
        (paginas.length ? ` · ${paginas.length} página(s) lida(s)` : '') +
        (data.reformulada ? `\nconsulta refeita: "${data.reformulada}" → "${data.query}"` : '');
      const lista = data.results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join('\n\n');
      // O texto extraído das páginas é longo; na tela vai só o começo, mas o modelo
      // recebe tudo (o corte aqui é apresentação, não conteúdo).
      const trechos = paginas.map(p => `${p.url}\n${(p.text || '').slice(0, 400)}…`).join('\n\n');
      return [cabec, lista, trechos].filter(Boolean).join('\n\n');
    }
    case 'fetch_url':
      if (!data.success) return erroParaTela(data.error || 'falha ao baixar');
      return `[${data.status}] ${data.url}\n\n${(data.content || '').slice(0, 1000)}${(data.content || '').length > 1000 ? '…' : ''}`;
    case 'list_processes': {
      const list = Array.isArray(data) ? data : [...(data.running || []), ...(data.finished || [])];
      const active = list.filter(p => p.status === 'running').length;
      return active + ' em execução · ' + (list.length - active) + ' encerrado(s)' + (list.length ? '\n' + list.map(p => 'PID ' + p.pid + ' · ' + p.status + ' · ' + p.command).join('\n') : '');
    }
    case 'read_process_output': {
      if (!data.success) return erroParaTela(data.error || resultStr);
      const head = `PID ${data.pid} · ${data.status} · ${data.uptimeSec}s`;
      const out = [data.stdout, data.stderr].filter(x => x && x.trim()).join('\n').trim();
      return out ? `${head}\n${out}` : head;
    }
    case 'wait_for_process': {
      if (!data.success) return erroParaTela(data.error || resultStr);
      const head = data.finished
        ? `✓ terminou em ~${data.waitedSec}s${data.exitCode != null ? ` · código ${data.exitCode}` : ''}`
        : `▸ ainda rodando após ${data.waitedSec}s`;
      const out = [data.stdout, data.stderr].filter(x => x && x.trim()).join('\n').trim();
      return out ? `${head}\n${out}` : head;
    }
    default: return resultStr;
  }
}

function alternaAberto(caixa: HTMLElement, aberto = !caixa.classList.contains('aberto')) {
  caixa.classList.toggle('aberto', aberto);
  q('.tool-head', caixa).setAttribute('aria-expanded', String(aberto));
}

function criaCabecalho(caixa: HTMLElement): HTMLElement {
  const head = document.createElement('div');
  head.className = 'tool-head';
  head.setAttribute('role', 'button');
  head.tabIndex = 0;
  head.setAttribute('aria-expanded', 'false');
  head.innerHTML = '<span class="tool-icon"></span><span class="tool-title"></span><span class="tool-alvo"></span><span class="tool-mudou"></span><span class="tool-seta"></span>';
  poeIcone(q('.tool-seta', head), 'chevron-down', 13);
  const abre = () => {
    alternaAberto(caixa);
    // Abrir uma edição é querer ver o que mudou: o diff vem junto, sem um segundo clique.
    if (caixa.classList.contains('aberto') && q('.diff-body', caixa)?.hidden && caixa.matches('.tool-card')) q('.diff-btn', caixa).click();
  };
  head.addEventListener('click', abre);
  head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abre(); } });
  caixa.appendChild(head);
  return head;
}

// Junta consultas seguidas (ler, buscar, listar) num bloco recolhido. O raciocínio entre duas
// delas vai junto: solto, ele separaria cada consulta da anterior e nada se agruparia.
function agrupaConsulta(card: HTMLElement, name: string) {
  if (!ehConsulta(name)) return;
  const entre: HTMLElement[] = [];
  let anterior = card.previousElementSibling as HTMLElement;
  while (anterior?.matches('.reasoning')) { entre.unshift(anterior); anterior = anterior.previousElementSibling as HTMLElement; }
  if (!anterior) return;
  let grupo = anterior.matches('.tool-grupo') ? anterior : null;
  if (!grupo) {
    if (!anterior.matches('.tool-card') || !ehConsulta(anterior.dataset.ferramenta || '')) return;
    grupo = document.createElement('div');
    grupo.className = 'tool-grupo';
    poeIconeDaFerramenta(q('.tool-icon', criaCabecalho(grupo)), { icon: 'text-search', label: '', tom: 'leitura' });
    const corpo = document.createElement('div');
    corpo.className = 'tool-grupo-corpo';
    grupo.appendChild(corpo);
    anterior.before(grupo);
    corpo.appendChild(anterior);
  }
  q('.tool-grupo-corpo', grupo).append(...entre, card);
  atualizaGrupo(card);
}

function atualizaGrupo(card: HTMLElement) {
  const grupo = card.closest<HTMLElement>('.tool-grupo');
  if (!grupo) return;
  const cards = [...grupo.querySelectorAll<HTMLElement>('.tool-card')];
  const erros = cards.filter(c => c.dataset.estado === 'erro').length;
  q('.tool-title', grupo).textContent = resumoDoGrupo(cards.map(c => ({ nome: c.dataset.ferramenta, alvo: q('.tool-alvo', c).textContent })));
  q('.tool-alvo', grupo).textContent = q('.tool-alvo', cards.at(-1)).textContent;
  q('.tool-mudou', grupo).textContent = erros ? `${erros} com erro` : '';
}

// Cria o card da chamada (cabeçalho + argumento). Retorna o elemento para preencher o
// resultado depois. `cardVivo` é o card que já estava na tela mostrando o progresso do
// stream (ver criaCardFerramentaViva): reaproveitá-lo evita o card piscar — sumir e
// reaparecer no mesmo lugar — no instante em que os argumentos terminam de chegar.
function appendToolCall(name, args, cardVivo: HTMLElement = null) {
  const meta = TOOL_META[name] || { icon: 'wrench', label: name };
  const chatBox = el('chat-box');
  const card = cardVivo || document.createElement('div');
  card.className = 'tool-card'; // tira o 'viva': os argumentos pararam de chegar

  card.dataset.ferramenta = name;
  const head = q<HTMLElement>('.tool-head', card) || criaCabecalho(card);
  poeIconeDaFerramenta(q('.tool-icon', head), meta);
  q('.tool-title', head).innerText = meta.label;

  // Progresso e prévia serviam enquanto o conteúdo chegava picado; agora vale o argumento
  // final, que o summarizeToolCall formata direito.
  const prog = q<HTMLElement>('.tool-progresso', card);
  if (prog) prog.remove();
  const previa = q<HTMLElement>('.tool-previa', card);
  if (previa) previa.remove();

  const argText = summarizeToolCall(name, args);
  q('.tool-alvo', head).textContent = argText.split('\n')[0];
  let arg = q<HTMLElement>('.tool-arg', card);
  if (argText) {
    if (!arg) {
      arg = document.createElement('pre');
      arg.className = 'tool-arg';
      card.appendChild(arg);
    }
    arg.innerText = argText;
  } else if (arg) {
    arg.remove();
  }

  if (!cardVivo) chatBox.appendChild(card);
  agrupaConsulta(card, name);
  scrollChat();
  return card;
}

// --------------------------------------------------------------------------
//  Progresso da chamada de ferramenta enquanto ela ainda está chegando
// --------------------------------------------------------------------------
// Campo que carrega o grosso da chamada — é o que demora a chegar e o único que rende
// progresso útil (linhas escritas). Nas outras ferramentas os argumentos são curtos.
const CAMPO_LONGO = {
  write_file: 'content',
  edit_file: 'new_text',
  execute_command: 'command'
};
// Primeiro campo curto que identifica o ALVO da chamada, para o cabeçalho do progresso.
const CAMPOS_ALVO = ['filename', 'dirname', 'url', 'query', 'command', 'pid'];

const ESCAPES_JSON = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };

// Lê, aos pedaços, uma string JSON que ainda está chegando — JSON.parse não serve aqui,
// o objeto está incompleto por definição. `resto` guarda o que ficou pela metade (uma
// barra invertida solta, um \u sem os quatro dígitos) para juntar ao pedaço seguinte:
// sem isso, um \n partido entre dois deltas viraria um "n" literal na prévia.
function criaLeitorStringJson() {
  let resto = '';
  let terminou = false;
  return {
    get terminou() { return terminou; },
    consome(pedaco) {
      if (terminou) return '';
      const s = resto + pedaco;
      resto = '';
      let out = '';
      let i = 0;
      while (i < s.length) {
        const c = s[i];
        if (c === '"') { terminou = true; break; } // aspas não escapada: fim do valor
        if (c !== '\\') { out += c; i++; continue; }
        if (i + 1 >= s.length) { resto = s.slice(i); break; }
        const e = s[i + 1];
        if (e === 'u') {
          if (i + 5 >= s.length) { resto = s.slice(i); break; }
          out += String.fromCharCode(parseInt(s.substr(i + 2, 4), 16) || 0);
          i += 6;
          continue;
        }
        out += ESCAPES_JSON[e] || e;
        i += 2;
      }
      return out;
    }
  };
}

// Posição logo depois das aspas que abrem o valor de `campo`, ou -1 se ainda não chegou.
function inicioDoCampo(raw, campo) {
  const m = new RegExp('"' + campo + '"\\s*:\\s*"').exec(raw);
  return m ? m.index + m[0].length : -1;
}

// Valor de um campo curto, só depois que ele fechou — antes disso devolveria meio caminho.
function campoCompleto(raw, campo) {
  const ini = inicioDoCampo(raw, campo);
  if (ini < 0) return null;
  const leitor = criaLeitorStringJson();
  const v = leitor.consome(raw.slice(ini));
  return leitor.terminou ? v : null;
}

// Card da chamada SENDO ditada pelo modelo. Sem ele, um write_file de arquivo grande
// deixa a tela congelada por dezenas de segundos: o texto da resposta já acabou, o
// resultado da ferramenta ainda não existe e nada se mexe — indistinguível de travamento.
// O trabalho pesado (varrer o conteúdo) roda uma vez por quadro e só sobre o pedaço que
// chegou desde o último, pelo mesmo motivo de custo documentado em criaEscritorStream.
function criaCardFerramentaViva() {
  const chatBox = el('chat-box');
  const card = document.createElement('div');
  card.className = 'tool-card viva';

  const head = criaCabecalho(card);
  poeIcone(q('.tool-icon', head), 'wrench');
  q('.tool-title', head).innerText = 'Preparando chamada…';

  const prog = document.createElement('div');
  prog.className = 'tool-progresso';
  prog.innerHTML = `<span class="pulso"></span><span class="prog-txt"></span>`;
  card.appendChild(prog);
  const progTxt = q<HTMLElement>('.prog-txt', prog);

  chatBox.appendChild(card);
  scrollChat();

  let previaEl = null;
  let nome = '';
  let raw = '';
  let lidoAte = -1;      // -1 enquanto o campo longo não começou
  let leitor = null;
  let alvo = '';
  let linhas = 1, chars = 0;
  let previa = '';
  let quadro = 0;

  const aplicar = () => {
    quadro = 0;
    const meta = TOOL_META[nome];
    if (meta) {
      poeIconeDaFerramenta(q('.tool-icon', head), meta);
      q('.tool-title', head).innerText = meta.label;
    }

    // O alvo (arquivo/URL) costuma vir antes do campo longo; procurá-lo a cada quadro
    // depois que o conteúdo começou a fluir varreria o raw inteiro toda vez — O(n²).
    if (!alvo && (lidoAte < 0 || (leitor && leitor.terminou))) {
      for (const campo of CAMPOS_ALVO) {
        const v = campoCompleto(raw, campo);
        if (v) { alvo = v; break; }
      }
    }

    const campoLongo = CAMPO_LONGO[nome];
    if (campoLongo && lidoAte < 0) {
      const ini = inicioDoCampo(raw, campoLongo);
      if (ini >= 0) { lidoAte = ini; leitor = criaLeitorStringJson(); }
    }

    if (lidoAte >= 0 && leitor && !leitor.terminou && raw.length > lidoAte) {
      const novo = leitor.consome(raw.slice(lidoAte));
      lidoAte = raw.length;
      if (novo) {
        chars += novo.length;
        for (let i = 0; i < novo.length; i++) if (novo.charCodeAt(i) === 10) linhas++;
        // A prévia guarda só a cauda: é onde o modelo está agora, e o custo de layout
        // para de crescer com o tamanho do arquivo.
        previa = (previa + novo).slice(-1200);
      }
    }

    const cabeca = alvo ? clipMiddle(alvo, 60) : '';
    if (lidoAte >= 0) {
      progTxt.innerText = `${cabeca ? cabeca + '  ·  ' : ''}${linhas} linha(s) · ${fmtSize(chars)} recebidos…`;
      if (!previaEl && previa) {
        previaEl = document.createElement('pre');
        previaEl.className = 'tool-previa';
        card.appendChild(previaEl);
      }
      if (previaEl) {
        // Só as últimas linhas: o bloco tem altura fixa e o começo do arquivo não diria
        // nada sobre o andamento.
        previaEl.innerText = previa.split('\n').slice(-6).join('\n');
        previaEl.scrollLeft = previaEl.scrollWidth;
      }
    } else {
      progTxt.innerText = `${cabeca ? cabeca + '  ·  ' : ''}recebendo argumentos… ${fmtSize(raw.length)}`;
    }
    scrollChat();
  };

  return {
    el: card,
    atualiza(nomeNovo, rawNovo) {
      if (nomeNovo) nome = nomeNovo;
      raw = rawNovo || '';
      if (!quadro) quadro = requestAnimationFrame(aplicar);
    },
    // Título da janela durante a ditada. Sem isso o app anuncia "gerando resposta" pelo
    // write_file inteiro, quando o que está acontecendo é a escrita de um arquivo.
    tituloApp() {
      const meta = TOOL_META[nome];
      if (!meta) return '';
      return alvo ? `${meta.label.toLowerCase()}: ${alvo}` : meta.label.toLowerCase();
    },
    // Só escrita e edição já estão acontecendo enquanto são ditadas; um comando ainda não roda.
    atividade(): [string, string] {
      return [CAMPO_LONGO[nome] && nome !== 'execute_command' ? fazendo(nome) : 'Preparando a chamada', alvo.split('\n')[0]];
    },
    // Servidor que entrega a chamada inteira só no fim não dá argumento para desenhar: medido
    // no ai.pofuserver.com, 8 s de silêncio depois do raciocínio e 2,9 mil caracteres de
    // Python num chunk só. O cronômetro mostra que o modelo segue trabalhando.
    aguarda(ms: number) {
      if (nome || raw) return;
      progTxt.innerText = `o modelo está escrevendo · ${fmtDuracao(ms)}`;
    },
    vazio() { return !nome && !raw; },
    // Descarrega o último quadro e devolve o elemento, para o appendToolCall reaproveitar.
    encerra() {
      if (quadro) { cancelAnimationFrame(quadro); quadro = 0; }
      aplicar();
      return card;
    },
    remove() {
      if (quadro) { cancelAnimationFrame(quadro); quadro = 0; }
      card.remove();
    }
  };
}

function subagentResultText(text: string) {
  try {
    const page = JSON.parse(text);
    if (page?.result_id) return resultStore.snapshot(page.result_id, state.activeChatId) ||
      activeChat()?.messages.find(m => m.retainedResult?.id === page.result_id)?.retainedResult?.text || text;
  } catch { /* resultado sem paginação */ }
  return text;
}

function updateSubagentPanel(card: HTMLElement, worker) {
  if (!card) return;
  let panel = q<HTMLElement>('.subagents-panel', card);
  if (!panel) {
    panel = document.createElement('div'); panel.className = 'subagents-panel';
    panel.setAttribute('aria-label', 'Análises dos subagentes'); card.appendChild(panel);
  }
  let row = Array.from(panel.children).find(element => (element as HTMLElement).dataset.workerId === worker.id) as HTMLElement;
  if (!row) {
    row = document.createElement('div'); row.className = 'subagent-row'; row.dataset.workerId = worker.id;
    const heading = document.createElement('div'); heading.className = 'subagent-heading';
    const avatar = document.createElement('span'); avatar.className = 'subagent-avatar'; poeIcone(avatar, 'bot', 15);
    const name = document.createElement('strong'); name.className = 'subagent-name';
    const status = document.createElement('span'); status.className = 'subagent-status'; status.setAttribute('role', 'status');
    const statusIcone = document.createElement('span'); statusIcone.className = 'subagent-status-icone';
    const statusTexto = document.createElement('span'); statusTexto.className = 'subagent-status-texto';
    status.append(statusIcone, statusTexto);
    heading.append(avatar, name, status);
    const task = document.createElement('p'); task.className = 'subagent-task';
    const steps = document.createElement('span'); steps.className = 'subagent-steps';
    row.append(heading, task, steps); panel.appendChild(row);
  }
  row.dataset.status = worker.retryAt ? 'retry' : worker.status;
  q('.subagent-name', row).textContent = worker.name;
  const labels = { running: 'Analisando', completed: 'Concluído', failed: 'Falhou', cancelled: 'Interrompido' };
  const icones = { running: 'loader', completed: 'check', failed: 'x', cancelled: 'pause', retry: 'rotate-cw' };
  poeIcone(q('.subagent-status-icone', row), icones[row.dataset.status] || 'clock', 12);
  q('.subagent-status-texto', row).textContent = worker.retryAt
    ? `Reconectando em ${Math.max(0, Math.ceil((worker.retryAt - Date.now()) / 1000))}s`
    : labels[worker.status] || 'Aguardando';
  q('.subagent-task', row).textContent = worker.task;
  q('.subagent-steps', row).textContent = `${worker.turns} etapa${worker.turns === 1 ? '' : 's'} · ${worker.tool_calls} consulta${worker.tool_calls === 1 ? '' : 's'}`;
  if (worker.result || worker.error) {
    let details = q<HTMLDetailsElement>('.subagent-details', row);
    if (!details) {
      details = document.createElement('details'); details.className = 'subagent-details';
      const summary = document.createElement('summary'); summary.textContent = 'Ver resultado';
      const result = document.createElement('div'); result.className = 'subagent-output md-body';
      details.append(summary, result); row.appendChild(details);
    }
    const output = q('.subagent-output', details);
    renderMarkdownInto(output, worker.result || '');
    if (worker.error) {
      const error = document.createElement('p'); error.className = 'is-error'; error.textContent = erroParaTela(worker.error);
      output.appendChild(error);
    }
  }
  scrollChat();
}

async function subagentReconnect(signal: AbortSignal, esperaMs: number, update: (deadline: number) => void) {
  const deadline = Date.now() + esperaMs;
  update(deadline);
  const ticker = window.setInterval(() => update(deadline), 200);
  let timer;
  let cancel;
  try {
    await new Promise<void>(resolve => {
      cancel = () => resolve();
      timer = window.setTimeout(resolve, esperaMs);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) resolve();
    });
  } finally { clearTimeout(timer); clearInterval(ticker); signal.removeEventListener('abort', cancel); update(0); }
}

async function delegateTasks(args, workspace: string, toolCallId: string) {
  const tasks = validateSubagentTasks(args.tasks);
  if (!workspace) throw new Error('Open a project before delegating file inspection.');
  const settings = { ...state.settings };
  if (!settings.model) throw new Error('Select a model before creating subagents.');
  const tools = activeTools().filter(tool => SUBAGENT_TOOL_NAMES.has(tool.function.name));
  const controller = new AbortController();
  if (stopRequested) controller.abort();
  subagentControllers.add(controller);
  const card = (Array.from(el('chat-box').getElementsByClassName('tool-card')) as HTMLElement[]).find(card => card.dataset.toolCallId === toolCallId);
  const scopes = new Map<string, ToolExecutionScope>();
  const thinking = new Map<string, any>();
  const statuses = new Map<string, any>();
  const ctx = state.modelCtx || ASSUMED_CTX_WHEN_UNKNOWN;
  const maxTokens = Math.min(settings.maxTokens || 4096, Math.floor(ctx * RESPOSTA_MAX_FRACAO));
  const ownPrompt = String(settings.customPrompt || '').trim();
  const system = (settings.promptMode === 'replace' && ownPrompt ? ownPrompt :
    `You are a software engineering investigator working in ${workspace}. Reply in the same language as the assignment. Read project instructions, inspect the actual files, and distinguish observations from assumptions. Report useful findings with paths and line numbers, relevant evidence, limitations and recommended next steps. Never claim to have executed tests or applied changes.`) + blocoInstrucoes();
  const available = Math.max(1024, ctx - maxTokens - CONTEXT_MARGIN_TOKENS);
  const maxContextChars = Math.floor(Math.min(available, Number(settings.historyCap) || available) * charsPorToken());
  const fixedChars = system.length + JSON.stringify(tools).length + 800;
  const budget = readCharBudget(Math.max(256, (maxContextChars - fixedChars) / charsPorToken()));
  const provider = settings.providers?.find(p => p.id === settings.activeProviderId);
  const usageProvider = provider ? { ...provider, apiUrl: settings.apiUrl, apiKey: settings.apiKey, model: settings.model } : null;
  const update = worker => { statuses.set(worker.id, worker); updateSubagentPanel(card, worker); };
  try {
    return await runSubagents(tasks, {
      tools,
      onEvent: update,
      onUsage: usage => trackUsage(usage, true, usageProvider),
      onToolResult: (message, worker) => {
        const scope = scopes.get(worker.id);
        if (scope) retainToolOutput(message as ChatMessage, scope);
      },
      execute: async ({ name, args, toolCallId, worker, messages, signal }) => {
        if (signal.aborted) throw new DOMException('Subagent cancelled by the user.', 'AbortError');
        let scope = scopes.get(worker.id);
        if (!scope) {
          scope = { id: worker.id, messages: messages as ChatMessage[], store: new ToolResultStore(),
            readFiles: new Map(), deliveredReads: new Map(), budget };
          scopes.set(worker.id, scope);
        }
        scope.messages = messages as ChatMessage[];
        const output = await runTool(name, args, workspace, toolCallId, scope);
        return typeof output === 'string' ? output : output.text;
      },
      complete: async ({ messages, tools, signal, worker }) => {
        if (!thinking.has(worker.id)) {
          const level = THINK_LEVELS[settings.thinkLevel] || THINK_LEVELS.padrao;
          thinking.set(worker.id, { payload: thinkRecusado ? null : level.payload, noThink: level.semRaciocinio || settings.noThink, adapted: false });
        }
        const level = thinking.get(worker.id);
        const politica = new RetryPolicy();
        let vazias = 0;
        // Cada `continue` abaixo tem limite próprio: vazias, o nível de raciocínio (no máximo
        // duas recusas) e o return_progress (sai uma vez só). A política encerra o resto.
        while (true) {
          if (signal.aborted) return { aborted: true };
          try {
            const result = await streamChatCompletion({
              apiUrl: settings.apiUrl, apiKey: settings.apiKey, signal,
              payload: { model: settings.model, messages: messages.map(m => m.role === 'system' && level.noThink ? { ...m, content: m.content + ' /no_think' } : m),
                tools, tool_choice: 'auto', temperature: settings.temperature, top_p: settings.topP, max_tokens: maxTokens, ...(level.payload || {}) },
              onContent: () => {}, onReasoning: () => {}
            });
            if (respostaVazia(result) && vazias < MAX_EMPTY_RETRIES && !signal.aborted) {
              vazias++;
              if (result.usage) trackUsage(result.usage, true, usageProvider);
              continue;
            }
            return result;
          } catch (error) {
            if (signal.aborted) return { aborted: true };
            if (level.payload && recusouRaciocinio(error)) {
              level.payload = level.adapted ? null : adaptaNivelRaciocinio(level.payload, String(error.message));
              level.adapted = true;
              continue;
            }
            if (error?.progressoRecusado) continue;
            const espera = esperaParaRepetir(error, politica, settings.apiUrl, settings.model);
            if (espera === null) throw error;
            await subagentReconnect(signal, espera, retryAt => update({ ...(statuses.get(worker.id) || worker), retryAt }));
          }
        }
      }
    }, { signal: controller.signal, systemPrompt: system, maxTurns: MAX_SUBAGENT_TURNS, maxContextChars });
  } finally { controller.abort(); subagentControllers.delete(controller); scopes.clear(); }
}

// Preenche (ou atualiza) o resultado dentro do card da chamada
// Entre os argumentos e o resultado o card ficava parado: num servidor MCP que não responde eram
// 2 minutos sem nada mudar, e não dava para saber se estava travado ou trabalhando. A linha diz há
// quanto tempo roda e, quando há prazo, quanto falta para desistir.
const cronometrosDeFerramenta = new WeakMap<HTMLElement, number>();
const fmtDuracao = (ms: number, arredonda = Math.floor) => { const s = Math.max(0, arredonda(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function textoDaExecucao(name: string, passou: number) {
  const rota = mcpRota.get(name);
  if (rota) {
    const prazo = Number(mcpSalvos()[rota.server]?.timeout) || MCP_CALL_MS;
    const base = `Aguardando o servidor MCP "${rota.server}" · ${fmtDuracao(passou)} · desiste em ${fmtDuracao(prazo - passou, Math.ceil)}`;
    return passou > 20000 ? `${base} — ainda sem resposta; Parar cancela` : base;
  }
  if (name === 'execute_command') {
    const limite = (Number(state.settings.cmdTimeout) || DEFAULT_SETTINGS.cmdTimeout) * 1000;
    return passou < limite ? `Rodando · ${fmtDuracao(passou)} · vai para segundo plano em ${fmtDuracao(limite - passou, Math.ceil)} se não terminar` : `Rodando · ${fmtDuracao(passou)}`;
  }
  if (name === 'ask_user') return `Aguardando sua resposta · ${fmtDuracao(passou)}`;
  if (name === 'wait_for_process') return `Esperando o processo · ${fmtDuracao(passou)}`;
  if (name === 'delegate_tasks') return `Subagentes trabalhando · ${fmtDuracao(passou)}`;
  return `Executando · ${fmtDuracao(passou)}`;
}

function marcaFerramentaRodando(card: HTMLElement, name: string) {
  paraFerramentaRodando(card);
  const inicio = Date.now();
  const linha = document.createElement('div');
  linha.className = 'tool-progresso tool-rodando';
  linha.hidden = true; // ferramenta rápida termina antes de a linha aparecer: sem piscar
  linha.innerHTML = '<span class="pulso"></span><span class="prog-txt"></span>';
  card.appendChild(linha);
  const txt = q<HTMLElement>('.prog-txt', linha);
  const tick = () => {
    if (!linha.isConnected) { paraFerramentaRodando(card); return; }
    const passou = Date.now() - inicio;
    if (passou < 900) return;
    const aparecendo = linha.hidden;
    linha.hidden = false;
    txt.textContent = textoDaExecucao(name, passou);
    if (aparecendo) scrollChat();
  };
  cronometrosDeFerramenta.set(card, window.setInterval(tick, 500));
}

function paraFerramentaRodando(card: HTMLElement) {
  const id = cronometrosDeFerramenta.get(card);
  if (id !== undefined) clearInterval(id);
  cronometrosDeFerramenta.delete(card);
  q('.tool-rodando', card)?.remove();
}

function fillToolResult(card, name, resultStr, extras: ToolExtras = {}) {
  if (!card) return;
  paraFerramentaRodando(card);
  if (name === 'delegate_tasks' && typeof resultStr === 'string') {
    resultStr = subagentResultText(resultStr);
    try {
      const data = JSON.parse(resultStr);
      if (Array.isArray(data.agents)) for (const worker of data.agents) updateSubagentPanel(card, worker);
    } catch { /* erro de chamada continua no resultado comum */ }
  }
  let res = q<HTMLElement>('.tool-result', card);
  if (!res) {
    res = document.createElement('pre');
    res.className = 'tool-result';
    card.appendChild(res);
  }
  const text = summarizeToolResult(name, resultStr);
  res.innerText = truncate(text, 1200);
  res.classList.toggle('is-error', /^⚠/.test(text));
  const curto = resumoCurto(name, text);
  let resumo = q<HTMLElement>('.tool-resumo', card);
  if (!resumo) {
    resumo = document.createElement('div');
    resumo.className = 'tool-resumo';
    q('.tool-head', card).after(resumo);
  }
  resumo.textContent = curto.texto;
  card.dataset.estado = curto.tom;
  atualizaGrupo(card);
  if (extras.image && extras.image.path) attachToolShot(card, extras.image);
  if (extras.alteracao) attachDiff(card, extras.alteracao, extras.diff);
  scrollChat();
}

// --------------------------------------------------------------------------
//  Diff visível + desfazer
// --------------------------------------------------------------------------
// Mostra o que mudou e dá o botão de reverter. O diff carrega sob demanda: num chat
// recarregado só existe o snapshotId, e o antes/depois vem do instantâneo em disco.
function attachDiff(card, alteracao, diffPronto) {
  card.dataset.snapshotId = alteracao.snapshotId;
  card.dataset.changedFile = alteracao.arquivo;
  q('.tool-mudou', card).innerHTML = alteracao.apagado ? `<span class="diff-del-count">−${Number(alteracao.removidas) || 0}</span>`
    : `<span class="diff-add-count">+${Number(alteracao.adicionadas) || 0}</span><span class="diff-del-count">−${Number(alteracao.removidas) || 0}</span>`;
  if (card.querySelector('.diff-box')) return;

  const box = document.createElement('div');
  box.className = 'diff-box';

  const barra = document.createElement('div');
  barra.className = 'diff-bar';

  const rotulo = document.createElement('span');
  rotulo.className = 'diff-file';
  if (alteracao.apagado) rotulo.innerHTML = iconeSvg('trash', 12);
  rotulo.append(alteracao.arquivo);

  const contagem = document.createElement('span');
  contagem.className = 'diff-counts';
  if (alteracao.apagado) {
    contagem.innerHTML = `<span class="diff-del-count">arquivo apagado (${alteracao.removidas} linhas)</span>`;
  } else {
    contagem.innerHTML =
      `<span class="diff-add-count">+${alteracao.adicionadas}</span>` +
      `<span class="diff-del-count">−${alteracao.removidas}</span>`;
  }

  const acoes = document.createElement('div');
  acoes.className = 'diff-actions';

  const btnVer = document.createElement('button');
  btnVer.className = 'diff-btn';
  btnVer.innerText = alteracao.apagado ? 'Ver conteúdo apagado' : 'Ver diferenças';

  const btnDesfazer = document.createElement('button');
  btnDesfazer.className = 'diff-btn diff-btn-undo';
  btnDesfazer.innerText = 'Desfazer';

  acoes.append(btnVer, btnDesfazer);
  barra.append(rotulo, contagem, acoes);
  box.appendChild(barra);

  const corpo = document.createElement('div');
  corpo.className = 'diff-body';
  corpo.hidden = true;
  box.appendChild(corpo);

  let carregado = false;
  btnVer.addEventListener('click', async () => {
    if (!corpo.hidden) { corpo.hidden = true; btnVer.innerText = alteracao.apagado ? 'Ver conteúdo apagado' : 'Ver diferenças'; return; }
    if (!carregado) {
      const diff = diffPronto || await window.electronAPI.getDiff(alteracao.snapshotId);
      renderDiffLines(corpo, diff);
      carregado = true;
    }
    corpo.hidden = false;
    btnVer.innerText = 'Ocultar';
    scrollChat();
  });

  btnDesfazer.addEventListener('click', async () => {
    btnDesfazer.disabled = true;
    btnDesfazer.innerText = 'Desfazendo…';
    const r = await window.electronAPI.undoChange(alteracao.snapshotId);
    if (!r || !r.success) {
      btnDesfazer.disabled = false;
      btnDesfazer.innerText = 'Desfazer';
      marcaDiff(box, `⚠ ${(r && r.error) || 'não foi possível desfazer'}`, 'erro');
      return;
    }
    box.classList.add('desfeito');
    marcaDiff(box, alteracao.apagado ? '✓ arquivo restaurado' : '✓ alteração desfeita', 'ok');
    logSystem(`Alteração desfeita em ${alteracao.arquivo}. O agente não sabe disso — se ele continuar trabalhando, avise no chat.`);
    // O desfazer também vira um ponto de restauração, então dá para voltar atrás.
    btnDesfazer.disabled = false;
    btnDesfazer.innerText = 'Refazer';
    alteracao = { ...alteracao, snapshotId: r.refazerId };
  });

  card.appendChild(box);
}

function marcaDiff(box, texto, tipo) {
  let m = box.querySelector('.diff-status');
  if (!m) {
    m = document.createElement('div');
    m.className = 'diff-status';
    box.querySelector('.diff-bar').after(m);
  }
  m.innerText = texto;
  m.classList.toggle('is-error', tipo === 'erro');
}

// Desenha as linhas do diff com numeração das duas versões, como num revisor de código.
function renderDiffLines(corpo, diff) {
  corpo.innerHTML = '';
  if (!diff || !diff.linhas || !diff.linhas.length) {
    corpo.innerText = diff && diff.semMudanca ? '(conteúdo idêntico)' : '(não foi possível montar o diff)';
    return;
  }
  const tabela = document.createElement('div');
  tabela.className = 'diff-table';

  for (const l of diff.linhas) {
    const linha = document.createElement('div');
    if (l.tipo === 'pulo') {
      linha.className = 'diff-line diff-skip';
      linha.innerText = `⋯ ${l.quantas} linha(s) sem alteração`;
      tabela.appendChild(linha);
      continue;
    }
    linha.className = 'diff-line diff-' + l.tipo;
    const na = document.createElement('span');
    na.className = 'diff-num';
    na.innerText = l.a != null ? l.a : '';
    const nb = document.createElement('span');
    nb.className = 'diff-num';
    nb.innerText = l.b != null ? l.b : '';
    const sinal = document.createElement('span');
    sinal.className = 'diff-sign';
    sinal.innerText = l.tipo === 'add' ? '+' : l.tipo === 'del' ? '−' : ' ';
    const txt = document.createElement('span');
    txt.className = 'diff-text';
    txt.innerText = l.texto;
    linha.append(na, nb, sinal, txt);
    tabela.appendChild(linha);
  }
  corpo.appendChild(tabela);

  if (diff.cortado) {
    const aviso = document.createElement('div');
    aviso.className = 'diff-skip';
    aviso.innerText = `⋯ diff muito grande: mostrando as primeiras linhas de ${diff.totalLinhasDiff}`;
    corpo.appendChild(aviso);
  }
}

// Mostra o print dentro do card. Carrega por file:// (e não pelo base64 em memória)
// para que a imagem reapareça igual ao recarregar um chat antigo.
function attachToolShot(card, image) {
  if (card.querySelector('.tool-shot')) return;
  const wrap = document.createElement('div');
  wrap.className = 'tool-shot';
  const img = document.createElement('img');
  img.src = 'file://' + image.path;
  img.alt = 'Print da página capturada pelo agente';
  img.title = 'Clique para abrir em tamanho real';
  img.loading = 'lazy';
  img.addEventListener('click', () => openImageViewer(img.src));
  img.addEventListener('error', () => { wrap.innerHTML = ''; wrap.className = 'tool-shot-faltando'; wrap.innerText = '(print não está mais disponível)'; });
  wrap.appendChild(img);
  card.appendChild(wrap);
  seguirAposCarregarImagens(wrap); // o print só ganha altura ao carregar
}

// Visualizador em tela cheia do print e da imagem anexada (fecha no clique ou no Esc).
// `reserva` é a miniatura: o arquivo salvo entra na poda dos prints e pode já ter sumido.
function openImageViewer(src, alt = '', reserva = '') {
  const overlay = document.createElement('div');
  overlay.className = 'shot-viewer';
  const img = document.createElement('img');
  img.alt = alt;
  if (reserva) img.addEventListener('error', () => { if (img.src !== reserva) img.src = reserva; });
  // No tamanho natural, um recorte de 300 px abria como um selo no meio da tela escura.
  // Amplia até ocupar a área, sem passar de 4x: acima disso um ícone vira borrão.
  const ajusta = () => {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return;
    const escala = Math.min((innerWidth - 48) / w, (innerHeight - 48) / h, 4);
    img.style.width = Math.round(w * escala) + 'px';
    img.style.height = Math.round(h * escala) + 'px';
  };
  img.addEventListener('load', ajusta);
  window.addEventListener('resize', ajusta);
  img.src = src;
  overlay.appendChild(img);
  const fechar = () => { overlay.remove(); document.removeEventListener('keydown', aoTeclar); window.removeEventListener('resize', ajusta); };
  const aoTeclar = (e) => { if (e.key === 'Escape') fechar(); };
  overlay.addEventListener('click', fechar);
  document.addEventListener('keydown', aoTeclar);
  document.body.appendChild(overlay);
}

// A imagem salva (até 1024 px, a mesma que vai ao modelo) e não a miniatura de 140 px do chip.
function tornaImagemAbrivel(im: HTMLImageElement, a: Attachment) {
  const abrir = () => openImageViewer(a.imagemPath ? 'file://' + a.imagemPath : a.thumb, a.name, a.thumb);
  im.classList.add('anexo-abrivel'); im.tabIndex = 0; im.setAttribute('role', 'button');
  im.title = 'Abrir imagem'; im.setAttribute('aria-label', 'Abrir imagem ' + a.name);
  im.addEventListener('click', (e) => { e.stopPropagation(); abrir(); });
  im.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } });
}

// Card completo (chamada + resultado) — usado ao recarregar o histórico
function renderToolInvocation(name, args, resultStr, extras) {
  const card = appendToolCall(name, args);
  if (resultStr != null) fillToolResult(card, name, resultStr, extras);
  return card;
}


function appendError(text) {
  const chatBox = el('chat-box');
  const div = document.createElement('div');
  div.className = 'error-msg';
  div.setAttribute('role', 'alert');
  div.innerText = text;
  chatBox.appendChild(div);
  scrollChat();
}

// Erro com causa provável e passos para resolver, em vez de uma linha de exceção crua.
function appendErrorCard({ titulo, detalhe, passos, icone = 'alert' }: { titulo: string; detalhe?: string; passos?: string[]; icone?: string }) {
  const chatBox = el('chat-box');
  const card = document.createElement('div');
  card.className = 'error-card';
  card.setAttribute('role', 'alert');

  const h = document.createElement('div');
  h.className = 'error-card-title';
  h.innerHTML = iconeSvg(icone, 15);
  const texto = document.createElement('span');
  texto.innerText = titulo;
  h.appendChild(texto);
  card.appendChild(h);

  if (detalhe) {
    const d = document.createElement('div');
    d.className = 'error-card-detail';
    d.innerText = detalhe;
    const details = document.createElement('details');
    details.className = 'error-technical';
    const summary = document.createElement('summary'); summary.textContent = 'Detalhes técnicos';
    details.append(summary, d); card.appendChild(details);
  }
  if (passos && passos.length) {
    const ul = document.createElement('ul');
    ul.className = 'error-card-steps';
    for (const p of passos) {
      const li = document.createElement('li');
      li.innerText = p;
      ul.appendChild(li);
    }
    card.appendChild(ul);
  }
  chatBox.appendChild(card);
  scrollChat();
  return card;
}

// `proxima` é o número da tentativa que vem depois da espera (a primeira falhou: 2).
async function waitForReconnect(diag, proxima: number, esperaMs: number, teto = MAX_REQUEST_RETRIES) {
  hideTyping();
  mostraAtividade('Reconectando', `tentativa ${proxima} de ${teto}`);
  const card = appendErrorCard({ titulo: diag.titulo, detalhe: diag.detalhe, passos: [], icone: 'rotate-cw' });
  card.classList.add('retry-card'); card.setAttribute('role', 'status');
  const countdown = document.createElement('p'); countdown.className = 'retry-countdown';
  const bar = document.createElement('div'); bar.className = 'retry-progress';
  const fill = document.createElement('span'); bar.appendChild(fill);
  const acoes = document.createElement('div'); acoes.className = 'retry-acoes';
  // A espera chega a 30 s nas últimas tentativas: quem acabou de reiniciar o servidor não
  // precisa ficar olhando a contagem.
  const agora = document.createElement('button'); agora.type = 'button'; agora.className = 'retry-agora'; agora.textContent = 'Tentar agora';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'retry-cancelar'; cancel.textContent = 'Cancelar tentativa'; cancel.addEventListener('click', stopAgent);
  acoes.append(agora, cancel);
  card.append(countdown, bar, acoes);
  const deadline = Date.now() + esperaMs;
  const controller = new AbortController(); abortController = controller;
  let timer;
  const update = () => {
    const remaining = Math.max(0, deadline - Date.now());
    countdown.textContent = `Nova tentativa em ${Math.ceil(remaining / 1000)}s · tentativa ${proxima} de ${teto}`;
    fill.style.width = `${remaining / esperaMs * 100}%`;
  };
  update(); const ticker = setInterval(update, 200);
  try {
    await new Promise<void>(resolve => {
      timer = setTimeout(resolve, esperaMs);
      agora.addEventListener('click', () => resolve(), { once: true });
      controller.signal.addEventListener('abort', () => resolve(), { once: true });
      if (stopRequested) resolve();
    });
  }
  finally { clearTimeout(timer); clearInterval(ticker); if (abortController === controller) abortController = null; card.remove(); }
  return !stopRequested;
}

// Um travamento já custou o prazo inteiro (três minutos), e servidor travado não volta
// sozinho: uma repetição separa soluço de rede de servidor que precisa reiniciar.
function tetoDeTentativas(err) {
  return /^Servidor parado/.test(String((err && err.message) || err || '')) ? 2 : MAX_REQUEST_RETRIES;
}

// Depois de uma falha: a espera até a próxima tentativa, ou null para desistir. A mesma regra
// serve ao agente principal e aos subagentes.
function esperaParaRepetir(err, politica: RetryPolicy, apiUrl: string, model: string): number | null {
  if (!classificaErroDeRequisicao(err, apiUrl, model).transitorio) return null;
  return politica.proxima(String((err && err.message) || err || ''), {
    retryAfter: Number(err && err.retryAfterMs) || 0,
    maxTentativas: tetoDeTentativas(err)
  });
}

// --------------------------------------------------------------------------
//  Linha de atividade: o que o agente faz agora, há quanto tempo e quanto já gerou
// --------------------------------------------------------------------------
// Fica fora do chat, acima do compositor: dentro dele, cada etapa entrava e saía do fim da
// conversa, e quem rolasse para cima perdia de vista se o agente ainda trabalhava.
let execucaoAtual: { inicio: number; tokens: number; chars: number; acoes: number; arquivos: Set<string>; mais: number; menos: number; timer: number } | null = null;

function iniciaAtividade() {
  execucaoAtual = { inicio: Date.now(), tokens: 0, chars: 0, acoes: 0, arquivos: new Set(), mais: 0, menos: 0,
    timer: window.setInterval(atualizaMedidasDaAtividade, 1000) };
  el('atividade').hidden = false;
  atualizaMedidasDaAtividade();
}

function mostraAtividade(texto: string, alvo = '') {
  if (!execucaoAtual) return;
  const t = q('.atividade-texto', el('atividade')), a = q('.atividade-alvo', el('atividade'));
  if (t.textContent !== texto) t.textContent = texto;
  if (a.textContent !== alvo) a.textContent = alvo;
}

function atualizaMedidasDaAtividade() {
  if (!execucaoAtual) return;
  // O servidor só conta os tokens no fim de cada resposta; até lá, a estimativa pelos caracteres.
  const tokens = execucaoAtual.tokens + execucaoAtual.chars / charsPorToken();
  q('.atividade-meta', el('atividade')).textContent = fmtDuracao(Date.now() - execucaoAtual.inicio) + (tokens >= 1 ? ` · ↓ ${fmtTokens(tokens)} tokens` : '');
}

function encerraAtividade(completa: boolean) {
  if (!execucaoAtual) return;
  const { inicio, timer, acoes, arquivos, mais, menos } = execucaoAtual;
  clearInterval(timer);
  execucaoAtual = null;
  el('atividade').hidden = true;
  if (!acoes) return;
  const linha = document.createElement('div');
  linha.className = 'fim-execucao';
  linha.textContent = [`${completa ? 'Trabalhou por' : 'Parou depois de'} ${fmtDuracao(Date.now() - inicio)}`,
    `${acoes} ${acoes === 1 ? 'ação' : 'ações'}`,
    arquivos.size ? `${arquivos.size} ${arquivos.size === 1 ? 'arquivo alterado' : 'arquivos alterados'} (+${mais} −${menos})` : ''].filter(Boolean).join(' · ');
  el('chat-box').appendChild(linha);
  scrollChat();
}

// O servidor pode demorar antes do primeiro token, mesmo com pouco histórico.
// A espera precisa ser visível também durante a preparação, antes do POST à API.
let cronometroEspera = 0;
let atualizaRelogioEspera: (() => void) | null = null;
// Prazo do aviso "sem notícia da API" para ESTE chat. Fixo em 10 s, ele aparecia em 90 de 865
// pedidos reais (10%) — e em 69 de 533 num chat só, onde 20–60 s até o primeiro token era o
// normal daquele servidor —, e o amarelo era lido como erro. O dobro do maior tempo até o
// primeiro token dos últimos pedidos separa "lento como sempre" de "diferente do normal".
function prazoDoAvisoDeEspera(chat?: Chat) {
  const recentes = (chat?.messages || []).filter(m => m.role === 'assistant' && m.stats?.ttftSec > 0).slice(-6);
  const maior = recentes.reduce((max, m) => Math.max(max, m.stats.ttftSec * 1000), 0);
  return { prazo: Math.max(RESPONSE_WAIT_NOTICE_MS, 2 * maior), tipico: maior };
}

function showTyping(contextoTokens = 0, etapa: 'modelo' | 'consulta' | 'preparando' = 'modelo', espera = { prazo: RESPONSE_WAIT_NOTICE_MS, tipico: 0 }) {
  hideTyping();
  const div = document.createElement('div');
  // Na maioria dos turnos o primeiro token chega antes disso: o detalhe só abre se demorar,
  // senão a tela pularia a cada etapa. Contexto frio demora sempre e abre na hora.
  div.className = 'typing-indicator com-nota' + (contextoTokens > 0 ? '' : ' cedo');
  div.id = 'typing-indicator';
  div.setAttribute('role', 'status');
  div.setAttribute('aria-live', 'polite');
  div.innerHTML = '<span></span><span></span><span></span>';
  const nota = document.createElement('div'); nota.className = 'typing-nota';
  const titulo = document.createElement('strong'); titulo.className = 'typing-etapa';
  const detalhe = document.createElement('span'); detalhe.className = 'typing-detalhe';
  const relogio = document.createElement('span'); relogio.className = 'typing-relogio';
  relogio.setAttribute('aria-hidden', 'true');
  titulo.textContent = etapa === 'consulta' ? 'Consultando o modelo' : etapa === 'preparando' ? 'Preparando conversa' : 'Aguardando o modelo';
  detalhe.textContent = etapa === 'consulta' ? 'Verificando o contexto e as capacidades.' : etapa === 'preparando' ? 'Preparando o histórico e os anexos.' : 'Esperando a primeira resposta.';
  if (contextoTokens > 0) {
    const mil = Math.max(1, Math.round(contextoTokens / 1000));
    detalhe.textContent = `Contexto estimado: ≈ ${mil.toLocaleString('pt-BR')} mil tokens. A API ainda não informou a etapa.`;
  } else if (etapa === 'modelo' && espera.tipico >= 5000) {
    detalhe.textContent = `Os últimos pedidos deste chat levaram até ${Math.round(espera.tipico / 1000)}s para começar.`;
  }
  nota.append(titulo, detalhe, relogio); div.appendChild(nota);
  mostraAtividade(titulo.textContent);
  const inicio = Date.now();
  const tick = () => {
    const elapsed = Date.now() - inicio;
    const seconds = Math.floor(elapsed / 1000);
    if (elapsed >= 2000 && div.classList.contains('cedo')) { div.classList.remove('cedo'); scrollChat(); }
    relogio.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} de espera`;
    const ultimaAtualizacao = Number(div.dataset.progressAt) || inicio;
    if (div.dataset.progressAt) relogio.textContent += ` · atualização há ${Math.floor((Date.now() - ultimaAtualizacao) / 1000)}s`;
    if (etapa === 'modelo' && Date.now() - ultimaAtualizacao >= (div.dataset.progressAt ? RESPONSE_WAIT_NOTICE_MS : espera.prazo) && !div.classList.contains('typing-slow')) {
      div.classList.add('typing-slow');
      detalhe.textContent = div.dataset.progressAt ? 'Sem novas atualizações de progresso. Use Parar para cancelar.' : 'A API não informou o estado deste pedido. Use Parar para cancelar.';
      scrollChat();
    }
  };
  atualizaRelogioEspera = tick;
  tick(); cronometroEspera = window.setInterval(tick, 1000);
  el('atividade-espera').appendChild(div);
  scrollChat();
}

function mostraConexaoDaRequisicao() {
  const indicador = el('typing-indicator');
  if (!indicador) return;
  q('.typing-etapa', indicador).textContent = 'Conexão aberta';
  q('.typing-detalhe', indicador).textContent = 'A API ainda não informou o estado do pedido.';
}

// Progresso do mesmo pedido em return_progress, sem associar atividade de outros clientes.
function mostraProgressoDoPrompt(p) {
  const indicador = el('typing-indicator');
  const total = Number(p?.total), processados = Number(p?.processed), cache = Number(p?.cache) || 0;
  if (!indicador || !Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(processados) || processados < 0 || processados > total) return;
  // O processed do llama.cpp já inclui o cache; somá-lo de novo inventava progresso.
  const feito = processados, percentual = Math.floor(feito / total * 100);
  indicador.dataset.progressAt = String(Date.now());
  indicador.classList.remove('typing-slow');
  q('.typing-etapa', indicador).textContent = feito === total ? 'Contexto processado' : 'Lendo o contexto';
  q('.typing-detalhe', indicador).textContent = feito === total ? 'Esperando os primeiros tokens da resposta.' : 'Progresso informado pela API.';
  setAppTitle(feito === total ? 'aguardando resposta…' : 'lendo o contexto…');
  mostraAtividade(feito === total ? 'Aguardando a resposta' : 'Lendo o contexto', feito === total ? '' : `${percentual}%`);
  let linha = q<HTMLElement>('.typing-progresso', indicador);
  // div, e não span: `.typing-indicator > span` transforma todo span filho em pontinho piscando.
  if (!linha) { linha = document.createElement('div'); linha.className = 'typing-progresso'; (q<HTMLElement>('.typing-nota', indicador) || indicador).appendChild(linha); }
  linha.textContent = `${percentual}% · ${feito.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')} tokens`;
  if (Number.isSafeInteger(cache) && cache > 0 && cache <= feito) linha.textContent += ` · ${cache.toLocaleString('pt-BR')} em cache`;
  let barra = q<HTMLProgressElement>('.typing-bar', indicador);
  if (!barra) { barra = document.createElement('progress'); barra.className = 'typing-bar'; barra.setAttribute('aria-label', 'Leitura do contexto'); q('.typing-nota', indicador).appendChild(barra); }
  barra.max = total; barra.value = feito;
  atualizaRelogioEspera?.();
}

function hideTyping() {
  atualizaRelogioEspera = null;
  if (cronometroEspera) { clearInterval(cronometroEspera); cronometroEspera = 0; }
  const indicador = el('typing-indicator');
  if (indicador) indicador.remove();
}

function truncate(str, max) {
  if (typeof str !== 'string') str = String(str);
  return str.length > max ? str.slice(0, max) + `\n… (truncated, ${str.length} characters)` : str;
}

// Formata para o modelo a janela de linhas que o processo main já recortou. O recorte
// acontece lá (só as linhas pedidas cruzam o IPC); aqui fica apenas a apresentação:
// cabeçalho com a faixa lida e rodapé dizendo como pedir a continuação.
// Recorta pelo MEIO preservando início e fim (o erro costuma estar no fim da saída).
// O marcador é parâmetro porque este corte tem DOIS públicos: o resultado que vai ao modelo,
// onde ele precisa saber em inglês que faltou pedaço e como pedir de novo, e um rótulo da
// interface, onde só cabem reticências — a mensagem longa virava duas linhas dentro do chip.
function clipMiddle(str, max, marcador = null) {
  str = String(str || '');
  if (str.length <= max) return str;
  const head = Math.floor(max * 0.35), tail = max - head;
  const meio = marcador ? marcador(str.length - max) : '…';
  return str.slice(0, head) + meio + str.slice(-tail);
}

// Saída de comando encurtada para o MODELO: sem dizer o que fazer, ele repetia o comando
// despejando em arquivo para reler em pedaços.
// --------------------------------------------------------------------------
//  Definição das Ferramentas expostas ao modelo
// --------------------------------------------------------------------------
// Cada caractere daqui vai ao modelo em TODA requisição: descrição que repete o prompt de
// sistema, ou que narra o óbvio, é custo fixo sem retorno. O que fica é o que muda a chamada
// que o modelo faz (quando usar, qual parâmetro, o que o resultado significa).
const tools = [
  delegateTasksTool,
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'Lists a folder: subfolders end with "/", files show their size. recursive=true lists every project file grouped by folder (dependency/build folders skipped). Use instead of dir/ls/find.',
      parameters: {
        type: 'object',
        properties: {
          subpath: { type: 'string', description: 'Folder relative to the workspace (default: root).' },
          recursive: { type: 'boolean', description: 'All files below subpath (cap 5000).' },
          pattern: { type: 'string', description: 'Glob filter on file names/paths, e.g. "*.test.ts", "src/**/*.css".' }
        }
      }
    }
  },
  readFileTool,
  readResultTool,
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Creates a file, or REPLACES an existing one entirely (it must have been read, and unchanged since). ' +
        'To change part of a file use edit_file: rewriting pays output tokens for every unchanged line, and a long ' +
        'output can be cut off midway, truncating the file.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Path of the file.' },
          content: { type: 'string', description: 'Complete file content.' }
        },
        required: ['filename', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'The DEFAULT way to change an existing file: replaces old_text with new_text and keeps the rest. ' +
        'Copy old_text from the file with enough context to be unique; differences only in indentation or ' +
        'whitespace are tolerated when the match is unique, and new_text is re-indented to the file. For several ' +
        'changes in one file pass edits (applied in order, all-or-nothing) instead of calling it repeatedly. On ' +
        'failure nothing changes: fix old_text from current_excerpt/difference (replacement_present=true means ' +
        'new_text is already there — check before retrying).',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Path of the file to edit.' },
          old_text: { type: 'string', description: 'Snippet to replace, copied from the file.' },
          new_text: { type: 'string', description: 'Replacement ("" deletes the snippet).' },
          replace_all: { type: 'boolean', description: 'Replace every exact occurrence.' },
          edits: {
            type: 'array',
            description: 'Several replacements in this file, instead of old_text/new_text.',
            items: {
              type: 'object',
              properties: {
                old_text: { type: 'string' },
                new_text: { type: 'string' },
                replace_all: { type: 'boolean' }
              },
              required: ['old_text', 'new_text']
            }
          }
        },
        required: ['filename']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Searches file contents (literal, or regex=true) and returns matches grouped by file: "N:" is a ' +
        'matching line, "N-" is context. Far cheaper than reading files to find something. Skips node_modules, ' +
        'dist, .git and binaries. output_mode "files" lists matching files with counts and "count" only totals — ' +
        'use them to scope a broad search. If the total is far above what is shown, refine instead of paging.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text to find (a regular expression if regex=true).' },
          regex: { type: 'boolean' },
          case_sensitive: { type: 'boolean' },
          file_pattern: { type: 'string', description: 'Glob, e.g. *.ts or src/**/*.test.js.' },
          context_lines: { type: 'integer', description: 'Lines around each match (default 2, max 20).' },
          output_mode: { type: 'string', enum: ['content', 'files', 'count'], description: 'Default "content".' },
          offset: { type: 'integer', description: 'Skip N matches (from "continue with offset").' },
          max_results: { type: 'number', description: 'Default 60, max 200.' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_definitions',
      description: 'Lists the definitions of a source file, or of every source file in a folder: functions, classes, ' +
        'methods and types, each with its line number, without the bodies. Use it to learn a large file or an ' +
        'unfamiliar folder before reading, then read_file only the part you need (offset or query).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File or folder (default: workspace root).' },
          pattern: { type: 'string', description: 'Glob filter inside a folder, e.g. "src/**/*.ts".' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_directory',
      description: 'Creates a folder and any missing parents.',
      parameters: {
        type: 'object',
        properties: { dirname: { type: 'string', description: 'Folder path, e.g. src/components.' } },
        required: ['dirname']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Deletes a file. ONLY when the user asked for it, or for a temporary file you created — ' +
        'never to "start over" after a failed edit.',
      parameters: {
        type: 'object',
        properties: { filename: { type: 'string', description: 'Path of the file.' } },
        required: ['filename']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'execute_command',
      description: 'Runs a command in the workspace and returns exit code, stdout and stderr. Servers and watchers ' +
        'go to the BACKGROUND by themselves once ready and return a PID — do not append "&". Shell: cmd.exe on ' +
        'Windows (chain with & or &&; ";" breaks the command), bash elsewhere. For quotes, regexes or inline ' +
        'scripts pass the executable in command and each argument in args: no shell parsing, no temp files. ' +
        'Avoid sudo and interactive prompts.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command, or the executable when args is given.' },
          args: { type: 'array', items: { type: 'string' }, description: 'Literal arguments; any value (even []) disables the shell. Use shell mode for .cmd/.bat.' }
        },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_process_output',
      description: 'Output collected so far from a background process.',
      parameters: {
        type: 'object',
        properties: { pid: { type: 'number', description: 'PID from execute_command.' } },
        required: ['pid']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'wait_for_process',
      description: 'WAITS for a background process to exit and returns its exit code and output — one call ' +
        'instead of polling read_process_output. Not for servers: they never exit.',
      parameters: {
        type: 'object',
        properties: {
          pid: { type: 'number', description: 'PID from execute_command.' },
          timeout_ms: { type: 'number', description: 'Default 120000, max 600000.' }
        },
        required: ['pid']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_processes',
      description: 'Lists managed processes, running and finished. Check it before starting another server.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'stop_process',
      description: 'Stops a background process and its children.',
      parameters: {
        type: 'object',
        properties: { pid: { type: 'number', description: 'PID from execute_command.' } },
        required: ['pid']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'http_request',
      description: 'Makes an HTTP request and returns status, key headers and body. To validate an API check the ' +
        'status AND the body, and try an invalid input too.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full URL, e.g. http://localhost:3000/api/items.' },
          method: { type: 'string', description: 'Default GET.' },
          headers: { type: 'object' },
          body: { type: 'string', description: 'Request body; JSON content-type is assumed when it looks like JSON.' },
          timeout_ms: { type: 'number', description: 'Default 15000.' }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'capture_page',
      description: 'Opens a URL in a hidden browser, waits for the page to settle (requests done, no loading ' +
        'indicator, animations over; up to 8 s), takes a SCREENSHOT and returns title, visible text, console ' +
        'errors and failed requests. Use it to verify pages you built and to catch JS errors that never reach the ' +
        'terminal. The server must be running. For games, controls and anything that moves, use steps: one ' +
        'screenshot cannot show movement.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'http(s) URL, or the path of an HTML file in the project.' },
          width: { type: 'number', description: 'Default 1280.' },
          height: { type: 'number', description: 'Default 800.' },
          wait_ms: { type: 'number', description: 'Extra wait after the page settles (default 0).' },
          full_page: { type: 'boolean', description: 'Whole page instead of the first fold — needed to validate a layout.' },
          crop_selector: { type: 'string', description: 'CSS element to crop and send at FULL size. Use it for detail (alignment, spacing, overlap): such defects vanish in the scaled-down full screenshot.' },
          selector: { type: 'string', description: 'Wait for this CSS selector before capturing.' },
          script: { type: 'string', description: 'JavaScript run on the page before capturing (click, fill, measure); "return" a value to get it back.' },
          steps: {
            type: 'array',
            description: 'Use the page over time with REAL mouse/keyboard input, after the script. Steps run in order; frames ' +
              'are screenshots spread over the step, returned as ONE numbered grid, and eval values are logged at the end of the step.',
            items: {
              type: 'object',
              properties: {
                click: { type: 'string', description: 'CSS selector, or "x,y" in viewport pixels.' },
                key: { type: 'string', description: 'DOM key name: "ArrowUp", "w", " ", "Enter"…' },
                keys: { type: 'array', items: { type: 'string' }, description: 'Keys held together.' },
                hold_ms: { type: 'number', description: 'How long the key(s) stay pressed (max 15000).' },
                type: { type: 'string', description: 'Text typed into the focused field.' },
                wait_ms: { type: 'number', description: 'Wait after the step.' },
                eval: { type: 'string', description: 'JS expression read at the end of the step, e.g. "player.speed".' },
                frames: { type: 'number', description: 'Screenshots spread over this step (max 8 in total).' }
              }
            }
          }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description: 'Asks the user and WAITS for the answer, shown with clickable options. Only for genuine ' +
        'ambiguity where the readings lead to different work — never for what the project can answer, nor to ' +
        'ask permission for what you were asked to do. One question with 2-4 concrete options; do the ' +
        'independent work first. If the user skips, decide, state the assumption and carry on.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, description: 'Short labels, 2-4 real alternatives. Omit for a free-text answer.' },
          multi_select: { type: 'boolean' },
          header: { type: 'string', description: 'Card label, up to 24 characters.' }
        },
        required: ['question']
      }
    }
  }
];

// Ferramentas de web — incluídas só quando a busca na web está ativada nas configurações
const webTools = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Searches the web and returns the results (title, URL and snippet) AND the TEXT ' +
        'already extracted from the first pages, under "paginas". Most of the time the answer is right ' +
        'there and no follow-up fetch_url is needed. It tries several search engines in turn until one ' +
        'responds. Use simple, specific terms — avoid quotes and operators such as site:, which usually ' +
        'return nothing.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search terms' },
          max_results: { type: 'number', description: 'How many results (1-10, default 5)' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: 'Downloads a web page and returns its content as readable text. ' +
        'Use it to read a result returned by web_search.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full URL of the page to read' }
        },
        required: ['url']
      }
    }
  }
];

// Ferramentas dos servidores MCP no formato da API, com o nome na convenção do Claude Code
// (mcp__servidor__ferramenta): não colide com as nativas e diz ao modelo de onde ela vem.
let mcpEstado: McpEstado[] = [];
let mcpFerramentas = [];
const mcpRota = new Map<string, { server: string; tool: string; readOnly: boolean }>();
// Ferramentas de servidor grande: ficam fora do payload até o modelo carregá-las.
const mcpAdiadas = new Map<string, FerramentaAdiada>();
let mcpDeferCfg: Record<string, boolean | undefined> = {};

const slugMcp = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, '_');
function aplicaEstadoMcp(estado: McpEstado[]) {
  mcpEstado = estado || [];
  mcpFerramentas = [];
  mcpRota.clear();
  mcpAdiadas.clear();
  for (const s of mcpEstado) {
    if (s.status !== 'ok') continue;
    const inicio = mcpFerramentas.length;
    for (const f of s.tools || []) {
      let nome = `mcp__${slugMcp(s.name)}__${slugMcp(f.name)}`.slice(0, 64);
      for (let n = 2; mcpRota.has(nome); n++) nome = nome.slice(0, 60) + '_' + n;
      mcpRota.set(nome, { server: s.name, tool: f.name, readOnly: f.annotations?.readOnlyHint === true });
      // $schema/$id não descrevem parâmetro nenhum e há servidor de modelo que recusa a
      // requisição inteira ao montar a gramática com eles.
      const params = { ...(f.inputSchema && typeof f.inputSchema === 'object' ? f.inputSchema : {}), type: 'object' };
      delete params.$schema; delete params.$id;
      if (!params.properties) params.properties = {};
      // Vai em TODA requisição: descrição de servidor MCP chega a ter páginas.
      const desc = String(f.description || f.annotations?.title || f.name);
      mcpFerramentas.push({ type: 'function', function: { name: nome, description: desc.length > 1024 ? desc.slice(0, 1023) + '…' : desc, parameters: params } });
      TOOL_META[nome] = { icon: 'puzzle', label: `${s.name} · ${f.annotations?.title || f.name}`, tom: 'agente' };
    }
    const doServidor = mcpFerramentas.slice(inicio);
    const tokens = JSON.stringify(doServidor).length / charsPorToken();
    const forcado = mcpDeferCfg[s.name];
    if (forcado === true || (forcado !== false && tokens > MCP_ADIAR_ACIMA_TOKENS)) {
      for (const t of doServidor) {
        const rota = mcpRota.get(t.function.name);
        mcpAdiadas.set(t.function.name, { nome: t.function.name, server: s.name, tool: rota.tool, description: t.function.description });
      }
    }
  }
  renderMcpStatus();
}

// Diretas + as adiadas que ESTE chat já carregou, na ordem em que foram carregadas: o que entra
// vai para o fim da lista, e o começo do prompt (cache de prefixo) não muda.
function ferramentasMcpDoChat(chat?: Chat) {
  const diretas = mcpFerramentas.filter(t => !mcpAdiadas.has(t.function.name));
  if (!mcpAdiadas.size) return diretas;
  const porNome = new Map(mcpFerramentas.map(t => [t.function.name, t]));
  const carregadas = (chat?.mcpCarregadas || []).filter(n => mcpAdiadas.has(n)).map(n => porNome.get(n));
  const carregador = { type: 'function', function: { name: 'load_mcp_tools', description: descricaoDoCarregador([...mcpAdiadas.values()]), parameters: SCHEMA_CARREGADOR } };
  return [...diretas, carregador, ...carregadas];
}

function marcaMcpCarregada(chat: Chat, nomes: string[]) {
  const atuais = chat.mcpCarregadas || (chat.mcpCarregadas = []);
  for (const n of nomes) if (mcpAdiadas.has(n) && !atuais.includes(n)) atuais.push(n);
}

function carregaFerramentasMcp(chat: Chat, args) {
  const diretas = mcpFerramentas.filter(t => !mcpAdiadas.has(t.function.name)).map(t => {
    const rota = mcpRota.get(t.function.name);
    return { nome: t.function.name, server: rota.server, tool: rota.tool, description: t.function.description };
  });
  const { carregar, jaDisponiveis, naoAchadas, servidorInteiro } = resolveCarga(args || {}, [...mcpAdiadas.values()], diretas);
  const antes = new Set(chat.mcpCarregadas || []);
  marcaMcpCarregada(chat, carregar.map(f => f.nome));
  return respostaDaCarga(carregar, naoAchadas, antes, jaDisponiveis, servidorInteiro);
}

let mcpEntrando = '';
let mcpConectando: string[] = [];
let mcpEditando: string | null = null;

// A lista mostra o que está no FORMULÁRIO (ainda não salvo); o estado de conexão vem do que
// foi salvo e sincronizado. O textarea do JSON continua sendo a fonte: o editor visual só o
// reescreve, então colar JSON à mão e usar os botões nunca discordam.
function mcpDoFormulario(): { servers: Record<string, any>; erro?: string } {
  try { return { servers: parseMcpConfig(el('input-mcp')?.value) }; } catch (e) { return { servers: {}, erro: e.message }; }
}

function mcpSalvos(): Record<string, any> {
  try { return parseMcpConfig(state.settings.mcpConfig); } catch { return {}; }
}

function gravaMcpNoFormulario(servers: Record<string, any>) {
  const t = el('input-mcp');
  t.value = Object.keys(servers).length ? JSON.stringify({ mcpServers: servers }, null, 2) : '';
  t.dispatchEvent(new Event('input', { bubbles: true }));
}

function partesDoComando(linha: string): string[] {
  const partes: string[] = [];
  let atual = '', aspas = '', aberta = false;
  for (const c of String(linha || '').trim()) {
    if (aspas) { if (c === aspas) aspas = ''; else atual += c; }
    else if (c === '"' || c === "'") { aspas = c; aberta = true; }
    else if (/\s/.test(c)) { if (atual || aberta) partes.push(atual); atual = ''; aberta = false; }
    else atual += c;
  }
  if (atual || aberta) partes.push(atual);
  return partes;
}

const parteComAspas = (p: string) => !p ? '""' : !/[\s"']/.test(p) ? p : p.includes('"') ? `'${p}'` : `"${p}"`;

function linhaDoComando(cfg: any) {
  return [cfg.command, ...(Array.isArray(cfg.args) ? cfg.args : [])].map(a => parteComAspas(String(a))).join(' ');
}

function leParesDeLinhas(texto: string, sep: string, rotulo: string): Record<string, string> {
  const pares: Record<string, string> = {};
  for (const bruta of String(texto || '').split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha) continue;
    const i = linha.indexOf(sep);
    if (i <= 0) throw new Error(`${rotulo}: a linha "${linha}" precisa ser no formato ${sep === '=' ? 'NOME=valor' : 'Nome: valor'}.`);
    pares[linha.slice(0, i).trim()] = linha.slice(i + 1).trim();
  }
  return pares;
}

const escreveParesEmLinhas = (obj: any, sep: string) => obj && typeof obj === 'object' ? Object.entries(obj).map(([k, v]) => `${k}${sep}${v}`).join('\n') : '';

function tipoMcpEscolhido(): string {
  return q<HTMLInputElement>('input[name="mcp-tipo"]:checked')?.value || 'local';
}

function mostraCamposMcp() {
  const tipo = tipoMcpEscolhido();
  for (const grupo of document.querySelectorAll<HTMLElement>('[data-mcp-campo]')) grupo.hidden = !grupo.dataset.mcpCampo.split(' ').includes(tipo);
  el('btn-mcp-ok').textContent = tipo === 'json' ? 'Importar' : mcpEditando ? 'Aplicar' : 'Adicionar';
}

function abreFormMcp(nome: string | null) {
  const cfg = nome ? mcpDoFormulario().servers[nome] || {} : {};
  mcpEditando = nome;
  el('mcp-form-titulo').textContent = nome ? `Editar "${nome}"` : 'Novo servidor';
  el('mcp-tipo-json').hidden = !!nome;
  const tipo = cfg.url ? 'remoto' : 'local';
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="mcp-tipo"]')) r.checked = r.value === tipo;
  el('mcp-nome').value = nome || '';
  el('mcp-comando').value = cfg.command ? linhaDoComando(cfg) : '';
  el('mcp-env').value = escreveParesEmLinhas(cfg.env, '=');
  el('mcp-url').value = cfg.url || '';
  el('mcp-headers').value = escreveParesEmLinhas(cfg.headers, ': ');
  el('mcp-tools').value = Array.isArray(cfg.tools) ? cfg.tools.join(', ') : '';
  el('mcp-colar').value = '';
  el('mcp-form-erro').hidden = true;
  el('mcp-form').hidden = false;
  el('btn-mcp-add').hidden = true;
  mostraCamposMcp();
  el('mcp-form').scrollIntoView({ block: 'nearest' });
  el('mcp-nome').focus();
}

function fechaFormMcp() {
  mcpEditando = null;
  el('mcp-form').hidden = true;
  el('btn-mcp-add').hidden = false;
}

function aplicaFormMcp() {
  const erro = (m: string) => { const p = el('mcp-form-erro'); p.textContent = m; p.hidden = false; };
  const { servers, erro: invalido } = mcpDoFormulario();
  if (invalido) return erro(`O JSON em "Editar como JSON" tem um erro; corrija antes: ${invalido.replace(/^MCP: /, '')}`);
  const tipo = tipoMcpEscolhido();
  if (tipo === 'json') {
    let novos: Record<string, any>;
    try { novos = parseMcpConfig(el('mcp-colar').value); } catch (e) { return erro(e.message.replace(/^MCP: /, '')); }
    const nomes = Object.keys(novos);
    if (!nomes.length) return erro('Cole o JSON do servidor.');
    gravaMcpNoFormulario({ ...servers, ...novos });
    fechaFormMcp();
    notifica(nomes.length === 1 ? `Servidor "${nomes[0]}" importado. Salve para conectar.` : `${nomes.length} servidores importados. Salve para conectar.`, 'ok');
    return;
  }
  const nome = el('mcp-nome').value.trim();
  if (!nome) return erro('Dê um nome ao servidor.');
  if (nome !== mcpEditando && servers[nome]) return erro(`Já existe um servidor chamado "${nome}".`);
  // Começa do que já existia: campos que o formulário não mostra (defer, disabled…) ficam.
  const cfg = { ...(mcpEditando ? servers[mcpEditando] : {}) };
  try {
    if (tipo === 'local') {
      const partes = partesDoComando(el('mcp-comando').value);
      if (!partes.length) return erro('Informe o comando que inicia o servidor.');
      delete cfg.url; delete cfg.headers;
      if (cfg.type && cfg.type !== 'stdio') delete cfg.type;
      cfg.command = partes[0];
      if (partes.length > 1) cfg.args = partes.slice(1); else delete cfg.args;
      const env = leParesDeLinhas(el('mcp-env').value, '=', 'Variáveis de ambiente');
      if (Object.keys(env).length) cfg.env = env; else delete cfg.env;
    } else {
      const url = el('mcp-url').value.trim();
      if (!/^https?:\/\/\S+$/i.test(url)) return erro('A URL precisa começar com http:// ou https://.');
      delete cfg.command; delete cfg.args; delete cfg.env;
      if (cfg.type === 'stdio') delete cfg.type;
      cfg.url = url;
      const headers = leParesDeLinhas(el('mcp-headers').value, ':', 'Cabeçalhos');
      if (Object.keys(headers).length) cfg.headers = headers; else delete cfg.headers;
    }
  } catch (e) { return erro(e.message); }
  const ferramentas = el('mcp-tools').value.split(',').map(t => t.trim()).filter(Boolean);
  if (ferramentas.length) cfg.tools = ferramentas; else delete cfg.tools;
  // Renomear mantém a posição do servidor na lista.
  const novos: Record<string, any> = {};
  if (mcpEditando) for (const [k, v] of Object.entries(servers)) novos[k === mcpEditando ? nome : k] = k === mcpEditando ? cfg : v;
  else Object.assign(novos, servers, { [nome]: cfg });
  gravaMcpNoFormulario(novos);
  fechaFormMcp();
}

function alteraServidorMcp(nome: string, muda: (servers: Record<string, any>) => void) {
  const { servers, erro } = mcpDoFormulario();
  if (erro) { notifica(erro, 'erro'); return; }
  muda(servers);
  gravaMcpNoFormulario(servers);
}

function estadoDoServidorMcp(nome: string, cfg: any, salvo: any) {
  type Acao = { rotulo: string; titulo: string; fn: () => void; ocupado?: boolean };
  const s = mcpEstado.find(x => x.name === nome);
  const pendente = JSON.stringify(cfg) !== JSON.stringify(salvo);
  if (cfg.disabled) return { tom: 'off', texto: pendente && s && s.status !== 'desligado' ? '○ desligado — salve para aplicar' : '○ desligado' };
  if (!salvo) return { tom: 'novo', texto: '◌ novo — salve para conectar' };
  if (pendente) return { tom: 'novo', texto: '◌ alterado — salve para aplicar' };
  if (mcpConectando.includes(nome)) return { tom: 'novo', texto: '… conectando' };
  if (!s) return { tom: 'novo', texto: '◌ ainda não conectado' };
  if (s.status === 'ok') {
    const chars = JSON.stringify(mcpFerramentas.filter(t => mcpRota.get(t.function.name)?.server === s.name)).length;
    const tokens = Math.round(chars / charsPorToken()), qtd = s.total && s.total !== s.tools.length ? `${s.tools.length} de ${s.total} ferramenta(s)` : `${s.tools.length} ferramenta(s)`;
    const adiado = [...mcpAdiadas.values()].some(f => f.server === s.name);
    const custo = adiado
      ? `carregadas sob demanda (~${Math.round(descricaoDoCarregador([...mcpAdiadas.values()].filter(f => f.server === s.name)).length / charsPorToken()).toLocaleString('pt-BR')} tokens por mensagem em vez de ~${tokens.toLocaleString('pt-BR')})`
      : `~${tokens.toLocaleString('pt-BR')} tokens por mensagem`;
    const alerta = (!adiado && tokens > MCP_TOKENS_ALERTA ? ' — caro: em Editar, escolha só as ferramentas que usa' : '') + (s.missing?.length ? ` · não encontradas: ${s.missing.join(', ')}` : '');
    const acao: Acao | undefined = s.oauth ? { rotulo: 'Sair', titulo: `Apagar o login guardado de ${s.name}`, fn: () => sairMcp(s.name) } : undefined;
    return { tom: 'ok', texto: `● ${qtd}, ${custo}${alerta}`, acao };
  }
  if (s.status === 'desligado') return { tom: 'off', texto: '○ desligado' };
  if (s.status === 'login') return {
    tom: 'login', texto: mcpEntrando === s.name ? '… aguardando o login no navegador' : '◇ precisa entrar',
    acao: { rotulo: mcpEntrando === s.name ? 'Entrando…' : 'Entrar', titulo: `Abrir o navegador para autorizar ${s.name}`, fn: () => entrarMcp(s.name), ocupado: !!mcpEntrando } as Acao
  };
  return { tom: 'erro', texto: `⚠ ${String(s.error || 'falhou').split('\n')[0]}` };
}

function renderMcpStatus() {
  const box = el('mcp-status');
  if (!box) return;
  const { servers, erro } = mcpDoFormulario();
  if (erro) {
    const p = document.createElement('p'); p.className = 'mcp-vazio mcp-invalido';
    p.textContent = `${erro.replace(/^MCP: /, '')} Corrija em "Editar como JSON".`;
    box.replaceChildren(p);
    return;
  }
  const nomes = Object.keys(servers);
  if (!nomes.length) {
    const p = document.createElement('p'); p.className = 'mcp-vazio';
    p.textContent = 'Nenhum servidor ainda. Clique em Adicionar e informe o comando, a URL ou cole o JSON do README do servidor.';
    box.replaceChildren(p);
    return;
  }
  const salvos = mcpSalvos();
  box.replaceChildren(...nomes.map(nome => {
    const cfg = servers[nome], estado = estadoDoServidorMcp(nome, cfg, salvos[nome]);
    const card = document.createElement('div'); card.className = 'mcp-card'; card.dataset.server = nome; card.dataset.estado = estado.tom;
    const topo = document.createElement('div'); topo.className = 'mcp-card-topo';
    const titulo = document.createElement('div'); titulo.className = 'mcp-card-nome';
    const forte = document.createElement('strong'); forte.textContent = nome;
    const tipo = document.createElement('span'); tipo.className = 'mcp-tipo'; tipo.textContent = cfg.url ? 'remoto' : 'local';
    titulo.append(forte, tipo);
    const chave = document.createElement('label'); chave.className = 'switch'; chave.title = cfg.disabled ? 'Ligar este servidor' : 'Desligar este servidor';
    const caixa = document.createElement('input'); caixa.type = 'checkbox'; caixa.checked = !cfg.disabled; caixa.setAttribute('aria-label', `Ligar ${nome}`);
    caixa.addEventListener('change', () => alteraServidorMcp(nome, s => { if (caixa.checked) delete s[nome].disabled; else s[nome].disabled = true; }));
    const trilho = document.createElement('span'); trilho.className = 'switch-slider';
    chave.append(caixa, trilho);
    const editar = document.createElement('button'); editar.type = 'button'; editar.className = 'mcp-btn'; editar.textContent = 'Editar';
    editar.addEventListener('click', () => abreFormMcp(nome));
    const remover = document.createElement('button'); remover.type = 'button'; remover.className = 'mcp-btn mcp-btn-perigo'; remover.textContent = 'Remover';
    remover.title = 'Tira da lista. Só vale ao salvar: fechar sem salvar desfaz.';
    remover.addEventListener('click', () => { if (mcpEditando === nome) fechaFormMcp(); alteraServidorMcp(nome, s => { delete s[nome]; }); });
    topo.append(titulo, chave, editar, remover);
    const alvo = document.createElement('code'); alvo.className = 'mcp-card-alvo'; alvo.textContent = cfg.url || linhaDoComando(cfg);
    const linha = document.createElement('div'); linha.className = 'mcp-linha';
    const texto = document.createElement('span'); texto.className = 'mcp-estado'; texto.textContent = estado.texto;
    linha.appendChild(texto);
    if (estado.acao) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'mcp-acao'; b.textContent = estado.acao.rotulo; b.title = estado.acao.titulo; b.disabled = !!estado.acao.ocupado;
      b.addEventListener('click', estado.acao.fn); linha.appendChild(b);
    }
    card.append(topo, alvo, linha);
    return card;
  }));
}

async function entrarMcp(nome: string) {
  if (mcpEntrando) return;
  mcpEntrando = nome; renderMcpStatus();
  try {
    const r = await window.electronAPI.mcpLogin(nome);
    mcpEntrando = ''; aplicaEstadoMcp(r.estado);
    if (!r.success) notifica(`MCP: o login em "${nome}" não foi concluído — ${String(r.error || 'erro desconhecido').split('\n')[0]}`, 'erro');
    else notifica(`MCP: login em "${nome}" concluído.`, 'ok');
  } catch (e) { mcpEntrando = ''; renderMcpStatus(); notifica(`MCP: o login em "${nome}" falhou — ${e.message}`, 'erro'); }
}

async function sairMcp(nome: string) {
  const r = await window.electronAPI.mcpLogout(nome);
  aplicaEstadoMcp(r.estado);
}

async function sincronizaMcp() {
  let servers = {};
  try { servers = parseMcpConfig(state.settings.mcpConfig); } catch (e) { notifica(e.message, 'erro'); return; }
  const nomes = Object.keys(servers);
  mcpDeferCfg = Object.fromEntries(nomes.map(n => [n, typeof servers[n].defer === 'boolean' ? servers[n].defer : undefined]));
  if (!nomes.length && !mcpEstado.length) return;
  mcpConectando = nomes.filter(n => !servers[n].disabled && !mcpEstado.some(s => s.name === n && s.status === 'ok'));
  renderMcpStatus();
  const paraDeOuvir = window.electronAPI.onMcpChanged(estado => {
    mcpConectando = mcpConectando.filter(n => estado.some(s => s.name === n && s.status === 'conectando'));
    aplicaEstadoMcp(estado);
  });
  try { aplicaEstadoMcp(await window.electronAPI.mcpSync(servers)); } finally { paraDeOuvir(); mcpConectando = []; renderMcpStatus(); }
  for (const s of mcpEstado) if (s.status === 'erro') notifica(`MCP: o servidor "${s.name}" não conectou — ${String(s.error || '').split('\n')[0]}`, 'erro');
  else if (s.status === 'login') notifica(`MCP: o servidor "${s.name}" pede login. Em Configurações → Servidores MCP, clique em Entrar.`);
}

// Monta a lista de ferramentas disponíveis conforme as configurações
function activeTools(chat?: Chat) {
  const base = [...tools, ...(state.settings.webSearch ? webTools : []), ...(visionEnabled() ? imageTools : []), ...(visionEnabled() && state.settings.computerUse === true ? computerTools : [])];
  return mcpFerramentas.length ? [...base, ...ferramentasMcpDoChat(chat)] : base;
}

// --------------------------------------------------------------------------
//  Visão: devolver o print do capture_page para o modelo
// --------------------------------------------------------------------------
// Mandar image_url para um modelo que só entende texto faz o servidor recusar a
// requisição inteira, então o reenvio depende do endpoint ANUNCIAR um modelo
// multimodal (campo "capabilities" do /v1/models). Sem isso, o print continua
// sendo salvo e mostrado ao usuário — só não volta para o modelo.
let modelSupportsVision = false;
// caminho do png -> data URL, para não reler o disco a cada requisição. O teto existe
// porque cada entrada é uma imagem inteira em base64 (centenas de KB) e uma sessão longa
// acumularia dezenas delas em memória sem nunca usar de novo — só a janela de visão (até
// VISAO_TETO_IMAGENS) volta ao modelo, e o hydrateShots relê do disco o que faltar. Menor que
// a janela, o cache despejaria uma imagem que ainda vai no payload e ela sumiria do prefixo.
const shotCache = new Map();
const CACHE_IMAGENS_MAX = VISAO_TETO_IMAGENS * 2;
function guardaNoCacheDeImagens(caminho, dataUrl) {
  if (!caminho || !dataUrl) return;
  shotCache.set(caminho, dataUrl);
  for (const antigo of shotCache.keys()) {
    if (shotCache.size <= CACHE_IMAGENS_MAX) break;
    shotCache.delete(antigo);
  }
}
let ultimaPoda = 0;          // quantos resultados o último payload encurtou
let avisouPoda = false;      // o aviso de compactação é dado uma vez por conversa, não por turno
let ultimoSystemChars = 0;   // tamanho do prompt de sistema atual, descontado do orçamento do histórico
let ultimoToolsChars = 0;    // idem para as definições das ferramentas, que também vão em toda requisição
let ultimasImagens = 0;      // imagens do último payload: custam tokens de visão que o texto não conta

// Caracteres por token medidos contra o que o servidor COBROU (usage.prompt_tokens), por
// modelo. O 3,5 fixo errava para os dois lados conforme o conteúdo — 99 mil estimados para
// 123 mil reais num chat de código —, e errar para menos é o que faz o servidor recusar
// por excesso de contexto. Média móvel, para um turno atípico não dominar.
let razaoCalibrada = 0, razaoDoModelo = '';
function charsPorToken() {
  return razaoDoModelo === state.settings.model && razaoCalibrada ? razaoCalibrada : CHARS_PER_TOKEN;
}
function calibraTokens(chars, tokens) {
  if (!(chars > 0 && tokens > 0)) return;
  // Fora dessa faixa é contagem estranha do servidor (só os tokens novos, sem os do cache,
  // por exemplo), não texto real: aceitar afrouxaria a poda justamente quando ela importa.
  const r = chars / tokens;
  if (r < 1.2 || r > 5) return;
  if (razaoDoModelo !== state.settings.model) { razaoDoModelo = state.settings.model; razaoCalibrada = 0; }
  razaoCalibrada = razaoCalibrada ? razaoCalibrada * 0.6 + r * 0.4 : r;
}

// Tudo o que não é histórico: resposta, prompt de sistema, definições das ferramentas e a
// folga do template. As ferramentas ficavam de fora (~3 mil tokens em toda requisição), e
// a resposta reservava o maxTokens inteiro: com 650 mil configurados — maior que qualquer
// n_ctx local — o histórico ficava só com o piso e era compactado cedo demais.
function reservaTokens(ctx) {
  const resposta = Math.min(state.settings.maxTokens || 4096, Math.floor(ctx * RESPOSTA_MAX_FRACAO));
  return resposta + Math.ceil((ultimoSystemChars + ultimoToolsChars + ultimoRaciocinioChars) / charsPorToken()) + CONTEXT_MARGIN_TOKENS
    + ultimasImagens * TOKENS_POR_IMAGEM;
}
// Aperto extra da poda depois que o servidor recusou por excesso de contexto (vale até o
// fim da execução, zerado a cada mensagem nova).
let apertoPoda = 1;

function visionEnabled() {
  return !!(state.settings.visionFeedback && modelSupportsVision);
}

function detectVision(json, modelId) {
  modelSupportsVision = supportsVision(json, modelId);
  if (!modelSupportsVision && modelId && !declaresInputs(json, modelId)) void sondaVisao(state.settings.apiUrl, state.settings.apiKey, modelId);
}

// Uma imagem de 8×8 com max_tokens 1: modelo de texto recusa a requisição (400/500) e o de visão
// responde 200. Custa uma requisição por endpoint+modelo — o resultado fica guardado, e só
// falha de rede ou 5xx de servidor fora do ar deixam para tentar de novo.
const PNG_SONDA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC';
const sondasDeVisao = new Map<string, Promise<boolean | null>>();
async function sondaVisao(apiUrl: string, apiKey: string, modelo: string) {
  const chave = `pofu.visao:${String(apiUrl).replace(/\/+$/, '')}|${modelo}`;
  const aplica = (ok: boolean) => {
    if (state.settings.apiUrl !== apiUrl || state.settings.model !== modelo || !ok) return;
    modelSupportsVision = true;
    updateVisionStatus();
  };
  let guardado: string | null = null;
  try { guardado = localStorage.getItem(chave); } catch { /* sem armazenamento: sonda de novo */ }
  if (guardado === '1' || guardado === '0') { aplica(guardado === '1'); return; }
  if (!sondasDeVisao.has(chave)) {
    sondasDeVisao.set(chave, (async () => {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        const res = await fetch(`${String(apiUrl).replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST', headers, signal: AbortSignal.timeout(60000),
          body: JSON.stringify({ model: modelo, max_tokens: 1, stream: false, messages: [{ role: 'user', content: [
            { type: 'text', text: 'Reply with OK.' }, { type: 'image_url', image_url: { url: PNG_SONDA } }] }] })
        });
        // 401/429 e servidor caído não dizem nada sobre imagem.
        if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) return null;
        const ok = res.ok;
        try { localStorage.setItem(chave, ok ? '1' : '0'); } catch { /* idem */ }
        return ok;
      } catch { return null; }
      finally { setTimeout(() => sondasDeVisao.delete(chave), 0); }
    })());
  }
  const ok = await sondasDeVisao.get(chave);
  if (ok !== null) aplica(ok);
}

// Índices das mensagens cujas imagens ainda acompanham o histórico (ver src/janela-visao.ts:
// a janela só anda em saltos, para o prefixo em cache não mudar a cada print). A marca mora
// no chat, como a da poda; o contexto é o do modelo, apertado pelo teto do usuário.
function recentShotIndexes(messages) {
  const chat = activeChat();
  const daConversa = !!chat && chat.messages === messages;
  const capUsuario = Number(state.settings.historyCap) || 0;
  const ctx = state.modelCtx || ASSUMED_CTX_WHEN_UNKNOWN;
  const teto = tetoDeImagens(capUsuario > 0 ? Math.min(ctx, capUsuario) : ctx, {
    manter: MAX_VISION_IMAGES, maximo: VISAO_TETO_IMAGENS, fracao: VISAO_FRACAO_CONTEXTO, tokensPorImagem: TOKENS_POR_IMAGEM });
  const { indices, desde, fixa } = janelaDeVisao(messages, daConversa ? (chat.visaoDesde || 0) : 0, teto, MAX_VISION_IMAGES, daConversa ? chat.visaoFixa : undefined);
  if (daConversa) { chat.visaoDesde = desde; chat.visaoFixa = fixa; }
  return indices;
}

// Servidor que não aguenta as imagens todas: salta já para a referência e as mais recentes. O
// pofuserver gasta de 4 a 5 s registrando cada imagem que não conhece e fecha a conexão aos 30 s de
// silêncio, então um histórico com muitas delas, depois de ele reiniciar, falharia em toda tentativa.
function encolheJanelaDeVisao(chat): boolean {
  const { desde, fixa } = janelaDeVisao(chat.messages, chat.visaoDesde || 0, MAX_VISION_IMAGES, MAX_VISION_IMAGES, chat.visaoFixa);
  if (desde === (chat.visaoDesde || 0)) return false;
  chat.visaoDesde = desde; chat.visaoFixa = fixa;
  return true;
}
const recusaPorImagens = (erro: string, jaFalhou: boolean) =>
  /^HTTP 413\b/.test(erro) || jaFalhou && /^HTTP (502|504|524)\b|^Stream interrompido: a conexão fechou antes|image that is not registered/.test(erro);

// Relê do disco os prints que voltarão ao modelo (ao reabrir um chat o cache está vazio).
async function hydrateShots(messages) {
  if (!visionEnabled()) return;
  for (const i of recentShotIndexes(messages)) {
    for (const p of imagensDaMensagem(messages[i])) {
      if (shotCache.has(p)) continue;
      try {
        const res = await window.electronAPI.readImage(p, true);
        if (res && res.success) guardaNoCacheDeImagens(p, res.dataUrl);
      } catch (e) { /* imagem perdida (arquivo apagado): segue só com o texto */ }
    }
  }
}

// Arquivos que o agente já leu (ou escreveu) nesta conversa, com o mtime do que ele viu.
// Barra o write_file que sobrescreveria conteúdo nunca visto — ou visto numa versão que
// mudou depois. Zera ao trocar de chat, porque quem manda é o histórico da conversa atual.
let arquivosLidos = new Map<string, number>();
// Janela de leitura → estado do arquivo e a chamada que entregou o conteúdo. Reler a mesma
// janela de um arquivo que não mudou devolve um aviso curto em vez do conteúdo de novo
// (ideia do Hermes): o modelo relia por insegurança, e cada releitura custava o arquivo
// inteiro em tokens de entrada. Só vale enquanto aquela mensagem não foi compactada.
let leiturasEntregues = new Map<string, { mtimeMs: number; size: number; toolCallId: string }>();
// No Windows o mesmo arquivo chega com caixa diferente ("SRC/x.ts" e "src/x.ts"); é a
// letra de unidade no caminho que diz que a caixa não importa.
const chaveArquivo = (caminho: string) => /^[a-zA-Z]:\//.test(caminho) ? caminho.toLowerCase() : caminho;

// Antes das marcas de poda a mensagem já vai ao servidor como aviso de "compactado": aí o
// aviso de "sem mudanças" apontaria para um conteúdo que o modelo não tem mais.
function leituraAindaVisivel(toolCallId: string) {
  const chat = activeChat();
  if (!chat) return false;
  const i = chat.messages.findIndex(m => m.role === 'tool' && m.tool_call_id === toolCallId);
  return i >= 0 && i >= Math.max(chat.podaManualAte || 0, chat.podaAutoAte || 0);
}

// Saída de processo para o MODELO: terminal limpo e sem campo vazio. O eco do comando sai
// do resultado do execute_command porque o modelo acabou de escrevê-lo — e um `node -e`
// longo custaria de novo em tokens a cada execução.
function saidaDeProcesso(res, semComando = false) {
  if (!res || typeof res !== 'object') return res;
  const out = { ...res };
  for (const k of ['stdout', 'stderr']) {
    if (typeof out[k] === 'string') out[k] = cleanTerminalOutput(out[k]);
    if (out[k] === '') delete out[k];
  }
  for (const k of ['stdoutDropped', 'stderrDropped']) if (!out[k]) delete out[k];
  if (out.error == null) delete out.error;
  if (semComando) delete out.command;
  return out;
}

// Separa o que vai para o MODELO do que vai para a TELA. O diff é do usuário: mandá-lo
// ao modelo repetiria o conteúdo que ele acabou de escrever, dobrando o custo em contexto.
function comAlteracao(res, arquivo, extras: Partial<Alteracao> = {}): ToolOutput {
  const { diff, snapshotId, mtimeMs, ...paraModelo } = res;
  const saida: ToolOutput = { text: JSON.stringify({ operation_status: res.success === false ? 'failed' : res.already_absent ? 'already_absent' : 'completed', ...paraModelo }) };
  if (snapshotId) {
    saida.alteracao = {
      snapshotId, arquivo,
      adicionadas: (diff && diff.adicionadas) || extras.adicionadas || 0,
      removidas: (diff && diff.removidas) || extras.removidas || 0,
      apagado: !!extras.apagado
    };
    saida.diff = diff || null; // no delete não há diff: o card mostra "arquivo apagado"
  }
  return saida;
}

// Cache de trabalho; o histórico preserva a saída para recuperar após reiniciar.
const resultStore = new ToolResultStore();
function toolBudget() {
  const ctx = state.modelCtx || ASSUMED_CTX_WHEN_UNKNOWN;
  const reserve = reservaTokens(ctx);
  const available = Math.max(ctx - reserve, ctx * HISTORY_MIN_FRACTION);
  const cap = Number(state.settings.historyCap) || available;
  return readCharBudget(Math.min(available, cap));
}
function encodeToolResult(value) {
  return resultStore.encode(value, toolBudget(), state.activeChatId);
}

function retainToolOutput(message: ChatMessage, execution?: ToolExecutionScope) {
  const scope = execution || localToolScope();
  if (message.name === 'read_tool_result') return;
  try {
    const page = JSON.parse(message.content);
    const text = scope.store.snapshot(page.result_id, scope.id);
    if (text !== undefined) message.retainedResult = { id: page.result_id, text };
  } catch { /* leitura de arquivo pode ser texto puro */ }
}

interface ToolExecutionScope {
  id: string;
  messages: ChatMessage[];
  store: ToolResultStore;
  readFiles: Map<string, number>;
  deliveredReads: typeof leiturasEntregues;
  budget: number;
}
function localToolScope(): ToolExecutionScope {
  return { id: state.activeChatId, messages: activeChat()?.messages || [], store: resultStore,
    readFiles: arquivosLidos, deliveredReads: leiturasEntregues, budget: toolBudget() };
}

// O modelo manda booleano e número como TEXTO ("full_page": "True", visto no Qwen em execução
// real): "True" passava por sorte e "False" era lido como verdadeiro. O schema da ferramenta diz
// o tipo; o que não converte fica como veio, para a validação de cada ferramenta acusar.
function ajustaTipos(name: string, args: any) {
  const props = tools.find(t => t.function?.name === name)?.function?.parameters?.properties;
  if (!props || !args || typeof args !== 'object') return args;
  for (const [chave, valor] of Object.entries(args)) {
    if (typeof valor !== 'string') continue;
    const tipo = props[chave]?.type, texto = valor.trim();
    if (tipo === 'boolean' && /^(true|false)$/i.test(texto)) args[chave] = texto.toLowerCase() === 'true';
    else if (tipo === 'number' && texto !== '' && Number.isFinite(Number(texto))) args[chave] = Number(texto);
    // Lista em texto JSON: `args: "[\"-e\", …]"` voltou "Invalid command or args" 11 vezes
    // seguidas numa execução real, e o modelo não percebeu o motivo.
    else if ((tipo === 'array' && texto.startsWith('[')) || (tipo === 'object' && texto.startsWith('{'))) {
      const v = jsonDoModelo(texto, Object.keys(props[chave]?.items?.properties || props[chave]?.properties || {}));
      if (v !== undefined && Array.isArray(v) === (tipo === 'array')) args[chave] = v;
    }
  }
  return args;
}

// Caminho absoluto da pasta livre do agente, já criada; vazio quando desligada nos Ajustes.
let pastaLivre = '';
const noAlcance = (workspace: string, filename = '') => caminhoPermitido(workspace, filename, pastaLivre);

async function atualizaPastaLivre() {
  if (!state.settings.freeDirEnabled) { pastaLivre = ''; return; }
  const res = await window.electronAPI.freeDir(state.settings.freeDir || '');
  pastaLivre = res.success ? res.path : '';
  if (!res.success) notifica(`Não foi possível criar a pasta livre do agente: ${res.error}`, 'erro');
}

const mcpSoLeitura = (nome: string) => !!mcpRota.get(nome)?.readOnly;

async function runTool(name, args, workspace, toolCallId = '', execution?: ToolExecutionScope) {
  args = ajustaTipos(name, args);
  const scope = execution || localToolScope();
  const resultStore = scope.store;
  const arquivosLidos = scope.readFiles;
  const leiturasEntregues = scope.deliveredReads;
  const toolBudget = () => scope.budget;
  const encodeToolResult = value => resultStore.encode(value, scope.budget, scope.id);
  try {
    if (execution && !SUBAGENT_TOOL_NAMES.has(name))
      return JSON.stringify({ success: false, error: 'This tool is not allowed in a read-only subagent.' });
    if (name === 'delegate_tasks') return encodeToolResult(await delegateTasks(args, workspace, toolCallId));
    if (name === 'read_tool_result') {
      if (String(args.result_id).startsWith('history:')) {
        const id = args.result_id.slice('history:'.length);
        const message = scope.messages.find(m => m.role === 'tool' && m.tool_call_id === id);
        if (!message) return JSON.stringify({ error: 'Original output is no longer in this chat history.' });
        if (message.retainedResult?.text) {
          const saved = message.retainedResult;
          resultStore.restore(saved.id, saved.text, scope.id);
          return resultStore.read(saved.id, args.offset ?? 0, toolBudget(), scope.id, args.query);
        }
        // O texto original entra como está: embrulhado num objeto ele virava JSON dentro de
        // JSON, com cada aspa escapada duas vezes (6,9 mil caracteres para devolver 4,2 mil).
        const original = typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '');
        if (original.length < 2) return JSON.stringify({ result_id: args.result_id, content: original });
        const retained = JSON.parse(resultStore.encode(original, 1, scope.id));
        if (retained.error) return JSON.stringify(retained);
        return resultStore.read(retained.result_id, args.offset ?? 0, toolBudget(), scope.id, args.query);
      }
      const saved = scope.messages.find(m => m.retainedResult?.id === args.result_id)?.retainedResult;
      if (saved && typeof saved.text === 'string') resultStore.restore(saved.id, saved.text, scope.id);
      return resultStore.read(args.result_id, args.offset ?? 0, toolBudget(), scope.id, args.query);
    }
    if (name === 'list_files') {
      const dir = noAlcance(workspace, args.subpath || '');
      if (args.recursive) {
        const tree = await window.electronAPI.listTree(dir);
        return encodeToolResult(formatTree(tree.files, { capped: tree.capped, pattern: args.pattern }));
      }
      const entradas = await window.electronAPI.listFiles(dir);
      // Pasta que não existe volta como { success: false, error }, e não como lista.
      if (!Array.isArray(entradas)) return JSON.stringify({ error: entradas?.error || `Could not list ${args.subpath || '.'}.`, hint: 'Check the path with list_files on the parent folder.' });
      return encodeToolResult(formatListing(entradas, args.pattern, { readChars: toolBudget() }));
    }
    if (name === 'read_file') {
      const budget = toolBudget();
      const alvo = noAlcance(workspace, args.filename);
      const res = await window.electronAPI.readFile(alvo, {
        offset: args.offset, limit: args.limit, char_offset: args.char_offset, query: args.query,
        maxChars: budget, workspace
      });
      if (!res || !res.success) return formatFileWindow(args.filename, res);
      // Leitura "inteira" de um arquivo de código grande: vai a estrutura, não o conteúdo.
      // Medido com o Qwen 27B num arquivo de 230 mil caracteres: ler tudo para achar UMA
      // função custou 122 mil tokens de prompt e 182 s; a estrutura mais o trecho custam uma
      // fração disso. É o que o Read do Claude Code faz ao recusar arquivo grande sem offset.
      // Não é corte calado — o arquivo inteiro sai com full: true — e a estrutura não entra em
      // arquivosLidos: o write_file segue exigindo ter visto o conteúdo de verdade.
      const semRecorte = args.offset == null && args.limit == null && args.char_offset == null && !args.query;
      if (semRecorte && !args.full && res.totalChars >= READ_OUTLINE_MIN_CHARS && suportaEstrutura(alvo)) {
        const est = await window.electronAPI.outline(alvo, { workspace });
        const defs = est && est.success && est.files[0] ? est.files[0].defs : [];
        if (defs.length) {
          const tokens = Math.round(res.totalChars / charsPorToken());
          return `[File ${JSON.stringify(args.filename)} is large: ${res.totalChars.toLocaleString('en-US')} characters (~${tokens.toLocaleString('en-US')} tokens), ${res.total} lines. ` +
            'Its structure is below instead of the content. Read only the part you need: read_file with query (e.g. a function name) ' +
            'or offset/limit from these line numbers. To load the whole file anyway (e.g. before rewriting it), call read_file with full: true.]\n' +
            formataEstrutura(est.files, est.notes);
        }
      }
      const chave = chaveArquivo(alvo);
      arquivosLidos.set(chave, res.mtimeMs);
      const janela = [chave, args.offset, args.limit, args.char_offset, args.query, args.full].join('|');
      const antes = leiturasEntregues.get(janela);
      if (antes && antes.mtimeMs === res.mtimeMs && antes.size === res.size && !execution && leituraAindaVisivel(antes.toolCallId))
        return JSON.stringify({ unchanged: true, note: `read_file already returned this range (tool call ${antes.toolCallId}) and the file has not changed since. Use that result instead of re-reading; if it is no longer in context, call read_tool_result with result_id "history:${antes.toolCallId}".` });
      if (toolCallId) leiturasEntregues.set(janela, { mtimeMs: res.mtimeMs, size: res.size, toolCallId });
      return formatFileWindow(args.filename, res);
    }
    if (name === 'write_file') {
      const alvo = noAlcance(workspace, args.filename);
      const chave = chaveArquivo(alvo);
      const res = await window.electronAPI.writeFile(alvo, args.content ?? '', {
        requireRead: !arquivosLidos.has(chave), expectedMtimeMs: arquivosLidos.get(chave)
      });
      // Depois de escrever, o agente conhece o conteúdo: as próximas escritas passam direto.
      if (res.success) arquivosLidos.set(chave, res.mtimeMs);
      // Um arquivo que já existia e encolheu muito quase sempre veio de uma reescrita
      // feita a partir de leitura parcial. Avisar aqui é o último ponto em que dá
      // para o modelo perceber e restaurar o conteúdo.
      if (res.success && res.overwritten && res.previousLines > 20 && res.lines < res.previousLines * 0.5) {
        res.warning = `WARNING: the file had ${res.previousLines} lines and now has ${res.lines}. ` +
          `If you did not mean to remove that much, read the whole file again (read_file with offset) and restore what is missing.`;
      }
      return comAlteracao(res, args.filename);
    }
    if (name === 'edit_file') {
      if (typeof args.edits === 'string' && args.edits.trim())
        return JSON.stringify({ success: false, error: 'edits arrived as a string that is not valid JSON, so nothing was applied. ' +
          'Send edits as a JSON array of {"old_text": …, "new_text": …} objects, not as a string — or use old_text/new_text for a single edit.' });
      const alvo = noAlcance(workspace, args.filename);
      const res = await window.electronAPI.editFile(alvo, args.old_text, args.new_text ?? '', !!args.replace_all,
        { edits: Array.isArray(args.edits) && args.edits.length ? args.edits : undefined });
      // Editar não prova que o agente viu o arquivo inteiro, então não libera o write_file;
      // mas se ele já tinha lido, o mtime novo é obra dele — senão a trava acusaria a própria edição.
      const chave = chaveArquivo(alvo);
      if (res.success && arquivosLidos.has(chave)) arquivosLidos.set(chave, res.mtimeMs);
      // A trava de looping não pega o vaivém de edição (cada volta muda linhas, PID e a URL
      // do print, e editar conta como efeito colateral): o aviso vem no próprio resultado.
      const chat = execution ? null : activeChat();
      const vezes = res.success && chat ? vezesJaAplicada(chat.messages, args) : 0;
      if (vezes >= 2) res.repeated_edit = `You already applied this exact edit ${vezes} times in this conversation; something keeps undoing it, or it is not what fixes the problem. Stop repeating it: re-read the current code and the last result, then change the approach or tell the user what is blocking you.`;
      return comAlteracao(res, args.filename);
    }
    if (name === 'ask_user') {
      // Parar durante a pergunta não pode deixar o modal aberto esperando ninguém.
      if (stopRequested) return JSON.stringify({ answered: false, reason: 'The run was stopped by the user.' });
      return JSON.stringify(await askUserQuestion(args));
    }
    if (name === 'search_files') {
      const res = await window.electronAPI.searchFiles(workspace, {
        query: args.query, regex: !!args.regex, caseSensitive: !!args.case_sensitive,
        filePattern: args.file_pattern, maxResults: args.max_results, offset: args.offset, contextLines: args.context_lines,
        mode: args.output_mode
      });
      return encodeToolResult(formatSearch(res));
    }
    if (name === 'list_definitions') {
      const res = await window.electronAPI.outline(noAlcance(workspace, args.path || ''), { pattern: args.pattern, workspace });
      if (!res.success) return JSON.stringify({ error: res.error, ...(res.did_you_mean ? { did_you_mean: res.did_you_mean } : {}) });
      return encodeToolResult(formataEstrutura(res.files, res.notes));
    }
    if (name === 'create_directory') {
      const res = await window.electronAPI.createDirectory(noAlcance(workspace, args.dirname));
      return JSON.stringify(res);
    }
    if (name === 'delete_file') {
      const alvo = noAlcance(workspace, args.filename);
      const res = await window.electronAPI.deleteFile(alvo, { requireRead: !arquivosLidos.has(chaveArquivo(alvo)) });
      if (res.success) arquivosLidos.delete(chaveArquivo(alvo));
      return comAlteracao(res, args.filename, { apagado: true, removidas: res.deletedLines || 0 });
    }
    if (name === 'execute_command') {
      const timeoutMs = (state.settings.cmdTimeout || 25) * 1000;
      const res = await window.electronAPI.executeCommand(args.command, workspace, {
        timeoutMs, args: args.args,
        hideConsole: state.settings.hideCommandConsole !== false
      });
      const saida = saidaDeProcesso(res, true);
      const lembrete = execution || !visionEnabled() ? '' : lembreteDeConstruir(medicoesSemConstruir(activeChat()?.messages || [], toolCallId, JSON.stringify(saida), mcpSoLeitura));
      return encodeToolResult({ ...(lembrete ? { reminder: lembrete } : {}), ...saida });
    }
    if (name === 'read_process_output') {
      return encodeToolResult(saidaDeProcesso(await window.electronAPI.readProcessOutput(args.pid)));
    }
    if (name === 'wait_for_process') {
      return encodeToolResult(saidaDeProcesso(await window.electronAPI.waitForProcess(args.pid, args.timeout_ms)));
    }
    if (name === 'list_processes') {
      const res = await window.electronAPI.listProcesses();
      const running = res.filter(p => p.status === 'running');
      const finished = res.filter(p => p.status !== 'running');
      return JSON.stringify({ success: true, running_count: running.length, running, finished_count: finished.length, finished,
        note: running.length ? 'The processes in running are active. Do not start duplicate servers; inspect their output or test the URL first.' : 'No running processes are registered in this app session. This does not prove that an external server is offline; test its URL before starting another.' });
    }
    if (name === 'stop_process') {
      const res = await window.electronAPI.stopProcess(args.pid);
      return JSON.stringify(res);
    }
    if (name === 'http_request') {
      const res = await window.electronAPI.httpRequest(args.url, {
        method: args.method, headers: args.headers, body: args.body, timeoutMs: args.timeout_ms
      });
      if (res.success) {
        // Só os cabeçalhos que costumam importar numa validação; o resto é ruído
        // que ocupa contexto (cache-control, x-powered-by, cookies de sessão…).
        const keep = ['content-type', 'location', 'content-length'];
        const h = {};
        for (const k of keep) if (res.headers && res.headers[k]) h[k] = res.headers[k];
        res.headers = h;
      }
      return encodeToolResult(res);
    }
    if (name === 'view_image') {
      if (!visionEnabled()) return JSON.stringify({ success: false, error: 'view_image requires a vision model with image feedback enabled.' });
      const alvo = noAlcance(workspace, args.filename);
      // O main confere que a imagem está dentro da pasta informada (inclusive pelo symlink).
      const referencia = execution ? null : referenciaDoRender(activeChat()?.messages || [], toolCallId, mcpSoLeitura);
      const res = await window.electronAPI.viewImage(alvo, { referencia: referencia?.path, workspace: pastaLivre && alvo.toLowerCase().startsWith(pastaLivre.replace(/\\/g, '/').toLowerCase()) ? pastaLivre : workspace });
      // O nome traduzido pelo modelo ("reference-tux.png" para referencia-tux.png) abriu duas execuções seguidas com ENOENT cru.
      if (!res.success && /^ENOENT/.test(res.error || '')) {
        const parecidos = suggestPaths(args.filename, (await window.electronAPI.listTree(workspace))?.files || []);
        return JSON.stringify({ success: false, error: `File not found: ${args.filename}`, ...(parecidos.length ? { did_you_mean: parecidos } : {}) });
      }
      if (!res.success) return JSON.stringify(res);
      const lembrete = execution ? '' : lembreteDeCopia(rendersSemCopia(activeChat()?.messages || [], toolCallId, mcpSoLeitura));
      return { text: JSON.stringify({ success: true, filename: args.filename, width: res.width, height: res.height, ...(res.transparente ? { transparent_background: FUNDO_TRANSPARENTE } : {}), screenshot: res.ladoALado ? `Two pictures side by side: LEFT is the reference (${referencia.nome}), RIGHT is the image you opened. ${COMPARE_COM_A_REFERENCIA}` : 'The image is attached to this result. Inspect its pixels.', ...(lembrete ? { reminder: lembrete } : {}) }),
        image: { path: res.path, dataUrl: res.dataUrl, width: res.width, height: res.height } };
    }
    if (name === 'view_attachment') {
      if (!visionEnabled()) return JSON.stringify({ success: false, error: 'view_attachment requires a vision model with image feedback enabled.' });
      const anexos = (activeChat()?.messages || []).flatMap(m => m.role === 'user' ? (m.attachments || []).filter(a => a.imagemPath) : []).reverse();
      if (!args.name && !args.index) return JSON.stringify({ success: true, attachments: anexos.map((a, i) => ({ index: i + 1, name: a.name })) });
      const nome = String(args.name || '').trim().toLowerCase();
      const alvo = nome ? anexos.find(a => a.name.toLowerCase() === nome) : anexos[Number(args.index) - 1];
      if (!alvo) return JSON.stringify({ success: false, error: `No attached image ${nome ? `named "${args.name}"` : `at index ${args.index}`} in this conversation.`, attachments: anexos.map((a, i) => ({ index: i + 1, name: a.name })) });
      const res = await window.electronAPI.readImage(alvo.imagemPath, true);
      if (!res?.success) return JSON.stringify({ success: false, error: `The attached image "${alvo.name}" is no longer available on disk. Ask the user to attach it again.` });
      const dims = await new Promise<{ width: number; height: number }>(resolve => { const im = new Image(); im.onload = () => resolve({ width: im.naturalWidth, height: im.naturalHeight }); im.onerror = () => resolve({ width: 0, height: 0 }); im.src = res.dataUrl; });
      return { text: JSON.stringify({ success: true, name: alvo.name, ...dims, ...(alvo.fundoTransparente ? { transparent_background: FUNDO_TRANSPARENTE } : {}), screenshot: 'The image is attached to this result. Inspect its pixels.' }),
        image: { path: alvo.imagemPath, dataUrl: res.dataUrl, ...dims } };
    }
    if (name === 'capture_screen' || name === 'computer_action') {
      if (stopRequested) return JSON.stringify({ success: false, error: 'Computer action cancelled by the user.' });
      if (state.settings.computerUse !== true) return JSON.stringify({ success: false, error: 'Computer use is disabled. The user can enable it in settings.' });
      if (!visionEnabled()) return JSON.stringify({ success: false, error: 'Computer use requires a vision model with image feedback enabled.' });
      let action = null;
      if (name === 'computer_action') {
        action = await window.electronAPI.computerAction(args);
        if (!action.success) return JSON.stringify(action);
        if (stopRequested) return JSON.stringify({ ...action, note: 'Run stopped after the action. No follow-up screenshot was taken.' });
      }
      // Depois de agir numa janela, o print de conferência é da mesma janela, não do monitor.
      const res = await window.electronAPI.captureScreen(action
        ? (action.window_id ? { window: action.window_id } : { display_id: action.display_id })
        : { display_id: args.display_id, window: args.window, offscreen: args.offscreen });
      if (!res.success) return JSON.stringify(action ? { ...action, observation_error: res.error, note: 'The action ran, but its result has not been visually verified. Capture the screen before the next action.' } : res);
      const { dataUrl, path, ...observation } = res;
      return { text: JSON.stringify({ ...observation, ...(action ? { action: args.action, operation_status: 'completed' } : {}),
        screenshot: `The ${res.window_id ? 'window' : 'monitor'} image is attached. Coordinates use these image dimensions. Inspect it before deciding the next action.` }),
        image: { path, dataUrl, width: res.width, height: res.height } };
    }
    if (name === 'capture_page') {
      const res = await window.electronAPI.capturePage(args.url, {
        width: args.width, height: args.height, waitMs: args.wait_ms,
        selector: args.selector, script: args.script, fullPage: !!args.full_page,
        cropSelector: args.crop_selector, steps: args.steps, workspace
      });
      if (!res.success) {
        // Página que travou: o console, a rede e o texto que ela já mostrava são a pista
        // do motivo, e sem eles o agente tentaria a mesma captura de novo às cegas.
        const falha: Record<string, any> = { error: res.error, hint: res.hint };
        const pistas = (res.console || []).filter(c => c.level === 'error').map(c => c.text).slice(0, 15);
        if (pistas.length) falha.console_errors = pistas;
        if ((res.netErrors || []).length) falha.network_failures = res.netErrors.slice(0, 10);
        if (res.title) falha.title = res.title;
        if (res.text) falha.visible_text = clipMiddle(res.text, 3000);
        return JSON.stringify(falha);
      }

      // O dataUrl NÃO entra no texto do resultado: ele vai como imagem, à parte, e
      // colado aqui (centenas de KB de base64) estouraria o contexto sozinho.
      // Record<string, any> porque o resumo é montado por partes: os campos abaixo só
      // entram quando a captura realmente teve seletor, recorte ou script.
      const resumo: Record<string, any> = {
        ok: true, url: res.url, title: res.title, status: res.httpStatus,
        size: `${res.width}x${res.height}`,
        console_errors: (res.console || []).filter(c => c.level === 'error').map(c => c.text).slice(0, 15),
        console_warnings: (res.console || []).filter(c => c.level === 'warning').map(c => c.text).slice(0, 5),
        network_failures: (res.netErrors || []).slice(0, 10),
        ...res.notas,
        visible_text: res.text
      };
      if (args.selector) resumo.selector_found = res.selectorFound;
      if (res.recorte) resumo.cropped_to = res.recorte;
      if (res.recorteFalhou) resumo.crop_warning = res.recorteFalhou;
      if (res.scriptResult !== undefined) {
        resumo.script_result = res.scriptResult;
        try {
          const parsed = JSON.parse(res.scriptResult);
          if (parsed !== null && typeof parsed === 'object') resumo.script_result = parsed;
        } catch { /* Texto simples de script permanece texto. */ }
      }
      if (args.script) resumo.script_status = res.scriptError ? 'failed' : 'completed';
      if (res.passos) resumo.steps = res.passos;
      if (res.scriptError) resumo.script_error = res.scriptError;
      resumo.screenshot = visionEnabled()
        ? (res.quadros > 1 ? `The image attached is a grid of ${res.quadros} frames, numbered in its corners, in time order (left to right, top to bottom) — compare them: what changed between frames is what the user sees happen.` : 'The screenshot image comes attached to this result — look at it.')
        : 'Screenshot saved and shown to the user (the current model does not receive images; rely on the text and the errors above).';

      return {
        text: encodeToolResult(resumo),
        image: { path: res.path, dataUrl: res.dataUrl, width: res.width, height: res.height }
      };
    }
    if (name === 'web_search') {
      const res = await window.electronAPI.webSearch(args.query, args.max_results || 5);
      return encodeToolResult(res);
    }
    if (name === 'fetch_url') {
      const res = await window.electronAPI.fetchUrl(args.url, 2 * 1024 * 1024);
      return encodeToolResult(res);
    }
    const rotaMcp = mcpRota.get(name);
    if (rotaMcp) {
      const schema = mcpFerramentas.find(t => t.function.name === name)?.function.parameters;
      args = desembrulhaArgs(args, schema).args;
      const res = await window.electronAPI.mcpCall(rotaMcp.server, rotaMcp.tool, args, { vision: visionEnabled() });
      // isError é a FERRAMENTA dizendo que falhou (o servidor respondeu): o texto explica o
      // quê e vai inteiro ao modelo. Sem success e sem isError é o transporte que caiu.
      if (res.isError) return JSON.stringify({ error: res.text || 'The MCP tool reported an error.' });
      if (!res.success) return JSON.stringify({ error: res.error });
      const texto = encodeToolResult(res.text ?? '');
      if (res.image) return { text: texto, image: res.image };
      const lembrete = execution || !visionEnabled() ? '' : lembreteDeOlhar(scriptsSemOlhar(activeChat()?.messages || [], toolCallId, mcpSoLeitura));
      return lembrete ? `${texto}\n\n${lembrete}` : texto;
    }
    const completos = [...mcpRota.keys()].filter(n => n.endsWith(`__${name}`));
    return JSON.stringify({ error: `Unknown tool: ${name}.`, ...(completos.length ? { did_you_mean: completos } : {}), hint: 'Use one of the tools provided in this request.' });
  } catch (err) {
    return JSON.stringify({ success: false, error: err.message });
  }
}

// --------------------------------------------------------------------------
//  Loop do Agente
// --------------------------------------------------------------------------
async function submitUserMessage(userPrompt, attachments) {
  const chat = activeChat();
  if (!state.settings.model) {
    appendError('Nenhum modelo selecionado. Abra as Configurações → Personalização e escolha um modelo.');
    return;
  }

  removeBarraContinuar();
  // O que sobrou na fila (a run anterior foi interrompida antes da virada de turno)
  // entra antes da mensagem nova, para a ordem na tela bater com a do histórico.
  drenaFila(chat);

  // Adiciona a mensagem do usuário (com anexos) ao histórico persistente do chat
  const userMsg: ChatMessage = { role: 'user', content: userPrompt };
  if (attachments && attachments.length) userMsg.attachments = attachments;
  chat.messages.push(userMsg);
  forceScrollBottom(); // ao enviar, volta ao fim e reativa o acompanhamento
  renderUserMessage(userPrompt, attachments, chat.messages.length - 1);

  await runAgent();
}

// A tarefa parou antes da resposta final: a marca da última execução, ou um histórico que
// termina sem resposta do agente (pedido ou resultado de ferramenta sem continuação — chats
// salvos antes da marca existir também caem aqui).
function precisaContinuar(chat: Chat) {
  const ultima = chat && chat.messages[chat.messages.length - 1];
  return !!ultima && (!!chat.interrompido || ultima.role === 'user' || ultima.role === 'tool');
}

function removeBarraContinuar() {
  el('continuar-barra')?.remove();
}

function mostraBarraContinuar() {
  removeBarraContinuar();
  const barra = document.createElement('div');
  barra.className = 'continuar-barra';
  barra.id = 'continuar-barra';
  const texto = document.createElement('span');
  texto.className = 'continuar-texto';
  texto.innerText = 'A tarefa parou antes do fim.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'continuar-btn';
  btn.innerHTML = iconeSvg('play', 13);
  btn.append('Continuar de onde parou');
  btn.addEventListener('click', () => { void continuarDeOndeParou(); });
  barra.append(texto, btn);
  el('chat-box').appendChild(barra);
  scrollChat();
}

function renderMarcadorContinuacao() {
  const marcador = document.createElement('div');
  marcador.className = 'continuacao-marcador';
  marcador.innerHTML = iconeSvg('play', 11);
  const texto = document.createElement('span');
  texto.innerText = 'Continuar de onde parou';
  marcador.appendChild(texto);
  el('chat-box').appendChild(marcador);
  scrollChat();
}

// Pedido, resultado de ferramenta ou mensagem da fila sem resposta: basta rodar o agente,
// que vê o histórico e segue. Só quando o modelo parou numa resposta de texto (cortada,
// Parar no meio) é preciso pedir que continue — sem isso ele daria o turno por encerrado.
async function continuarDeOndeParou() {
  const chat = activeChat();
  if (isRunning || !chat || !chat.messages.length) return;
  if (!state.settings.model) return runAgent(); // ele mostra o aviso, sem deixar pedido pendurado
  removeBarraContinuar();
  const ultima = chat.messages[chat.messages.length - 1];
  if (ultima.role === 'assistant' && !(ultima.tool_calls && ultima.tool_calls.length)) {
    chat.messages.push({ role: 'user', content: CONTINUE_PROMPT, continuacao: true });
    renderMarcadorContinuacao();
  }
  forceScrollBottom();
  await runAgent();
}

// Roda o loop do agente sobre o histórico atual (usado por envio novo e por regeneração)
async function runAgent() {
  if (isRunning) return;
  const chat = activeChat();
  if (!state.settings.model) {
    appendError('Nenhum modelo selecionado. Abra as Configurações → Personalização e escolha um modelo.');
    return;
  }

  removeBarraContinuar();
  isRunning = true;
  stopRequested = false;
  sinalDeParada = criaSinalDeParada();
  updateInputState();
  const preparation = new AbortController();
  abortController = preparation;
  iniciaAtividade();
  showTyping(0, 'consulta');
  setAppTitle('preparando conversa…');
  try {
    // Sem metadados, a poda usa ASSUMED_CTX_WHEN_UNKNOWN. Consultar ajuda, mas não pode prender o envio.
    if (!state.modelCtx) {
      const known = await refreshModelContext(preparation.signal);
      const key = `${state.settings.apiUrl}::${state.settings.model}`;
      if (!known && !stopRequested && contextoEstimadoAvisado !== key) {
        contextoEstimadoAvisado = key;
        notifica('O servidor não informou o contexto. Vou usar uma estimativa para iniciar.');
      }
    } else void refreshModelContext(preparation.signal);
    if (!stopRequested) {
      showTyping(0, 'preparando');
      await agentTurns(chat);
    }
  } catch (err) {
    hideTyping();
    appendError(`Erro inesperado no agente: ${err.message}`);
    console.error(err);
  } finally {
    preparation.abort();
    if (abortController === preparation) abortController = null;
    hideTyping();
    try {
      await persist();
      await refreshProcesses();
      const running = processList.filter(p => p.status === 'running').length;
      if (running > 0) notifica(`${running} processo(s) em segundo plano. Consulte o painel no topo.`);
    } finally {
      isRunning = false;
      encerraAtividade(!precisaContinuar(chat));
      updateInputState();
      atualizarBotaoCompactar();
      setAppTitle('');
    }
    // Um envio pode chegar depois da última virada de turno, enquanto o histórico é salvo.
    if (filaMensagens.length && !stopRequested && activeChat() === chat) await runAgent();
    else if (activeChat() === chat && precisaContinuar(chat)) mostraBarraContinuar();
  }
}

// --------------------------------------------------------------------------
//  Compactar a pedido do usuário
// --------------------------------------------------------------------------
// Marca até onde os resultados de ferramenta devem ir encurtados ao modelo. Não apaga
// nada: o histórico e a tela continuam completos, só o payload encolhe.
function compactarAgora() {
  const chat = activeChat();
  if (!chat) return;

  const jaMarcado = chat.podaManualAte || 0;
  let candidatos = 0, bytes = 0;
  for (let i = jaMarcado; i < chat.messages.length; i++) {
    const m = chat.messages[i];
    if (m.role !== 'tool' || typeof m.content !== 'string') continue;
    if (m.content.length <= PODA_AVISO.length) continue;
    candidatos++;
    bytes += m.content.length - PODA_AVISO.length;
  }

  if (!candidatos) {
    logSystem('Nada a compactar: não há resultado de ferramenta antigo o bastante nesta conversa.');
    return;
  }

  chat.podaManualAte = chat.messages.length;
  persist();
  atualizarBotaoCompactar();
  logSystem(`Contexto liberado: ${candidatos} resultado(s) de ferramenta passam a ir encurtados ao modelo (~${fmtSize(bytes)}). O conteúdo continua aqui na tela; se o agente precisar, é só chamar a ferramenta de novo.`);
}

// Mostra quanto dá para liberar e destaca o botão quando vale a pena.
function atualizarBotaoCompactar() {
  const btn = el('btn-compactar');
  const rotulo = el('compact-label');
  if (!btn || !rotulo) return;
  const chat = activeChat();
  if (!chat) { btn.disabled = true; return; }

  let bytes = 0;
  for (let i = (chat.podaManualAte || 0); i < chat.messages.length; i++) {
    const m = chat.messages[i];
    if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > PODA_AVISO.length) {
      bytes += m.content.length - PODA_AVISO.length;
    }
  }
  btn.disabled = bytes === 0;
  // O botão vive ao lado do clipe, sem espaço para rótulo fixo: o texto é só o tamanho a
  // liberar (some quando não há nada) e a explicação inteira fica no title.
  rotulo.innerText = bytes > 0 ? fmtSize(bytes) : '';
  btn.title = bytes > 0
    ? `Compactar contexto — libera ~${fmtSize(bytes)} encurtando os resultados antigos de ferramenta no envio ao modelo. Nada é apagado da tela.`
    : 'Compactar contexto — nada a liberar nesta conversa por enquanto.';
  // Destaca a partir de ~40 KB, quando a economia começa a fazer diferença real
  btn.classList.toggle('vale-a-pena', bytes > 40 * 1024);
}

async function clearFinishedProcesses() {
  await window.electronAPI.clearFinishedProcesses();
  await refreshProcesses();
}

// Traduz a falha em causa provável + o que fazer: "Failed to fetch" não diz se é
// servidor fora do ar, porta errada ou modelo inexistente — consertos bem diferentes.
// `transitorio` também decide se vale repetir (só 5xx vale).
// Recusa por tamanho do prompt, nos formatos do llama.cpp ("exceed_context_size_error",
// com n_prompt_tokens e n_ctx no corpo) e da OpenAI ("context_length_exceeded", "maximum
// context length is N … resulted in M tokens").
function estourouContexto(err) {
  const msg = String((err && err.message) || err || '');
  if (!/exceed_context_size|context_length_exceeded|maximum context length|exceeds the available context|context size (?:has been )?exceeded|prompt is too long/i.test(msg)) return null;
  const num = (re) => { const m = msg.match(re); return m ? Number(m[1]) : 0; };
  return {
    nPrompt: num(/"n_prompt_tokens"\s*:\s*(\d+)/) || num(/resulted in (\d+) tokens/i),
    nCtx: num(/"n_ctx"\s*:\s*(\d+)/) || num(/maximum context length is (\d+)/i)
  };
}

// Endpoints que já responderam alguma coisa (qualquer status HTTP) desde que o app abriu.
// O fetch do Chromium devolve o mesmo "Failed to fetch" para porta errada e para conexão
// derrubada no meio (túnel que caiu, servidor que reiniciou o slot), e só o segundo caso
// passa ao repetir. Servidor que nunca respondeu falha na hora, com o diagnóstico de
// conexão; o que já respondeu nesta sessão ganha as tentativas, como no opencode, que trata
// erro de transporte como recuperável.
const enderecosQueResponderam = new Set<string>();

function classificaErroDeRequisicao(err, apiUrl, model) {
  const msg = String((err && err.message) || err || '');
  const status = Number((msg.match(/^HTTP (\d{3})/) || [])[1]) || 0;
  const nomeCurto = model ? model.split(/[\\/]/).pop() : '(nenhum)';

  if (/failed to fetch|fetch failed|networkerror|network error|ERR_CONNECTION|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/i.test(msg)) {
    const jaRespondeu = enderecosQueResponderam.has(apiUrl);
    return {
      transitorio: jaRespondeu,
      titulo: jaRespondeu ? 'A conexão com o servidor do modelo caiu' : 'Não consegui falar com o servidor do modelo',
      detalhe: `Nenhuma resposta de ${apiUrl}. (${msg.slice(0, 120)})`,
      passos: jaRespondeu ? [
        'O servidor respondia antes: costuma ser o túnel ou a rede oscilando, ou o servidor reiniciando.',
        'Se não voltar, confira se o servidor do modelo continua de pé e clique em "Continuar de onde parou".'
      ] : [
        'Confirme que o servidor do modelo (llama.cpp, Ollama, vLLM…) está de pé.',
        'Confira a URL e principalmente a PORTA em Configurações → Conexão.',
        `Teste no navegador: ${apiUrl}/models deve devolver JSON.`
      ]
    };
  }
  if (status === 401 || status === 403) {
    return {
      transitorio: false,
      titulo: 'O servidor recusou a autenticação',
      detalhe: `HTTP ${status} em ${apiUrl}.`,
      passos: [
        'Preencha ou corrija a API Key em Configurações → Conexão.',
        'Servidores locais em geral não pedem chave — se for o caso, deixe o campo vazio.'
      ]
    };
  }
  if (status === 404) {
    return {
      transitorio: false,
      titulo: 'Endereço ou modelo não encontrado',
      detalhe: `HTTP 404 em ${apiUrl}/chat/completions (modelo: ${nomeCurto}).`,
      passos: [
        'A URL precisa terminar no prefixo da API, normalmente /v1.',
        'Reabra Configurações e clique em "Recarregar" para escolher um modelo que exista no servidor.'
      ]
    };
  }
  if (status === 400 && /model|not found|does not exist/i.test(msg)) {
    return {
      transitorio: false,
      titulo: 'O servidor não reconheceu o modelo pedido',
      detalhe: `Modelo enviado: ${nomeCurto}.`,
      passos: ['Configurações → "Recarregar" e selecione um modelo da lista do servidor.']
    };
  }
  // Só 4xx: o corpo de um 500 do llama.cpp despeja trecho do template Jinja, que cita
  // "context" à toa — e a falha passageira virava "conversa grande demais", sem nenhuma
  // nova tentativa.
  if (status === 413 || estourouContexto(err) || (status >= 400 && status < 500 && /context|too long|exceeds/i.test(msg))) {
    return {
      transitorio: false,
      titulo: 'A conversa passou do que o modelo aguenta',
      detalhe: msg.slice(0, 200),
      passos: [
        'Comece um chat novo, ou reduza "Máximo de tokens por resposta" nas configurações.',
        'Se o servidor foi iniciado com contexto pequeno, suba o valor de -c / --ctx-size nele.'
      ]
    };
  }
  if (status === 429) {
    // A OpenAI responde 429 também para cota esgotada, que nenhuma espera resolve.
    const cota = /insufficient_quota|quota|billing|credit/i.test(msg);
    return {
      transitorio: !cota,
      titulo: cota ? 'A cota ou o crédito da API acabou' : 'O servidor pediu para esperar (limite de requisições)',
      detalhe: msg.slice(0, 250),
      passos: cota
        ? ['Confira o saldo e o plano no painel do provedor da API.']
        : ['O app espera o tempo pedido pelo servidor e tenta de novo sozinho.']
    };
  }
  if (/^Servidor parado/.test(msg)) {
    return {
      transitorio: true,
      titulo: 'O servidor do modelo parou de responder',
      detalhe: msg.slice(0, 250),
      passos: [
        'O servidor aceitou o pedido e travou no meio: nem o prompt nem a resposta avançam.',
        'Reinicie o servidor do modelo (llama.cpp, Ollama…) e clique em "Continuar de onde parou".'
      ]
    };
  }
  if (/^Stream interrompido/.test(msg)) {
    const noMeio = /chamada de ferramenta/.test(msg);
    return {
      transitorio: true,
      titulo: noMeio ? 'A conexão caiu no meio da resposta' : 'A conexão caiu antes da resposta',
      detalhe: noMeio ? `O stream de ${apiUrl} fechou no meio de uma chamada de ferramenta.` : `O stream de ${apiUrl} fechou sem enviar nada.`,
      passos: [
        'Costuma ser um proxy ou túnel encerrando a conexão enquanto o servidor processa um prompt longo.',
        'Se repetir, veja o terminal do servidor do modelo.'
      ]
    };
  }
  // Requisição recusada é determinística (o opencode também não repete InvalidRequest):
  // seis tentativas com espera só adiariam o cartão com a resposta do servidor. Ficam de
  // fora os 4xx que significam "agora não" (timeout, conflito, cedo demais) e o 424, que TGI e
  // Bedrock usam para "a geração falhou": a mesma requisição passou ao continuar.
  if (status >= 400 && status < 500 && ![408, 409, 424, 425].includes(status)) {
    return {
      transitorio: false,
      titulo: `O servidor recusou a requisição (HTTP ${status})`,
      detalhe: msg.slice(0, 400),
      passos: [
        'Os detalhes técnicos mostram o que o servidor recusou.',
        'Se começou depois de mudar uma configuração (nível de raciocínio, servidor MCP, modelo), desfaça a mudança e clique em "Continuar de onde parou".'
      ]
    };
  }
  if (status >= 500) {
    return {
      transitorio: true, // geração estocástica: repetir costuma resolver
      titulo: 'O servidor do modelo devolveu erro interno',
      detalhe: msg.slice(0, 250),
      passos: [
        'Costuma ser uma geração malformada e passa ao repetir.',
        'Se insistir, veja o terminal onde o servidor está rodando — o erro real aparece lá.'
      ]
    };
  }
  return {
    transitorio: true,
    titulo: 'Falha na requisição ao modelo',
    detalhe: msg.slice(0, 250),
    passos: ['Confira se o servidor do modelo continua rodando.']
  };
}

function respostaVazia(result) {
  const m = result && result.message;
  return !!m && !result.aborted && result.finishReason !== 'length' && !(m.content && m.content.trim()) && !(m.tool_calls && m.tool_calls.length);
}

// Chamada em STREAMING (SSE): dispara os callbacks conforme o texto chega e
// retorna a mensagem final montada (content, reasoning_content, tool_calls) + usage.
async function streamChatCompletion({ apiUrl, apiKey, payload, signal, onContent, onReasoning, onToolCall = null, onProgress = null, onConnected = null }) {
  const requestStartedAt = performance.now();
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  // Vigia de servidor travado: sem progresso do prompt, silêncio antes do primeiro byte pode ser
  // só um prompt longo, então ele só vale depois que algo chegou. O abort interno é distinto
  // do Parar do usuário para virar erro (e nova tentativa) em vez de "interrompido".
  const chaveProgress = `${apiUrl}::${payload.model}`;
  // return_progress por padrão: é o que faz o llama.cpp enviar prompt_progress DURANTE o
  // prefill, mantendo o túnel (Cloudflare/ngrok) vendo a conexão viva. Sem ele, um
  // contexto grande processa em silêncio e o túnel corta a conexão ociosa — "stream
  // fechou sem enviar nada". Servidores que ignoram o campo (Ollama, vLLM, LM Studio)
  // não se afetam; só um que o RECUSAR (4xx citando o campo) desliga o envio.
  const enviarProgress = progressRecusado !== chaveProgress;
  // A vigia "espera" progresso só se o servidor é llama.cpp de fato: para os demais o
  // relógio de silêncio começa no primeiro byte (recebeuAlgo), não no envio.
  const comProgresso = servidorLlamaCpp === chaveProgress;
  const interno = new AbortController();
  const repassaAbort = () => interno.abort();
  if (signal.aborted) interno.abort(); else signal.addEventListener('abort', repassaAbort, { once: true });
  let ultimoByte = Date.now(), recebeuAlgo = false, travou = false;
  const vigia = window.setInterval(() => {
    if ((comProgresso || recebeuAlgo) && Date.now() - ultimoByte > prazoParado()) { travou = true; interno.abort(); }
  }, Math.min(5000, prazoParado() / 4));
  const servidorParado = () => new Error(`Servidor parado: nada chegou de ${apiUrl} por ${Math.round(prazoParado() / 1000)} segundos.`);
  try {
  let response;
  try {
    response = await fetch(`${apiUrl}/chat/completions`, {
      method: 'POST', headers, signal: interno.signal,
      body: JSON.stringify({ ...payload, ...(enviarProgress ? { return_progress: true } : {}), stream: true, stream_options: { include_usage: true } })
    });
  } catch (err) {
    if (travou) throw servidorParado();
    if (err.name === 'AbortError') return { message: { role: 'assistant', content: '', reasoning_content: '', tool_calls: undefined }, usage: null, finishReason: null, aborted: true, timing: { totalMs: 0, ttftMs: 0, genMs: 0 }, timings: null };
    throw err;
  }
  ultimoByte = Date.now();
  enderecosQueResponderam.add(apiUrl);
  if (!response.ok) {
    const body = await response.text();
    // 600, e não 300: o llama.cpp responde erro de template despejando ANTES o trecho do
    // Jinja, e a frase que diz o que ele recusou (e o que aceita) só vem no fim — cortar
    // curto demais escondia justamente a parte que o recusouRaciocinio procura.
    const erro: Error & { retryAfterMs?: number; progressoRecusado?: boolean } = new Error(`HTTP ${response.status}: ${truncate(body, 600)}`);
    erro.retryAfterMs = retryAfterMs(response.headers.get('retry-after'), body);
    // O servidor não aceita o return_progress (alguns gateways estritos): para de
    // enviá-lo para este endpoint+modelo e o reenvio sai sem o campo, sem gastar tentativa.
    // A marca vai no ERRO, e só quando o campo foi de fato enviado nesta requisição: o
    // teste antigo olhava só o texto, e um 4xx com "invalid argument" por OUTRO motivo,
    // depois de o campo já ter saído, reenviava em looping sem fim e sem espera.
    if (!/reasoning_content/.test(body) && enviarProgress && response.status >= 400 && response.status < 500 &&
      /return_progress|unrecognized|unknown field|invalid field|unsupported field|extra field|unexpected field|invalid argument/i.test(body)) {
      progressRecusado = chaveProgress;
      erro.progressoRecusado = true;
    }
    throw erro;
  }
  if (onConnected) onConnected();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '', reasoning = '';
  const toolAcc = [];
  let usage = null, timings = null, finishReason = null, aborted = false, apiError = null, viuDone = false;
  const startedAt = requestStartedAt;
  let firstTokenAt = 0; // tempo até o primeiro token (TTFT)

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (!done) {
        ultimoByte = Date.now(); recebeuAlgo = true;
        buffer += decoder.decode(value, { stream: true });
      } else {
        // A última linha também conta: servidor que fecha sem o "\n" final perderia
        // justamente o chunk do finish_reason, e a resposta pareceria cortada.
        buffer += decoder.decode() + '\n';
      }
      const lines = buffer.split('\n');
      buffer = lines.pop(); // guarda a última linha (possivelmente incompleta)
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || !line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') { viuDone = true; continue; }
        let json;
        try { json = JSON.parse(data); } catch (e) { continue; }
        if (json.error) { apiError = json.error; continue; }
        if (json.usage) usage = json.usage;
        if (json.timings) timings = json.timings; // llama.cpp: cache_n, prompt_n, prompt_per_second
        if (json.prompt_progress && onProgress) onProgress(json.prompt_progress);
        const choice = json.choices && json.choices[0];
        if (!choice) continue;
        const delta = choice.delta || {};
        if ((delta.reasoning_content || delta.content) && !firstTokenAt) firstTokenAt = performance.now();
        // Os callbacks recebem o DELTA, não o texto acumulado: mandar o acumulado obrigava
        // a tela a reescrever o bloco inteiro a cada token (custo O(n²) — ver criaEscritorStream).
        if (delta.reasoning_content) { reasoning += delta.reasoning_content; onReasoning && onReasoning(delta.reasoning_content); }
        if (delta.content) { content += delta.content; onContent && onContent(delta.content); }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const i = tc.index ?? 0;
            if (!toolAcc[i]) toolAcc[i] = { id: '', type: 'function', function: { name: '', arguments: '' } };
            if (tc.id) toolAcc[i].id = tc.id;
            if (tc.function && tc.function.name) toolAcc[i].function.name = tc.function.name;
            if (tc.function && tc.function.arguments) toolAcc[i].function.arguments += tc.function.arguments;
            // O acumulado (e não o delta) porque quem desenha o progresso precisa saber
            // ONDE cada campo do JSON começou — e isso só se enxerga na string inteira.
            if (onToolCall) onToolCall(i, toolAcc[i].function.name, toolAcc[i].function.arguments);
          }
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
      if (done) break;
    }
  } catch (err) {
    if (travou) throw servidorParado();
    if (err.name === 'AbortError') aborted = true;
    else throw err;
  }

  // Servidor que falha depois de abrir o stream já respondeu 200: o erro vem num `data:`. Tratado
  // à parte, ele encerrava a tarefa na primeira falha, até as que passam ao repetir (visto aos 24
  // min de uma execução: "the prompt names an image that is not registered"; continuar resolveu).
  if (apiError && !aborted) throw new Error(`HTTP ${statusDoErroNoStream(apiError)}: ${truncate(JSON.stringify({ error: apiError }), 600)}`);

  const tool_calls = toolAcc.filter(Boolean);
  // Proxy/túnel que derruba a conexão ociosa (prompt longo processando) ou servidor que
  // reinicia o slot fecham o stream sem finish_reason nem [DONE]. Sem isto a queda chegava
  // ao loop como "o modelo não respondeu nada" e o turno morria sem nova tentativa.
  const semFim = !aborted && !finishReason && !viuDone;
  if (semFim && !content.trim() && !tool_calls.length)
    throw new Error('Stream interrompido: a conexão fechou antes de qualquer resposta.');
  // O usage vem no último chunk (include_usage): sem ele também, a conexão caiu no meio.
  // Com uma chamada pela metade, executar o JSON quebrado devolveria ao modelo um erro que
  // ele não cometeu; repetir a requisição é barato com o cache de prefixo. Texto pela metade
  // não é repetido — servidor que omita os três marcadores existe e continuaria funcionando
  // —, mas volta marcado como `cortado` para a tela avisar e oferecer o "Continuar".
  const caiuNoMeio = semFim && !usage;
  if (caiuNoMeio && tool_calls.some(tc => !jsonCompleto(tc.function.arguments)))
    throw new Error('Stream interrompido: a conexão fechou no meio de uma chamada de ferramenta.');
  const endedAt = performance.now();
  const timing = {
    totalMs: endedAt - startedAt,
    ttftMs: firstTokenAt ? firstTokenAt - startedAt : 0,
    genMs: firstTokenAt ? endedAt - firstTokenAt : 0 // tempo de geração (após o 1º token)
  };
  return {
    message: { role: 'assistant', content, reasoning_content: reasoning, tool_calls: tool_calls.length ? tool_calls : undefined },
    usage, finishReason, aborted, timing, timings, cortado: caiuNoMeio && !tool_calls.length
  };
  } finally { clearInterval(vigia); signal.removeEventListener('abort', repassaAbort); }
}

function jsonCompleto(texto: string) {
  try { JSON.parse(texto || '{}'); return true; } catch { return false; }
}

// Calcula as métricas exibidas abaixo da resposta (velocidade, tokens, tempo)
function buildResponseStats(usage, timing, timings = null) {
  if (!timing) return null;
  // Do llama.cpp: quanto do prompt veio do cache de prefixo (cache_n) e quanto precisou ser
  // processado (prompt_n). É o número que mostra se a compactação está preservando o prefixo.
  const reusados = timings ? Number(timings.cache_n) || 0 : 0;
  const lidos = timings ? Number(timings.prompt_n) || 0 : 0;
  const completion = usage ? (usage.completion_tokens || 0) : 0;
  const genSec = timing.genMs > 0 ? timing.genMs / 1000 : 0;
  const tps = (completion > 0 && genSec > 0) ? completion / genSec : 0;
  return {
    tps: Math.round(tps * 10) / 10,
    completion,
    prompt: usage ? (usage.prompt_tokens || 0) : 0,
    total: usage ? (usage.total_tokens || 0) : 0,
    totalSec: Math.round((timing.totalMs / 1000) * 10) / 10,
    ttftSec: Math.round((timing.ttftMs / 1000) * 10) / 10,
    ...(reusados + lidos > 0 ? { cachePct: Math.round(reusados * 100 / (reusados + lidos)) } : {}),
    ...(timings && timings.prompt_per_second && lidos > 0 ? { ppTps: Math.round(timings.prompt_per_second) } : {})
  };
}

// Renderiza a linha de métricas abaixo de uma bolha do agente
function renderMsgStats(msgDiv, stats) {
  if (!msgDiv || !stats) return;
  const parts = [];
  if (stats.tps > 0) parts.push(`${stats.tps} tok/s`);
  if (stats.completion > 0) parts.push(`+${stats.completion} contexto`);
  if (stats.totalSec > 0) parts.push(`${stats.totalSec}s até a finalização`);
  if (stats.ttftSec > 0) parts.push(`${stats.ttftSec}s até 1º token`);
  if (stats.cachePct != null) parts.push(`cache ${stats.cachePct}%`);
  if (stats.ppTps > 0) parts.push(`leitura ${stats.ppTps} tok/s`);
  if (!parts.length) return;
  const bar = document.createElement('div');
  bar.className = 'msg-stats';
  bar.innerText = parts.join('  ·  ');
  msgDiv.appendChild(bar);
}

// Bolha de agente vazia para receber texto em streaming; retorna o .md-body
function createLiveAgentBody() {
  const chatBox = el('chat-box');
  el('studio-welcome')?.remove();
  chatBox.classList.remove('is-empty');
  const msgDiv = document.createElement('div');
  msgDiv.className = 'message agent streaming';
  const body = document.createElement('div');
  body.className = 'md-body';
  msgDiv.appendChild(body);
  chatBox.appendChild(msgDiv);
  scrollChat();
  return body;
}

// Escritor de texto em streaming — a correção do consumo de memória durante o raciocínio.
// Antes, cada token reescrevia o bloco inteiro (`el.innerText = tudoQueChegouAteAgora`).
// innerText descarta e recria o nó de texto E força reflow síncrono, então um raciocínio de
// N caracteres custava O(N²) de trabalho e de lixo: num "pensa muito" longo o processo
// passava de 9 GB e só voltava ao normal quando o GC alcançava, já com o stream encerrado.
// Aqui chega só o delta, que é acumulado num buffer e ANEXADO ao mesmo nó de texto uma vez
// por quadro — appendData não recria nada e o custo deixa de crescer com o tamanho do texto.
function criaEscritorStream(el) {
  const no = document.createTextNode('');
  el.appendChild(no);
  let pendente = '';
  let quadro = 0;

  const aplicar = () => {
    quadro = 0;
    if (!pendente) return;
    no.appendData(pendente);
    pendente = '';
    // Poda o começo ao passar do teto: o nó segue único e o custo de layout para de subir.
    const excesso = no.length - MAX_REASONING_DOM_CHARS;
    if (excesso > 0) no.deleteData(0, excesso);
    scrollChat();
  };

  return {
    escreve(delta) {
      if (!delta) return;
      pendente += delta;
      if (!quadro) quadro = requestAnimationFrame(aplicar);
    },
    // Fim do stream: descarrega o que sobrou no buffer.
    encerra() {
      if (quadro) { cancelAnimationFrame(quadro); quadro = 0; }
      aplicar();
    },
    // O elemento vai ser removido ou reescrito como markdown — o quadro pendente escreveria
    // num nó que já não está mais na árvore.
    descarta() {
      if (quadro) { cancelAnimationFrame(quadro); quadro = 0; }
      pendente = '';
    }
  };
}

// Bloco de raciocínio aberto para streaming; retorna { details, body }
function createLiveReasoning() {
  const chatBox = el('chat-box');
  const details = document.createElement('details');
  details.className = 'reasoning viva';
  details.open = true;
  const summary = document.createElement('summary');
  summary.innerText = 'Pensando…';
  const body = document.createElement('div');
  body.className = 'reasoning-body';
  details.appendChild(summary);
  details.appendChild(body);
  chatBox.appendChild(details);
  scrollChat();
  return { details, summary, body, inicio: Date.now() };
}

// Quantos tokens o prompt deve custar. Conta o CONTEÚDO, não o JSON: as aspas, os escapes
// e os nomes dos campos incham o `JSON.stringify` em mais de 20% (medido contra o número
// que o servidor devolveu — 150 mil estimados para 123 mil reais), e este número aparece
// na tela para o usuário.
function estimaTokensDoPrompt(mensagens): number {
  return Math.round((caracteresDasMensagens(mensagens) + ultimoToolsChars) / charsPorToken());
}
function caracteresDasMensagens(mensagens): number {
  let chars = 0;
  for (const m of mensagens) {
    if (typeof m.content === 'string') chars += m.content.length;
    else if (Array.isArray(m.content)) {
      // Conteúdo multimodal: a imagem não é texto e não entra por caractere.
      for (const parte of m.content) if (parte && parte.type === 'text') chars += (parte.text || '').length;
    }
    for (const tc of (m.tool_calls || [])) chars += ((tc.function || {}).arguments || '').length + 24;
    chars += (m.reasoning_content || '').length;
    chars += 24; // role, tool_call_id e a estrutura de cada mensagem
  }
  return chars;
}

// Chats que já tiveram uma requisição concluída desde que o app abriu — ou seja, cujo
// prefixo o servidor provavelmente ainda tem em cache. Vive na memória de propósito:
// reabrir o app zera o cache do servidor junto.
const chatsAquecidos = new Set<string>();

// Executa o ciclo de raciocínio/ferramentas até o modelo parar de chamar ferramentas
async function agentTurns(chat) {
  const { apiUrl, model, apiKey, temperature, topP, maxTokens, noThink } = state.settings;
  let nivelThink = THINK_LEVELS[state.settings.thinkLevel] || THINK_LEVELS.padrao;
  if (thinkRecusado) nivelThink = { ...nivelThink, payload: null };
  // noThink continua sendo respeitado: migraSettings converte a chave antiga, mas um store
  // escrito por uma versão mais nova em outra máquina pode trazer as duas.
  const semRaciocinio = nivelThink.semRaciocinio || noThink;

  // Montado a cada iteração porque a detecção de multimodal (refreshModelContext) roda
  // em paralelo e pode chegar depois do primeiro turno — o prompt precisa acompanhar,
  // senão o modelo é informado de que "vê" prints quando ainda não recebe imagem.
  const buildSystem = () => {
    // 'replace' descarta o prompt de fábrica INTEIRO — é escolha explícita do usuário,
    // avisada na tela, e só vale se ele escreveu alguma coisa: substituir por vazio
    // deixaria o agente sem instrução nenhuma e ele pararia de chamar ferramenta.
    const proprio = String(state.settings.customPrompt || '').trim();
    let s = (state.settings.promptMode === 'replace' && proprio)
      ? proprio
      : system_prompt(chat.path, state.settings.webSearch, visionEnabled(), state.settings.computerUse === true, pastaLivre);
    s += blocoInstrucoes();
    if (semRaciocinio) s += ' /no_think';
    ultimoSystemChars = s.length; // entra na conta do orçamento do histórico
    return s;
  };

  if (mcpEstado.length) aplicaEstadoMcp(await window.electronAPI.mcpStatus());
  // Recalculado a cada etapa: um load_mcp_tools acrescenta schemas para a requisição seguinte.
  let toolset = activeTools(chat);
  ultimoToolsChars = JSON.stringify(toolset).length;
  const trava = new LoopGuard();
  apertoPoda = 1;
  // Pessimista de propósito: só a resposta final completa desliga a marca. Qualquer outra
  // saída — erro, Parar, trava de iterações e até o app fechado no meio — deixa o botão
  // "Continuar de onde parou" no fim do chat, inclusive depois de reabrir.
  chat.interrompido = true;
  // Turno anterior que quebrou no meio das ferramentas (exceção, app fechado) deixa chamada
  // sem resposta, e o servidor recusaria esta requisição e todas as seguintes.
  if (reparaChamadasSemResposta(chat)) await renderActiveChat();

  await persist();

  let iterations = 0;

  // A trava de looping só recusa a chamada; o modelo preso num atrator repete a MESMA
  // resposta para sempre. Visto em uso real: 460 bloqueios seguidos da mesma edição, com a
  // trava de iterações desligada — cada um uma requisição com o contexto inteiro.
  let bloqueiosSeguidos = 0;
  // O vaivém de edição tem prints entre uma volta e outra, que zerariam a contagem acima.
  let recusasVaivem = 0;
  let paradaPorLoop = false;
  while (iterations < MAX_LOOP_ITERATIONS || !state.settings.safetyInteractions) {
    if (stopRequested) break;
    // Virada de turno: aqui toda chamada de ferramenta do turno anterior já tem a sua
    // resposta, então o histórico aguenta receber as mensagens que o usuário escreveu
    // durante a geração. Instrução nova zera a trava de iterações — o limite existe para
    // barrar o agente em looping sozinho, não a conversa que o usuário está conduzindo.
    if (drenaFila(chat, true)) { iterations = 0; bloqueiosSeguidos = 0; recusasVaivem = 0; trava.novaInstrucao(); await persist(); }
    iterations++;
    toolset = activeTools(chat);
    ultimoToolsChars = JSON.stringify(toolset).length;

    showTyping(0, 'preparando');
    // ANTES de montar o payload: num chat reaberto o cache de imagens está vazio, e o
    // toApiMessages só manda os pixels do que está nele — montar primeiro fazia a imagem
    // anexada sumir da conversa depois de fechar o app.
    await hydrateShots(chat.messages);
    if (stopRequested) break;

    // O payload é montado UMA vez por turno (antes ia dentro do laço de tentativas, e as
    // tentativas mandam exatamente o mesmo conteúdo). Além de poupar a poda repetida, é
    // daqui que sai o tamanho do contexto mostrado na espera.
    let mensagensApi = [{ role: 'system', content: buildSystem() }, ...toApiMessages(chat.messages)];
    let apertos = 0;
    const tokensDoPrompt = estimaTokensDoPrompt(mensagensApi);
    const contextoFrio = !chatsAquecidos.has(chat.id) && tokensDoPrompt >= LIMIAR_CONTEXTO_FRIO;
    showTyping(contextoFrio ? tokensDoPrompt : 0, 'modelo', prazoDoAvisoDeEspera(chat));
    setAppTitle('aguardando o modelo…');

    // Elementos de streaming (criados sob demanda quando o primeiro token chega)
    let liveBody = null, liveReason = null;
    let escritorBody = null, escritorReason = null, raciocinioFechado = false;
    let cardsVivos = [];  // índice do tool_call -> card mostrando os argumentos chegarem
    // Fecha no PRIMEIRO token de resposta ou de ferramenta, não no fim do stream: esperar o
    // fim deixava "pensando…" aberto enquanto a resposta inteira (ou um write_file grande) chegava.
    const fechaRaciocinio = () => {
      if (!liveReason || raciocinioFechado) return;
      raciocinioFechado = true;
      escritorReason.encerra();
      const { details, summary, inicio } = liveReason;
      summary.innerText = `Pensou por ${Math.max(1, Math.round((Date.now() - inicio) / 1000))} s`;
      details.open = false;
      details.classList.remove('viva');
    };
    const limpaCardsVivos = () => {
      for (const c of cardsVivos) if (c) c.remove();
      cardsVivos = [];
    };
    // Silêncio depois que o modelo já começou a responder é a chamada de ferramenta sendo
    // gerada num servidor que só a envia pronta (ver `aguarda`). O card de espera ocupa o
    // índice 0 e vira o card da chamada quando ela chega; se vier texto, ele sai.
    let ultimoDelta = 0;
    const iniciaVigia = () => {
      ultimoDelta = 0;
      return setInterval(() => {
        if (!ultimoDelta || stopRequested) return;
        const parado = Date.now() - ultimoDelta;
        if (!cardsVivos.length) {
          if (parado < 1500) return;
          fechaRaciocinio();
          cardsVivos[0] = criaCardFerramentaViva();
          mostraAtividade('Escrevendo a chamada');
        }
        cardsVivos[0]?.aguarda(parado);
      }, 500);
    };
    const onReasoning = (delta) => {
      ultimoDelta = Date.now();
      hideTyping();
      setAppTitle('pensando…');
      mostraAtividade('Pensando');
      execucaoAtual.chars += delta.length;
      if (!liveReason) {
        liveReason = createLiveReasoning();
        escritorReason = criaEscritorStream(liveReason.body);
      }
      escritorReason.escreve(delta);
    };
    const onContent = (delta) => {
      ultimoDelta = Date.now();
      if (cardsVivos.length === 1 && cardsVivos[0].vazio()) limpaCardsVivos();
      hideTyping();
      fechaRaciocinio();
      setAppTitle('gerando resposta…');
      mostraAtividade('Escrevendo a resposta');
      execucaoAtual.chars += delta.length;
      if (!liveBody) {
        liveBody = createLiveAgentBody();
        escritorBody = criaEscritorStream(liveBody); // texto puro enquanto digita; markdown ao finalizar
      }
      escritorBody.escreve(delta);
    };
    // Argumentos de ferramenta não passam por onContent: sem este callback, a tela fica
    // completamente parada do fim do texto até o resultado da ferramenta — o que num
    // write_file grande são dezenas de segundos que parecem travamento.
    const lidosDosArgs: number[] = [];
    const onToolCall = (i, nome, argsBrutos) => {
      ultimoDelta = Date.now();
      hideTyping();
      fechaRaciocinio();
      if (!cardsVivos[i]) cardsVivos[i] = criaCardFerramentaViva();
      cardsVivos[i].atualiza(nome, argsBrutos);
      const titulo = cardsVivos[i].tituloApp();
      if (titulo) { setAppTitle(titulo); const [texto, alvo] = cardsVivos[i].atividade(); mostraAtividade(texto, alvo); }
      const tamanho = (argsBrutos || '').length;
      execucaoAtual.chars += Math.max(0, tamanho - (lidosDosArgs[i] || 0));
      lidosDosArgs[i] = tamanho;
    };


    // Uma resposta ruim (ex.: tool_call malformado → 500 do llama.cpp) é transitória:
    // tenta de novo em vez de encerrar a run inteira. Abort do usuário não lança —
    // volta em result.aborted — então tudo que cai no catch é falha real.
    let result = null, lastErr = null;
    // Joga fora o que a tentativa perdida já tinha desenhado (texto, raciocínio e cards de
    // ferramenta) — sem isso o parcial da falha fica na tela junto com o da tentativa boa.
    const descartaParcial = () => {
      execucaoAtual.chars = 0; lidosDosArgs.length = 0;
      if (liveReason) { escritorReason.descarta(); liveReason.details.remove(); liveReason = null; escritorReason = null; raciocinioFechado = false; }
      if (liveBody) { escritorBody.descarta(); liveBody.parentElement.remove(); liveBody = null; escritorBody = null; }
      limpaCardsVivos();
    };
    const politica = new RetryPolicy();
    let vazias = 0;
    // Cada `continue` abaixo tem limite próprio — respostas vazias, recusa do raciocínio (no
    // máximo duas), return_progress (uma vez) e estouro de contexto (duas) —, e a política
    // de tentativas encerra o resto.
    while (true) {
      // Zerado a cada volta: uma resposta vazia seguida de uma queda deixava o resultado
      // VAZIO aqui, e o erro de rede aparecia como "o modelo não enviou uma resposta".
      result = null;
      abortController = new AbortController();
      const vigia = iniciaVigia();
      try {
        try {
        result = await streamChatCompletion({
          apiUrl, apiKey,
          payload: {
            model,
            messages: mensagensApi,
            tools: toolset, tool_choice: 'auto', temperature, top_p: topP, max_tokens: maxTokens,
            // Vazio no nível 'padrao' — ver THINK_LEVELS: campo desconhecido derruba servidor antigo.
            // E vazio também depois de uma recusa: reenviar o campo que acabou de dar erro
            // repetiria a mesma falha até a última tentativa.
            ...(nivelThink.payload || {})
          },
          signal: abortController.signal,
          onContent, onReasoning, onToolCall, onProgress: mostraProgressoDoPrompt, onConnected: mostraConexaoDaRequisicao
        });
        } finally { clearInterval(vigia); }
        lastErr = null;
        // Fim de turno sem texto nem ferramenta é geração estocástica (o Qwen fecha depois
        // do <think>, ou escreve o tool_call DENTRO dele) e passa ao repetir. Sem espera: o
        // servidor está de pé e o cache de prefixo deixa o reenvio barato.
        if (respostaVazia(result) && vazias < MAX_EMPTY_RETRIES && !stopRequested) {
          vazias++;
          descartaParcial();
          logSystem(`O modelo terminou sem texto nem ferramenta. Tentando de novo (${vazias}/${MAX_EMPTY_RETRIES}).`);
          showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
          continue;
        }
        break;
      } catch (err) {
        lastErr = err;
      } finally {
        abortController = null;
      }
      if (stopRequested) break;
      // Recusa do ajuste de raciocínio não é falha da conversa: o campo sai, a MESMA
      // mensagem é reenviada e o turno segue. Sem isto o turno inteiro se perdia por causa
      // de uma opção do menu — e o aviso na tela sai aqui, quando o erro de fato aconteceu,
      // e não por suspeita antes de enviar (ver recusouRaciocinio).
      if (nivelThink.payload && recusouRaciocinio(lastErr)) {
        descartaParcial();
        // Se o erro lista o que o servidor aceita ("Supported types are xhigh, medium,
        // and low"), em vez de jogar o ajuste fora o reenvio sai com o nível mais
        // próximo aceito — e a memória do menu se adapta para a próxima vez.
        const adaptado = !thinkRecusado ? adaptaNivelRaciocinio(nivelThink.payload, String((lastErr && lastErr.message) || '')) : null;
        thinkRecusado = state.settings.thinkLevel;
        if (adaptado) {
          const novo = adaptado.reasoning_effort ?? adaptado.enable_thinking;
          const novoRotulo = novo === true ? 'Ligado' : String(novo);
          // O aviso usa o rótulo ANTERIOR (o que foi recusado): "recusou 'Máximo',
          // reenviei com 'xhigh'". Só depois o payload vira o nível adaptado.
          avisaRaciocinioRecusado(nivelThink.rotulo, lastErr, novoRotulo);
          nivelThink = { ...nivelThink, rotulo: novoRotulo, payload: adaptado };
        } else {
          avisaRaciocinioRecusado(nivelThink.rotulo, lastErr);
          nivelThink = { ...nivelThink, payload: null };
        }
        showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
        continue; // o reenvio corrige a requisição: não gasta uma das tentativas de erro
      }
      if (/HTTP 4\d\d/.test(lastErr?.message || '') && /reasoning_content/.test(lastErr.message) && devolveRaciocinio()) {
        semRaciocinioNaEntrada.add(chaveDoModelo());
        descartaParcial();
        mensagensApi = [{ role: 'system', content: buildSystem() }, ...toApiMessages(chat.messages)];
        logSystem('O servidor não aceita de volta o raciocínio das etapas anteriores; reenviando sem ele.');
        showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
        continue;
      }
      // O servidor recusou o return_progress (gateway estrito): a conversa não falhou,
      // só o campo. Reenvia a MESMA mensagem sem ele, sem gastar tentativa — o prefill
      // segue e o túnel recebe o stream.
      if (lastErr && lastErr.progressoRecusado) {
        descartaParcial();
        logSystem('O servidor recusou o progresso do prompt; reenviando sem o campo.');
        showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
        continue;
      }
      if (ultimasImagens > MAX_VISION_IMAGES + 1 && recusaPorImagens(String(lastErr?.message || ''), politica.falhasAteAgora > 0) && encolheJanelaDeVisao(chat)) {
        descartaParcial();
        mensagensApi = [{ role: 'system', content: buildSystem() }, ...toApiMessages(chat.messages)];
        logSystem('O servidor não aguentou todas as imagens da conversa; reenviando só com a referência e as mais recentes.');
        showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
        continue;
      }
      // Estouro de contexto: a estimativa errou para menos. Em vez de encerrar o turno
      // (ideia do Roo Code), aperta a poda em 25% e remonta o payload, até duas vezes. O
      // llama.cpp diz quantos tokens o prompt tinha e qual é o n_ctx — dá para calibrar
      // a estimativa com o número real antes de remontar.
      const estouro = estourouContexto(lastErr);
      if (estouro && apertos < 2) {
        apertos++;
        apertoPoda *= 0.75;
        if (estouro.nPrompt) calibraTokens(caracteresDasMensagens(mensagensApi) + ultimoToolsChars, estouro.nPrompt);
        if (estouro.nCtx) state.modelCtx = estouro.nCtx;
        descartaParcial();
        mensagensApi = [{ role: 'system', content: buildSystem() }, ...toApiMessages(chat.messages)];
        logSystem(`Contexto excedido. Compactando e reenviando (${apertos}/2).`);
        showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
        continue;
      }
      // Repetir só faz sentido para falha transitória; servidor fora do ar ou modelo
      // inexistente falham igual em todas as tentativas e só atrasam o diagnóstico.
      const espera = esperaParaRepetir(lastErr, politica, apiUrl, model);
      if (espera === null) break;
      descartaParcial();
      if (!await waitForReconnect(classificaErroDeRequisicao(lastErr, apiUrl, model), politica.falhasAteAgora + 1, espera, tetoDeTentativas(lastErr))) { lastErr = null; break; }
      showTyping(0, 'modelo', prazoDoAvisoDeEspera(chat));
    }

    // O stream acabou (ou foi abortado): joga na tela o que ficou no buffer do último
    // quadro, senão o fim do texto some justamente quando ele para de ser atualizado.
    if (escritorReason) escritorReason.encerra();
    if (escritorBody) escritorBody.encerra();

    if (!result) {
      hideTyping();
      // O pedaço que a tentativa perdida desenhou não entra no histórico: deixá-lo na tela
      // mostraria um texto que o modelo não vai enxergar ao continuar.
      descartaParcial();
      if (lastErr) appendErrorCard(classificaErroDeRequisicao(lastErr, apiUrl, model));
      else appendError('Requisição interrompida.');
      break;
    }

    hideTyping();

    trackUsage(result.usage);
    execucaoAtual.tokens += result.usage?.completion_tokens || execucaoAtual.chars / charsPorToken();
    execucaoAtual.chars = 0;
    if (result.usage && result.usage.prompt_tokens) calibraTokens(caracteresDasMensagens(mensagensApi) + ultimoToolsChars, result.usage.prompt_tokens);
    chatsAquecidos.add(chat.id); // o servidor acabou de ver este prefixo
    const message = result.message;
    const aborted = result.aborted || stopRequested;
    // Interrompido: os tool_calls não são guardados (ficariam órfãos), então os cards da
    // ditada também não têm mais o que virar.
    if (aborted) limpaCardsVivos();

    // A API responde 200 mesmo quando corta no limite de tokens; sem este aviso o corte
    // passa silencioso (e um tool_call cortado chega como JSON inválido logo abaixo).
    if (result.finishReason === 'length' && !aborted) {
      logSystem(`Resposta cortada no limite de ${maxTokens} tokens. Aumente "Máximo de tokens por resposta" nas configurações se isso se repetir.`);
    }
    if (result.cortado && !aborted) {
      logSystem('A conexão fechou antes do fim da resposta (sem o sinal de término do servidor): o texto pode estar incompleto.');
    }

    fechaRaciocinio();

    // Se foi interrompido, NÃO guarda tool_calls (ficariam órfãos, sem resposta → erro no próximo turno)
    const hasContent = !!(message.content && message.content.trim());
    const stats = buildResponseStats(result.usage, result.timing, result.timings);
    const stored: ChatMessage = { role: 'assistant', content: message.content || '' };
    if (!aborted && message.tool_calls && message.tool_calls.length > 0) {
      stored.tool_calls = message.tool_calls;
      if (message.reasoning_content?.trim()) stored.reasoning_content = message.reasoning_content;
    }

    if (hasContent || stored.tool_calls) {
      if (hasContent && stats) stored.stats = stats; // guarda métricas para reexibir no reload
      chat.messages.push(stored);
      const assistantIndex = chat.messages.length - 1;
      if (hasContent) {
        // Finaliza a bolha: re-renderiza como markdown, adiciona botão de regenerar e as métricas
        const bubble = liveBody ? liveBody.parentElement : null;
        if (liveBody) {
          if (escritorBody) escritorBody.descarta(); // innerHTML abaixo troca o nó de texto
          renderMarkdownInto(liveBody, message.content);
          bubble.classList.remove('streaming');
          attachMsgAction(bubble, 'regenerate', assistantIndex);
          renderMsgStats(bubble, stats);
        } else {
          const div = appendMessage(message.content, 'agent', assistantIndex);
          renderMsgStats(div, stats);
        }
        maybeRenameChat(chat);
      } else if (liveBody) {
        liveBody.parentElement.remove();
      }
    } else if (liveBody) {
      liveBody.parentElement.remove(); // nada de útil: descarta a bolha
    }

    // Parada solicitada durante o stream
    if (aborted) {
      logSystem('Geração interrompida pelo usuário.');
      break;
    }

    if (!hasContent && !message.tool_calls?.length && !aborted) {
      const soPensou = !!(message.reasoning_content && message.reasoning_content.trim());
      appendErrorCard({
        titulo: 'O modelo não enviou uma resposta',
        detalhe: result.finishReason === 'length' ? 'O orçamento de tokens terminou antes da resposta.'
          : soPensou ? `O modelo só raciocinou e parou, sem texto nem ferramenta, em ${MAX_EMPTY_RETRIES + 1} tentativas.`
          : `A requisição terminou sem texto nem ferramentas, em ${MAX_EMPTY_RETRIES + 1} tentativas.`,
        passos: result.finishReason === 'length' ? ['Aumente o limite de tokens ou reduza o raciocínio.']
          : soPensou ? ['Clique em "Continuar de onde parou" para ele seguir.', 'Se repetir, baixe o nível de raciocínio no compositor.']
          : ['Clique em "Continuar de onde parou" para tentar de novo. Se repetir, confira o servidor do modelo.']
      });
    }

    // Sem chamadas de ferramenta → o agente terminou
    if (!message.tool_calls || message.tool_calls.length === 0) {
      limpaCardsVivos();
      // ...a não ser que o usuário tenha escrito algo enquanto ele respondia: a fila é
      // entregue no topo do while e a conversa continua, em vez de encerrar a run e
      // obrigar o usuário a mandar de novo.
      if (filaMensagens.length && !stopRequested) { await persist(); continue; }
      // Só a resposta inteira encerra a tarefa; vazia ou cortada (no limite de tokens ou na
      // conexão) deixa o "Continuar de onde parou" à mão.
      chat.interrompido = !hasContent || result.finishReason === 'length' || !!result.cortado;
      break;
    }

    // Os cards que já apareceram durante o stream viram os definitivos, na mesma ordem
    // dos tool_calls: reaproveitá-los evita a chamada sumir e reaparecer na tela.
    const cardsDoStream = cardsVivos.filter(Boolean);
    cardsVivos = [];

    // Executa cada ferramenta solicitada
    for (const [idx, toolCall] of message.tool_calls.entries()) {
      const cardStream = cardsDoStream[idx] || null;
      cardsDoStream[idx] = null;
      const fn = toolCall && toolCall.function;
      const name = (fn && fn.name) || '';
      let result;
      let image = null;      // print do capture_page, quando houver
      let alteracao = null;  // {snapshotId, arquivo, +/-} das ferramentas que mexem em arquivo
      let diffVivo = null;   // diff já calculado desta execução (evita recalcular agora)

      if (!name) {
        // Modelos quantizados às vezes emitem tool_calls malformados
        if (cardStream) cardStream.remove();
        result = JSON.stringify({ error: 'Malformed tool call: function name is missing.' });
        appendToolLog(`⚠ tool_call ignorado (malformado)`);
      } else {
        let args = null;
        try {
          args = fn.arguments ? JSON.parse(fn.arguments) : {};
        } catch (e) {
          args = null;
        }

        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          // Argumentos cortados ou corrompidos. Executar assim mesmo chamaria a ferramenta
          // com os campos undefined (write_file criaria um arquivo chamado "undefined"),
          // então devolve o erro ao modelo para ele refazer a chamada.
          if (cardStream) cardStream.remove();
          result = JSON.stringify({ error: `Arguments for ${name} must be a complete JSON object. The call may have been truncated. Resend valid JSON; split large changes into smaller edits.` });
          appendToolLog(`⚠ ${name}: argumentos inválidos, chamada não executada`);
        } else {
          const card = appendToolCall(name, args, cardStream ? cardStream.encerra() : null);
          if (toolCall?.id) card.dataset.toolCallId = toolCall.id;
          const chaveLoop = chaveDaChamada(name, args);
          const repetida = name === 'ask_user' ? 0 : trava.bloqueia(chaveLoop);
          const edicaoRepetida = name === 'edit_file' ? vezesJaAplicada(chat.messages, args) : 0;
          const vaivem = !repetida && edicaoRepetida >= EDICAO_REPETIDA_MAX;
          // Modo manual: pede confirmação para ações que executam/apagam
          const decision = repetida || vaivem ? 'loop' : stopRequested ? 'parado' : await maybeConfirmTool(name, args);
          if (decision === 'parado') {
            // Parar no meio de uma resposta com várias chamadas: as que faltam não rodam, mas
            // cada uma precisa de um resultado (tool_call sem resposta derruba a requisição
            // seguinte). "Rejeitada" ensinaria o modelo a não repeti-la ao continuar.
            result = JSON.stringify({ success: false, cancelled: true, error: 'Not run: the user stopped the agent before this call. Run it again if it is still needed.' });
            fillToolResult(card, name, result);
          } else if (decision === 'loop') {
            bloqueiosSeguidos++;
            if (vaivem) recusasVaivem++;
            // Nem pede confirmação: a resposta seria a mesma das duas vezes anteriores.
            result = vaivem
              ? JSON.stringify({ error: `Loop detected: this exact edit_file was already applied ${edicaoRepetida} times in this conversation, so something keeps undoing it (often your own other edit to the same lines) or it does not fix the problem. It was not applied again. Stop alternating between versions: re-read the current code, pick one version and verify it, or ask the user.` })
              : JSON.stringify({ error: `Loop detected: this exact ${name} call already returned the same result ${repetida} times in a row, with nothing that has side effects in between. It was not run again — the result would be identical. Use the earlier result, change the approach, or ask the user.` });
            fillToolResult(card, name, result);
          } else if (decision === 'reject') {
            result = JSON.stringify({ rejected: true, error: 'The user rejected this action. Do not repeat it; wait for new instructions or propose an alternative.' });
            fillToolResult(card, name, result);
            logSystem(`Ação rejeitada pelo usuário: ${(TOOL_META[name] && TOOL_META[name].label) || name}`);
          } else {
            bloqueiosSeguidos = 0;
            execucaoAtual.acoes++;
            mostraAtividade(fazendo(name, TOOL_META[name]?.label), q('.tool-alvo', card).textContent);
            setAppTitle(`executando: ${(TOOL_META[name] && TOOL_META[name].label) || name}`);
            // O carregador mexe no chat (quais schemas vão no payload), que o runTool não recebe.
            // Chamar uma adiada sem carregar também vale: o nome está no índice e o servidor
            // valida os argumentos; ela passa a ir com o schema dali em diante.
            if (mcpAdiadas.has(name)) marcaMcpCarregada(chat, [name]);
            marcaFerramentaRodando(card, name);
            const execucao = name === 'load_mcp_tools' ? Promise.resolve(carregaFerramentasMcp(chat, args)) : runTool(name, args, chat.path, toolCall && toolCall.id);
            // Subagentes e pergunta tratam o Parar por conta própria e devolvem o parcial.
            const saida = TRATAM_PARADA.has(name) ? await execucao : await Promise.race([execucao, sinalDeParada.promessa]);
            // Ferramentas que produzem algo além de texto (print, diff) devolvem objeto;
            // as demais devolvem a string que vai direto para o modelo.
            if (saida === PAROU) {
              result = JSON.stringify({ success: false, cancelled: true, error: 'Stopped by the user before this tool returned. Its effects, if any, are unknown: check them before relying on them.' });
            } else if (saida && typeof saida === 'object') {
              result = saida.text;
              if (saida.image) {
                guardaNoCacheDeImagens(saida.image.path, saida.image.dataUrl);
                image = { path: saida.image.path, width: saida.image.width, height: saida.image.height };
              }
              if (saida.alteracao) {
                execucaoAtual.arquivos.add(saida.alteracao.arquivo);
                execucaoAtual.mais += Number(saida.alteracao.adicionadas) || 0;
                execucaoAtual.menos += Number(saida.alteracao.removidas) || 0;
                alteracao = saida.alteracao;
                diffVivo = saida.diff; // já calculado; na recarga o card busca de novo pelo snapshotId
              }
            } else {
              result = saida;
            }
            fillToolResult(card, name, result, { image, alteracao, diff: diffVivo });
            refreshProcesses(); // atualiza o painel de processos (pode ter subido/encerrado algo)
            // A resposta do usuário a uma pergunta é instrução nova, igual a uma mensagem.
            if (name === 'ask_user') trava.novaInstrucao();
            else trava.registra(chaveLoop, String(result ?? ''), temEfeito(name, args) || (mcpRota.has(name) && !mcpRota.get(name).readOnly));
          }
        }
      }

      const toolMsg: ChatMessage = {
        role: 'tool',
        tool_call_id: toolCall && toolCall.id,
        name: name || 'unknown',
        content: result
      };
      // Guarda só o CAMINHO do print: o base64 fica no cache em memória, porque gravá-lo
      // no histórico incharia o app-store.json em centenas de KB por captura.
      if (image) toolMsg.image = image;
      // Mesma lógica para o diff: no histórico fica só a referência do instantâneo
      // (que já tem o antes e o depois em disco) e os contadores do cabeçalho.
      if (alteracao) toolMsg.alteracao = alteracao;
      retainToolOutput(toolMsg);
      chat.messages.push(toolMsg);
    }
    // Sobra quando o modelo anuncia mais chamadas do que entrega de fato.
    for (const c of cardsDoStream) if (c) c.remove();

    await persist();
    if (bloqueiosSeguidos >= BLOQUEIOS_PARA_PARAR || recusasVaivem >= BLOQUEIOS_PARA_PARAR) { paradaPorLoop = true; break; }
  }

  if (paradaPorLoop) appendError(`${recusasVaivem >= BLOQUEIOS_PARA_PARAR ? `O agente tentou ${recusasVaivem} vezes reaplicar uma edição que já tinha feito e desfeito várias vezes` : `O agente repetiu ${bloqueiosSeguidos} vezes seguidas uma chamada já bloqueada por looping`}, e a execução foi parada. Diga o que fazer de diferente, ou clique em "Continuar de onde parou" para ele tentar outra abordagem.`);

  if (iterations >= MAX_LOOP_ITERATIONS && state.settings.safetyInteractions) appendError(`Trava de segurança: ${MAX_LOOP_ITERATIONS} iterações seguidas. Se ainda precisava continuar, clique em "Continuar de onde parou".`);
}

// O servidor reparseia os arguments de TODO tool_call do histórico a cada requisição.
// Um único arguments inválido (ex.: chamada cortada no limite de tokens) faz toda
// requisição seguinte falhar com HTTP 500 — o chat trava de vez, e repetir não adianta
// porque o erro vem do histórico, não da geração. Só sai daqui JSON parseável.
function sanitizeToolCalls(toolCalls) {
  return toolCalls.map(tc => {
    const fn = (tc && tc.function) || {};
    try {
      JSON.parse(fn.arguments || '{}');
      return tc;
    } catch (e) {
      return { ...tc, function: { ...fn, arguments: '{}' } };
    }
  });
}

// --------------------------------------------------------------------------
//  Compactação de contexto
// --------------------------------------------------------------------------
const PODA_AVISO = '[Old result compacted. Retrieve its retained content with read_tool_result; never repeat an action with side effects just to recover output.]';
function historyResultNotice(message) {
  return JSON.stringify({ compacted: true, result_id: `history:${message.tool_call_id}`, note: 'Use read_tool_result to retrieve this original tool output from the chat history. Do not repeat the original action.' });
}

// Decide o que encurtar para o payload caber no contexto: resultados de ferramenta e o código
// das chamadas antigas. Devolve índice -> conteúdo novo (tool) ou chamadas encurtadas
// (assistant). A mensagem NUNCA é removida: um tool_call sem o 'tool'
// correspondente faz o servidor recusar a requisição inteira. E vale só para o que é
// ENVIADO — o histórico salvo continua completo, na tela e ao reabrir o chat.
function compactToolResults(messages) {
  const ctx = state.modelCtx || ASSUMED_CTX_WHEN_UNKNOWN;
  // Reserva o que não é histórico: o prompt de sistema (que vai junto em toda requisição)
  // e o espaço da resposta. O piso evita orçamento negativo se maxTokens for quase a janela.
  const reserva = reservaTokens(ctx);
  const tokensHistorico = Math.max(ctx - reserva, Math.floor(ctx * HISTORY_MIN_FRACTION));
  // O teto do usuário só APERTA: ele existe para pagar menos por requisição, não para
  // liberar mais do que o modelo aguenta. Com n_ctx grande (262k, por exemplo) o orçamento
  // do contexto sozinho nunca dispara a poda, e cada requisição reenvia o histórico inteiro.
  const capUsuario = Number(state.settings.historyCap) || 0;
  const teto = capUsuario > 0 ? Math.min(tokensHistorico, capUsuario) : tokensHistorico;
  const orcamento = Math.floor(teto * charsPorToken() * apertoPoda);
  // A poda DISPARA no orçamento, mas desce até o alvo de uma vez — ver PODA_FOLGA e
  // src/poda.ts: parar no mínimo que cabe faz o turno seguinte podar mais um pedaço, e cada
  // poda muda o prefixo que o cache do servidor reaproveitaria.
  const chat = activeChat();
  // Marca além do fim só existe em chat truncado antes do truncaHistorico existir. Não dá
  // para saber onde foi o corte, então a poda recomeça do zero: uma quebra de cache, em vez
  // de compactar para sempre até o resultado que acabou de chegar.
  if (chat && ((chat.podaManualAte || 0) > messages.length || (chat.podaAutoAte || 0) > messages.length)) {
    chat.podaManualAte = 0;
    chat.podaAutoAte = 0;
  }
  const { subs, auto } = planoDePoda(messages, {
    orcamento, alvo: Math.floor(orcamento * PODA_FOLGA),
    manual: Math.min((chat && chat.podaManualAte) || 0, messages.length),
    auto: (chat && chat.podaAutoAte) || 0,
    manterRecentes: KEEP_RECENT_TOOL_RESULTS, cortaMin: CLIP_MIN_CHARS,
    saltoMin: Math.floor(orcamento * PODA_SALTO_MIN), aviso: historyResultNotice
  });
  if (chat) chat.podaAutoAte = auto;
  return subs;
}

// Só volta o raciocínio que o próprio servidor mandou nesse campo; quem o recusar na entrada entra aqui.
const semRaciocinioNaEntrada = new Set<string>();
const chaveDoModelo = () => `${state.settings.apiUrl}|${state.settings.model}`;
const devolveRaciocinio = () => !semRaciocinioNaEntrada.has(chaveDoModelo());
let ultimoRaciocinioChars = 0;

const FUNDO_TRANSPARENTE = 'shown here over flat gray (#808080), which is not part of the picture';
const IMAGEM_FORA_DA_JANELA = '\n[This image is no longer attached, to save context: you cannot see it now. If you need it, call the tool that returned it again.]';

function toApiMessages(messages) {
  const visao = visionEnabled();
  const comPrint = visao ? recentShotIndexes(messages) : new Set<number>();
  // Antes da poda: a reserva dela desconta os tokens de visão das imagens que vão junto.
  ultimasImagens = 0;
  for (const i of comPrint) ultimasImagens += imagensDaMensagem(messages[i]).length;
  const tetoRaciocinio = (state.modelCtx || ASSUMED_CTX_WHEN_UNKNOWN) * RACIOCINIO_FRACAO * charsPorToken();
  const raciocinio = podaRaciocinio(messages, tetoRaciocinio, tetoRaciocinio / 2);
  ultimoRaciocinioChars = devolveRaciocinio() ? raciocinio : 0;
  const compactados = compactToolResults(messages);
  // A contagem sobe a cada turno, então comparar com a anterior avisava de novo toda
  // vez. O usuário só precisa saber UMA vez que a compactação entrou; o estado contínuo
  // fica no indicador de contexto do cabeçalho, que não polui a conversa.
  if (compactados.size > 0 && !avisouPoda) {
    avisouPoda = true;
    notifica('Contexto quase cheio: resultados antigos de ferramenta passaram a ser enviados encurtados ao modelo (continuam completos aqui). Use o botão de compactar, ao lado do clipe de anexo, para liberar espaço de vez.');
  }
  ultimaPoda = compactados.size;
  const repetidos = bloqueiosRepetidos(messages);
  return messages.map((m, i) => {
    const podado = compactados.get(i);
    if (typeof podado === 'string') return { role: 'tool', tool_call_id: m.tool_call_id, name: m.name, content: podado };
    const copy: ChatMessage = { role: m.role };
    if (m.role === 'user' && m.attachments && m.attachments.length) {
      // Imagem anexada vai como PIXEL quando o modelo é multimodal — antes só o nome e o
      // tamanho chegavam, e o agente gastava dezenas de chamadas analisando o arquivo por
      // fora (num teste, instalou o Pillow e escreveu um OCR em Python) para responder o
      // que a visão responde de primeira.
      const pixels = comPrint.has(i)
        ? imagensDaMensagem(m).filter(p => shotCache.has(p))
        : [];
      const texto = buildAttachmentBlock(m.attachments, new Set(pixels)) + (m.content || '');
      copy.content = pixels.length
        ? [{ type: 'text', text: texto },
           ...pixels.map(p => ({ type: 'image_url', image_url: { url: shotCache.get(p) } }))]
        : texto;
    } else if (comPrint.has(i) && m.image && shotCache.has(m.image.path)) {
      // O print entra como parte de conteúdo da própria mensagem de ferramenta: é onde
      // ele pertence, e evita inventar uma mensagem de usuário que o modelo não enviou.
      copy.content = [
        { type: 'text', text: m.content },
        { type: 'image_url', image_url: { url: shotCache.get(m.image.path) } }
      ];
    } else if (m.content !== undefined) {
      copy.content = m.content;
      // O texto do resultado continua dizendo que a imagem está anexada; sem o aviso o modelo
      // "compara" com pixels que não recebeu.
      if (visao && m.role === 'tool' && m.image && !comPrint.has(i) && typeof m.content === 'string') copy.content += IMAGEM_FORA_DA_JANELA;
    }
    if (m.role === 'user' && m.duranteExecucao) {
      if (typeof copy.content === 'string') copy.content += '\n\n' + NOTA_DURANTE_EXECUCAO;
      else if (Array.isArray(copy.content) && copy.content[0]?.type === 'text') copy.content[0].text += '\n\n' + NOTA_DURANTE_EXECUCAO;
    }
    if (m.reasoning_content && devolveRaciocinio()) copy.reasoning_content = m.reasoning_content;
    if (m.tool_calls) copy.tool_calls = sanitizeToolCalls(Array.isArray(podado) ? podado : m.tool_calls);
    if (m.tool_call_id) copy.tool_call_id = m.tool_call_id;
    if (m.name) copy.name = m.name;
    return copy;
  }).filter((_, i) => !repetidos.has(i));
}

// `comPixels` traz os anexos cujas imagens seguem na mesma mensagem: dizer "content not
// included" para uma imagem que está logo ali faria o modelo procurar outra forma de abrir
// o arquivo em vez de simplesmente olhar.
function buildAttachmentBlock(attachments, comPixels = new Set()) {
  return attachments.map(a => {
    if (a.imagemPath && comPixels.has(a.imagemPath)) return `[Attached image: ${a.name} — shown below${a.fundoTransparente ? `; transparent background: ${FUNDO_TRANSPARENTE}` : ''}]`;
    if (a.binary) {
      if (a.imagemIlegivel && !a.imagemPath) return `[Attached image: ${a.name} (${fmtSize(a.size)}) — the app could not read this image file, so its pixels were not sent. Ask the user to attach it again as PNG or JPEG]`;
      if (a.imagemPath && visionEnabled()) return `[Attached image: ${a.name} (${fmtSize(a.size)}) — not resent with this request to save context; call view_attachment with this name to look at it again]`;
      const imagem = a.thumb || a.imagemPath;
      return imagem
        ? `[Attached image: ${a.name} (${fmtSize(a.size)}) — this model does not receive images, so only the name is available]`
        : `[Attached file: ${a.name} — binary (${fmtSize(a.size)}), content not included]`;
    }
    const suffix = a.truncated ? ` (truncated at ${fmtSize(a.content.length)})` : '';
    return `[Attached file: ${a.name}${suffix}]\n\`\`\`\n${a.content}\n\`\`\``;
  }).join('\n\n') + '\n\n';
}

// ---- Importação de arquivos para o chat ----
let pendingAttachments = [];
const ATTACH_MAX = 120 * 1024; // ~120 KB de texto por arquivo

// --------------------------------------------------------------------------
//  Menção de arquivo (@arquivo): autocomplete no composer + anexo automático
// --------------------------------------------------------------------------
let mentionFiles = [];       // cache da árvore de arquivos do workspace atual
let mentionFilesFor = null;  // caminho do workspace a que o cache pertence
let mentionState = null;     // { start, end, items, index } enquanto o menu está aberto

// (Re)carrega a lista recursiva de arquivos do workspace, se ainda não estiver em cache.
async function ensureMentionFiles() {
  const chat = activeChat();
  if (!chat || !chat.path) { mentionFiles = []; mentionFilesFor = null; return; }
  if (mentionFilesFor === chat.path) return; // já em cache para este workspace
  try {
    const res = await window.electronAPI.listTree(chat.path);
    mentionFiles = (res && res.files) || [];
    mentionFilesFor = chat.path;
  } catch (e) {
    mentionFiles = []; mentionFilesFor = null;
  }
}

// Aspas permitem mencionar nomes com espaços sem capturar o restante da mensagem.
function mentionCtx() {
  const campo = el('user-input');
  if (!campo || campo.disabled) return null;
  const pos = campo.selectionStart;
  if (pos !== campo.selectionEnd) return null; // há seleção ativa: ignora
  const before = campo.value.slice(0, pos);
  const at = before.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null; // @ precisa iniciar palavra
  let query = before.slice(at + 1);
  if (query.startsWith('"')) {
    query = query.slice(1);
    if (query.includes('"') || /[\r\n]/.test(query)) return null;
  } else if (/\s/.test(query)) return null; // já digitou espaço depois do @ → não é mais menção
  return { start: at, end: pos, query };
}

// Ordena priorizando correspondência no nome do arquivo (não só no caminho).
function mentionScore(f, q) {
  const base = f.slice(f.lastIndexOf('/') + 1).toLowerCase();
  const inBase = base.indexOf(q);
  if (inBase === 0) return 0;
  if (inBase > 0) return 1;
  return 2 + f.toLowerCase().indexOf(q) / 100000;
}

async function updateMentionMenu() {
  if (!mentionCtx()) return closeMention();
  await ensureMentionFiles();
  const ctx = mentionCtx(); // recomputa: o usuário pode ter digitado durante o await
  if (!ctx) return closeMention();
  const q = ctx.query.toLowerCase();
  let items;
  if (!q) {
    items = mentionFiles.slice(0, 50);
  } else {
    items = mentionFiles
      .filter(f => f.toLowerCase().includes(q))
      .sort((a, b) => mentionScore(a, q) - mentionScore(b, q))
      .slice(0, 50);
  }
  mentionState = { start: ctx.start, end: ctx.end, items, index: 0 };
  renderMentionMenu();
}

function renderMentionMenu() {
  const menu = el('mention-menu');
  if (!menu || !mentionState) return;
  menu.innerHTML = '';
  if (!mentionState.items.length) {
    const empty = document.createElement('div');
    empty.className = 'mention-empty';
    empty.innerText = mentionFilesFor ? 'Nenhum arquivo corresponde' : 'Selecione uma pasta de trabalho';
    menu.appendChild(empty);
    menu.hidden = false;
    return;
  }
  mentionState.items.forEach((f, i) => {
    const slash = f.lastIndexOf('/');
    const row = document.createElement('div');
    row.className = 'mention-item' + (i === mentionState.index ? ' active' : '');
    const nameEl = document.createElement('span');
    nameEl.className = 'mention-name';
    nameEl.innerText = slash === -1 ? f : f.slice(slash + 1);
    const dirEl = document.createElement('span');
    dirEl.className = 'mention-dir';
    dirEl.innerText = slash === -1 ? '' : f.slice(0, slash);
    row.append(nameEl, dirEl);
    // mousedown (não click) + preventDefault mantém o foco no textarea
    row.addEventListener('mousedown', (e) => { e.preventDefault(); acceptMention(f); });
    menu.appendChild(row);
  });
  menu.hidden = false;
  const active = menu.querySelector('.mention-item.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function closeMention() {
  mentionState = null;
  const menu = el('mention-menu');
  if (menu) { menu.hidden = true; menu.innerHTML = ''; }
}

// Teclado do menu: retorna true quando "consome" a tecla (impede enviar/nova linha).
function handleMentionKeydown(e) {
  if (!mentionState) return false;
  const n = mentionState.items.length;
  if (e.key === 'ArrowDown') {
    if (n) { mentionState.index = (mentionState.index + 1) % n; renderMentionMenu(); }
    e.preventDefault(); return true;
  }
  if (e.key === 'ArrowUp') {
    if (n) { mentionState.index = (mentionState.index - 1 + n) % n; renderMentionMenu(); }
    e.preventDefault(); return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    if (n) acceptMention(mentionState.items[mentionState.index]);
    else closeMention();
    return true;
  }
  if (e.key === 'Escape') { closeMention(); e.preventDefault(); return true; }
  return false;
}

// Substitui o "@query" pelo caminho escolhido e anexa o conteúdo do arquivo.
async function acceptMention(relPath) {
  const campo = el('user-input');
  if (!campo || !mentionState) return closeMention();
  const insert = '@' + (/\s/.test(relPath) ? JSON.stringify(relPath) : relPath) + ' ';
  campo.value = campo.value.slice(0, mentionState.start) + insert + campo.value.slice(mentionState.end);
  const caret = mentionState.start + insert.length;
  campo.setSelectionRange(caret, caret);
  campo.focus();
  closeMention();
  campo.dispatchEvent(new Event('input')); // reajusta a altura e fecha o menu residual
  await addMentionAttachment(relPath);
}

// Lê o arquivo mencionado e o adiciona como anexo (dedupe por caminho).
async function addMentionAttachment(relPath) {
  const chat = activeChat();
  if (!chat || !chat.path) return;
  const path = chat.path;
  const attachments = pendingAttachments;
  if (attachments.some(a => a.mention && a.path === relPath)) return;
  // O anexo quer o arquivo inteiro (até ATTACH_MAX), não a janela de leitura do agente:
  // o teto de linhas é neutralizado e quem corta é o de caracteres.
  let res;
  try {
    res = await window.electronAPI.readFile(`${chat.path}/${relPath}`, {
      maxLines: Number.MAX_SAFE_INTEGER, maxChars: ATTACH_MAX
    });
  } catch (e) {
    res = null;
  }
  if (!res || !res.success) {
    if (activeChat() === chat) notifica(`Não consegui ler o arquivo mencionado: ${relPath}${res && res.error ? ` — ${res.error}` : ''}`);
    return;
  }
  const content = res.content || '';
  const truncated = !!res.hasMore;
  if (chat.path !== path) return;
  attachments.push({ name: relPath, path: relPath, mention: true, content, size: res.size || content.length, truncated });
  if (activeChat() === chat) renderAttachments();
}
const TEXT_EXT = /\.(txt|md|markdown|js|mjs|cjs|ts|jsx|tsx|json|jsonc|html?|css|scss|sass|less|py|rb|go|rs|java|kt|c|h|hpp|cpp|cc|cs|php|sh|bash|zsh|zig|yml|yaml|toml|ini|cfg|conf|env|xml|sql|csv|tsv|log|vue|svelte|swift|dart|lua|r|pl|pm|ex|exs|erl|hs|clj|gradle|properties)$/i;
const TEXT_NAME = /^(dockerfile|makefile|\.gitignore|\.env|readme|license|procfile)$/i;

function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function readFileAsText(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => resolve(null);
    reader.readAsText(file);
  });
}

// Miniatura de imagem para o chip de anexo e a bolha da mensagem: reduz o lado maior
// a 140px e devolve um data URL pequeno. PNG mantém o tipo (transparência); o resto
// vira JPEG. Se o browser não decodificar o formato, resolve com null e a UI cai no
// ícone/texto de antes.
function makeThumb(file: File): Promise<string | null> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const MAX = 140;
      const scale = Math.min(1, MAX / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      try { resolve(c.toDataURL(type, 0.75)); } catch { resolve(null); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

async function handleFiles(fileList: FileList | File[]) {
  const chatId = state.activeChatId;
  const attachments = pendingAttachments;
  const files = Array.from<File>(fileList || []);
  for (const file of files) {
    const looksText = TEXT_EXT.test(file.name) || TEXT_NAME.test(file.name) ||
      (file.type && (file.type.startsWith('text/') || file.type === 'application/json' || file.type.includes('xml')));
    if (!looksText) {
      const att: Attachment = { name: file.name, size: file.size, binary: true, content: '' };
      attachments.push(att);
      // Imagem: gera a miniatura (data URL) em background e re-renderiza o chip
      // quando ela chegar. Se o formato não decodificar, o chip fica com o ícone.
      if (file.type && file.type.startsWith('image/')) {
        makeThumb(file).then(t => { if (t) { att.thumb = t; renderAttachments(); } });
        // Os PIXELS, e não só a miniatura: é isso que faz o modelo multimodal enxergar a
        // imagem colada. Vão para o disco (userData) como o print do capture_page, porque
        // base64 dentro do app-store.json infla o arquivo a cada anexo — no histórico fica
        // o caminho, e o shotCache guarda a data URL desta sessão.
        guardaImagemDoAnexo(file, att);
      }
      continue;
    }
    let content = await readFileAsText(file) as string;
    if (content == null) {
      attachments.push({ name: file.name, size: file.size, binary: true, content: '' });
      continue;
    }
    let truncated = false;
    if (content.length > ATTACH_MAX) { content = content.slice(0, ATTACH_MAX); truncated = true; }
    attachments.push({ name: file.name, size: file.size, content, truncated });
  }
  if (state.activeChatId === chatId) renderAttachments();
}

// O nativeImage do main (save-attachment-image) só decodifica PNG e JPEG. Imagem arrastada do
// navegador costuma vir em WebP, e ela chegava vazia: a miniatura aparecia (o Chromium decodifica
// WebP), os pixels não iam, e o modelo era avisado de que "não recebe imagens" — ele respondia que
// WebP não era suportado. O Chromium do renderer lê WebP, AVIF, GIF e BMP; vira PNG aqui.
async function emPngOuJpeg(dataUrl: string): Promise<string> {
  if (/^data:image\/(png|jpeg);/i.test(dataUrl)) return dataUrl;
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
  c.getContext('2d').drawImage(bitmap, 0, 0); bitmap.close();
  return c.toDataURL('image/png');
}

// Salva a imagem anexada e deixa o caminho no anexo. A miniatura (140 px) serve para o
// chip e NÃO serve para o modelo: nela não dá para ler nada.
async function guardaImagemDoAnexo(file: File, att: Attachment) {
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('falha ao ler o arquivo'));
      fr.readAsDataURL(file);
    });
    const res = await window.electronAPI.saveAttachmentImage(await emPngOuJpeg(dataUrl), file.name);
    if (!res?.success) throw new Error(res?.error || 'imagem não salva');
    att.imagemPath = res.path;
    if (res.transparente) att.fundoTransparente = true;
    guardaNoCacheDeImagens(res.path, res.dataUrl);
    renderAttachments(); // o aviso de "este modelo não vê imagem" depende do anexo ter path
  } catch (e) { att.imagemIlegivel = true; renderAttachments(); }
}

function renderAttachments() {
  const caixa = el('attachments');
  if (!caixa) return;
  caixa.innerHTML = '';
  caixa.style.display = pendingAttachments.length ? 'flex' : 'none';
  pendingAttachments.forEach((a, i) => {
    const chip = document.createElement('div');
    chip.className = 'attach-chip' + (a.binary ? ' binary' : '') + (a.mention ? ' mention-chip' : '');
    const icon = document.createElement('span');
    icon.className = 'attach-icon';
    if (a.thumb) {
      // Miniatura da imagem (gerada no handleFiles): mostra o que foi anexado.
      const im = document.createElement('img');
      im.className = 'attach-thumb';
      im.src = a.thumb;
      im.alt = a.name;
      im.draggable = false;
      tornaImagemAbrivel(im, a);
      icon.appendChild(im);
    } else {
      poeIcone(icon, a.mention ? 'at-sign' : (a.binary ? 'file' : 'file-text'), 13);
    }
    const name = document.createElement('span');
    name.className = 'attach-name';
    name.innerText = a.name;
    name.title = a.name;
    const size = document.createElement('span');
    size.className = 'attach-size';
    size.innerText = fmtSize(a.size) + (a.truncated ? ' • truncado' : '') + (a.binary ? ' • binário' : '');
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'attach-remove';
    rm.innerHTML = iconeSvg('close', 13);
    rm.title = 'Remover';
    rm.setAttribute('aria-label', `Remover ${a.name}`);
    rm.addEventListener('click', () => { pendingAttachments.splice(i, 1); renderAttachments(); });
    chip.append(icon, name, size, rm);
    caixa.appendChild(chip);
  });

  // Sem este aviso o usuário cola a imagem, vê a miniatura e recebe uma resposta sobre um
  // arquivo que o modelo nunca recebeu — a única pista seria a resposta estar errada.
  const temImagem = pendingAttachments.some(a => a.thumb || a.imagemPath);
  if (temImagem && !visionEnabled()) {
    const aviso = document.createElement('span');
    aviso.className = 'attach-aviso';
    aviso.innerText = modelSupportsVision
      ? '⚠ "Enviar prints para o modelo" está desligado nos Ajustes — a imagem vai só como nome.'
      : '⚠ O modelo atual não recebe imagens — o anexo vai só como nome e tamanho.';
    caixa.appendChild(aviso);
  }

  updateInputState(); // anexo sem texto também conta como "há algo para enviar"
}

function maybeRenameChat(chat) {
  if (chat.name === 'Novo Chat' || chat.name === 'Chat Inicial') {
    const firstUser = chat.messages.find(m => m.role === 'user');
    if (firstUser) {
      let base = (firstUser.content || '').trim();
      if (!base && firstUser.attachments && firstUser.attachments.length) {
        base = firstUser.attachments[0].name;
      }
      if (!base) return;
      chat.name = base.slice(0, 30) + (base.length > 30 ? '…' : '');
      renderChatList();
    }
  }
}

// --------------------------------------------------------------------------
//  Rastreamento real de uso de tokens
// --------------------------------------------------------------------------
function trackUsage(usage, preserveContext = false, providerOverride = null) {
  if (!usage) return;
  state.usage.prompt += usage.prompt_tokens || 0;
  state.usage.completion += usage.completion_tokens || 0;
  state.usage.requests += 1;
  if (!preserveContext) state.usage.lastTotal = usage.total_tokens || ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0));
  state.usage.history.push(usage.completion_tokens || 0);
  if (state.usage.history.length > 12) state.usage.history.shift();
  renderUsage();
  const provider = providerOverride || state.settings.providers?.find(p => p.id === state.settings.activeProviderId);
  if (provider) void window.electronAPI.recordUsage(providerOverride || { ...provider, apiUrl: state.settings.apiUrl, apiKey: state.settings.apiKey, model: state.settings.model }, usage)
    .then(result => { if (!result.success) notifica(result.error, 'erro'); else { refreshActiveConsumption(); } }).catch(() => notifica('Não foi possível salvar o consumo local.'));
}

let consumptionRequest = 0;
let consumptionRefreshing = false;
let remoteConsumption: { providerId: string; period: string; updatedAt: string; summary: string } | null = null;
const consumptionNumber = (n: number | null | undefined) => n === null || n === undefined ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 6 });
function consumptionCard(container: HTMLElement, label: string, value: string) {
  const card = document.createElement('div'); card.className = 'info-card';
  const caption = document.createElement('div'); caption.className = 'info-label'; caption.textContent = label;
  const detail = document.createElement('div'); detail.className = 'info-value'; detail.textContent = value;
  card.append(caption, detail); container.appendChild(card);
}
function consumptionProfiles() {
  const select = el<HTMLSelectElement>('consumption-provider');
  const selected = (state.settings.providers || []).some(p => p.id === select.value) ? select.value : state.settings.activeProviderId;
  renderProviderOptions(select, state.settings.providers || [], selected);
}
function refreshActiveConsumption() {
  consumptionProfiles();
  if (!el('consumption-modal').classList.contains('active')) {
    el('consumption-provider').value = state.settings.activeProviderId;
    el('consumption-period').value = 'month';
  }
  void refreshConsumption();
}
function openConsumption() {
  consumptionProfiles();
  el('consumption-provider').value = state.settings.activeProviderId;
  el<HTMLDetailsElement>('consumption-details').open = false;
  el('consumption-modal').classList.add('active');
  el('btn-close-consumption').focus();
  void refreshConsumption();
}
async function refreshConsumption() {
  const request = ++consumptionRequest;
  const provider = state.settings.providers?.find(p => p.id === el('consumption-provider').value);
  if (!provider) return;
  consumptionRefreshing = true;
  el('consumption-name').textContent = provider.name;
  el('consumption-provider-report').hidden = true;
  const connection = { ...provider }, snapshot = JSON.stringify(connection);
  const period = el('consumption-period').value as ConsumptionPeriod;
  const kind = consumptionKind(connection.apiUrl);
  el('consumption-status').textContent = `${consumptionNames[kind]} · consultando consumo…`;
  el('consumption-remote').replaceChildren(); el('consumption-models').replaceChildren();
  el('consumption-remote-note').textContent = ''; el('consumption-local-note').textContent = '';
  el('consumption-cycle').hidden = true;
  for (const name of ['input', 'output', 'requests']) el('consumption-local-' + name).textContent = '—';
  try {
    const result = await window.electronAPI.providerConsumption(connection, period);
    if (request !== consumptionRequest || snapshot !== JSON.stringify(state.settings.providers?.find(p => p.id === connection.id))) return;
    if (!result.success) throw new Error(result.error);
    const remote: ConsumptionReport = result.remote, local = result.local;
    el('consumption-status').textContent = `${remote.label} · ${remote.status === 'ok' ? 'consulta concluída' : remote.status === 'partial' ? 'relatório parcial' : remote.status === 'needs-key' ? 'chave administrativa necessária' : remote.status === 'unsupported' ? 'registro local disponível' : 'consulta indisponível'} · ${new Date(remote.updatedAt).toLocaleString('pt-BR')}`;
    el('consumption-remote-note').textContent = remote.message;
    const cards = el('consumption-remote');
    const scopes = { account: 'Conta inteira', organization: 'Organização inteira', key: 'Chave configurada', unknown: 'Não identificado' };
    if (remote.scope !== 'unknown') consumptionCard(cards, 'Abrangência', scopes[remote.scope]);
    el('consumption-provider-report').hidden = remote.status !== 'ok' && remote.status !== 'partial';
    if (remote.plan) consumptionCard(cards, 'Plano', remote.plan);
    for (const balance of remote.balances || []) {
      const unit = balance.unit === 'credits' ? 'créditos' : balance.unit;
      if (balance.remaining !== null) consumptionCard(cards, remote.scope === 'key' ? `Limite restante (${unit})` : `Saldo disponível (${unit})`, consumptionNumber(balance.remaining));
      if (balance.used !== null) consumptionCard(cards, `Consumo acumulado (${unit})`, consumptionNumber(balance.used));
    }
    if (remote.costs) consumptionCard(cards, `Custo (${remote.costs.currency}) · ${remote.costPeriod || 'período selecionado'}`, consumptionNumber(remote.costs.amount));
    if (remote.tokens) {
      consumptionCard(cards, 'Tokens de entrada', consumptionNumber(remote.tokens.input));
      consumptionCard(cards, 'Tokens de saída', consumptionNumber(remote.tokens.output));
      consumptionCard(cards, 'Tokens lidos do cache', consumptionNumber(remote.tokens.cached));
      consumptionCard(cards, 'Tokens escritos no cache', consumptionNumber(remote.tokens.cacheWrite));
      if (remote.tokens.requests !== null) consumptionCard(cards, 'Requisições no provedor', consumptionNumber(remote.tokens.requests));
    }
    if (remote.cycle) {
      const pct = remote.cycle.limit > 0 ? Math.min(100, Math.round(remote.cycle.used / remote.cycle.limit * 100)) : 0;
      el('consumption-cycle').hidden = false;
      el('consumption-cycle-label').textContent = `${consumptionNumber(remote.cycle.used)} / ${consumptionNumber(remote.cycle.limit)} créditos usados no ciclo`;
      el('consumption-cycle-percent').textContent = `${pct}%`; el('consumption-cycle-fill').style.width = pct + '%';
      if (remote.cycle.renewsAt !== null) consumptionCard(cards, 'Próxima renovação', new Date(remote.cycle.renewsAt).toLocaleString('pt-BR'));
    }
    el('consumption-local-input').textContent = consumptionNumber(local.tokens.input);
    el('consumption-local-output').textContent = consumptionNumber(local.tokens.output);
    el('consumption-local-requests').textContent = consumptionNumber(local.tokens.requests);
    if (connection.id === state.settings.activeProviderId) {
      const badge = el('btn-consumption'), cycle = remote.cycle;
      const balance = remote.balances?.find(b => b.remaining !== null);
      const limit = cycle?.limit ?? balance?.limit;
      const used = cycle?.used ?? (balance?.limit != null && balance.remaining != null ? Math.max(0, balance.limit - balance.remaining) : null);
      const pct = limit > 0 && used !== null ? Math.round(used / limit * 100) : null;
      badge.classList.toggle('warn', pct !== null && pct >= 70 && pct < 90);
      badge.classList.toggle('danger', pct !== null && pct >= 90);
      if (pct !== null) {
        updateQuotaMeter(`${consumptionNumber(used)} / ${consumptionNumber(limit)} ${cycle || balance.unit === 'credits' ? 'créditos' : balance.unit}`, pct);
        badge.title = `${consumptionNumber(used)} / ${consumptionNumber(limit)} ${cycle || balance.unit === 'credits' ? 'créditos' : balance.unit} usados · atualizado ${new Date(remote.updatedAt).toLocaleTimeString('pt-BR')} · clique para detalhes`;
      } else if (balance) {
        updateQuotaMeter(`Saldo: ${consumptionNumber(balance.remaining)} ${balance.unit === 'credits' ? 'créditos' : balance.unit}`);
        badge.title = 'Disponível na API ativa · clique para detalhes';
      } else {
        updateQuotaMeter();
        badge.title = 'A API não informa cota. Clique para ver os tokens registrados no Studio.';
      }
    }
    el('consumption-local-note').textContent = local.message;
    for (const row of local.models) consumptionCard(el('consumption-models'), row.model || 'Modelo não informado', `${consumptionNumber(row.input + row.output)} tokens · ${consumptionNumber(row.requests)} requisições`);
    remoteConsumption = { providerId: connection.id, period, updatedAt: new Date().toISOString(), summary: [
      provider.name, el('consumption-status').textContent, `Registro local: ${{ month: 'mês atual (UTC)', '7d': 'últimos 7 dias (UTC)', '30d': 'últimos 30 dias (UTC)' }[period]}`, 'Informado pelo provedor', [...el('consumption-remote').children].map(card => `${q('.info-label', card).textContent}: ${q('.info-value', card).textContent}`).join('\n'),
      ...(remote.cycle ? [el('consumption-cycle-label').textContent] : []), el('consumption-remote-note').textContent,
      'Registrado neste Studio', `Entrada: ${consumptionNumber(local.tokens.input)} · Saída: ${consumptionNumber(local.tokens.output)} · Requisições: ${consumptionNumber(local.tokens.requests)}`,
      local.message, [...el('consumption-models').children].map(card => `${q('.info-label', card).textContent}: ${q('.info-value', card).textContent}`).join('\n'),
    ].filter(Boolean).join('\n\n').slice(0, 20000) };
  } catch (err) { if (request === consumptionRequest) { el('consumption-status').textContent = err.message || 'Não foi possível consultar o consumo.'; remoteConsumption = { providerId: connection.id, period, updatedAt: new Date().toISOString(), summary: `${provider.name}\n${el('consumption-status').textContent}` }; } }
  finally { if (request === consumptionRequest) consumptionRefreshing = false; }
}

function updateQuotaMeter(text = 'Não informada', pct: number | null = null) {
  el('hdr-quota-text').textContent = text;
  el('hdr-quota-percent').textContent = pct === null ? '—' : `${pct}%`;
  const meter = el('hdr-quota-meter');
  if (pct === null) meter.removeAttribute('aria-valuenow'); else meter.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, pct))));
  meter.setAttribute('aria-valuetext', pct === null ? text : `${pct}% usados. ${text}`);
  meter.style.setProperty('--pct', String(pct === null ? 0 : Math.max(0, Math.min(100, pct))));
  el('hdr-quota-percent').title = text;
  const badge = el('btn-consumption');
  badge.classList.toggle('warn', pct !== null && pct >= 70 && pct < 90);
  badge.classList.toggle('danger', pct !== null && pct >= 90);
}

function renderUsage() {
  const u = state.usage;
  el('usage-prompt').innerText = u.prompt.toLocaleString('pt-BR');
  el('usage-completion').innerText = u.completion.toLocaleString('pt-BR');
  el('usage-total').innerText = (u.prompt + u.completion).toLocaleString('pt-BR');
  el('usage-requests').innerText = String(u.requests);

  // Barra de contexto usado na última requisição
  const ctx = state.modelCtx || 0;
  const pct = ctx > 0 ? Math.min(100, Math.round((u.lastTotal / ctx) * 100)) : 0;
  el('ctx-label').innerText = `${u.lastTotal} / ${ctx || '?'} tkn`;
  el('ctx-percent').innerText = `${pct}%`;
  el('ctx-fill').style.width = `${pct}%`;

  // Medidor de contexto sempre visível no cabeçalho
  const ctxText = ctx ? `${u.lastTotal.toLocaleString('pt-BR')} / ${ctx.toLocaleString('pt-BR')} tkn` : 'Não informado';
  const curto = (n: number) => n >= 1e6 ? `${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
  el('hdr-ctx-text').innerText = ctx ? `${curto(u.lastTotal)} / ${curto(ctx)}` : 'n/d';
  el('hdr-ctx-percent').textContent = ctx > 0 ? `${pct}%` : '—';
  const meter = el('hdr-ctx-meter');
  meter.style.setProperty('--pct', String(pct));
  if (ctx > 0) meter.setAttribute('aria-valuenow', String(pct)); else meter.removeAttribute('aria-valuenow');
  meter.setAttribute('aria-valuetext', ctx > 0 ? `${pct}% usados. ${ctxText}` : 'Contexto do modelo não informado');
  el('ctx-pill').title = `Contexto da última requisição: ${ctxText}`;
  const pill = el('ctx-pill');
  pill.classList.toggle('warn', pct >= 70 && pct < 90);
  pill.classList.toggle('danger', pct >= 90);
}

// --------------------------------------------------------------------------
//  Busca de modelos e informações reais do endpoint
// --------------------------------------------------------------------------
let providerDrafts: ProviderConfig[] = [];
let draftProviderId = '';
let modelRequest = 0;
let contextoEstimadoAvisado = '';

function renderProviderOptions(select: HTMLSelectElement, providers: ProviderConfig[], selected: string) {
  select.replaceChildren();
  for (const p of providers) { const option = document.createElement('option'); option.value = p.id; option.textContent = p.name; select.appendChild(option); }
  select.value = selected;
}

function renderActiveProvider() {
  renderProviderOptions(el<HTMLSelectElement>('active-provider'), state.settings.providers || [], state.settings.activeProviderId);
}

function captureProviderDraft() {
  const p = providerDrafts.find(p => p.id === draftProviderId);
  if (p) Object.assign(p, { name: el('provider-name').value.trim(), apiUrl: el('api-url').value.trim().replace(/\/+$/, ''),
    apiKey: el('api-key').value.trim(), model: el('model-name').value });
}

function showProviderDraft() {
  modelRequest++;
  const p = providerDrafts.find(p => p.id === draftProviderId);
  renderProviderOptions(el<HTMLSelectElement>('provider-select'), providerDrafts, draftProviderId);
  el('manual-model').hidden = true;
  el('provider-name').value = p.name; el('api-url').value = p.apiUrl; el('api-key').value = p.apiKey;
  const option = document.createElement('option'); option.value = p.model; option.textContent = p.model || 'Escolha ou informe um modelo';
  el('model-name').replaceChildren(option);
  el('btn-remove-provider').disabled = providerDrafts.length < 2;
  el('info-model-status').innerText = 'Recarregue os modelos para testar este provedor.';
}

function resetProviderCapabilities() {
  servidorLlamaCpp = '';
  progressRecusado = '';
  contextoEstimadoAvisado = '';
  sondaThinkRevision++;
  modelRequest++; sondaThinkFeita = ''; thinkRecusado = ''; state.modelCtx = 0; modelSupportsVision = false;
  Object.assign(suporteThink, { detectado: false, templateLido: false, enableThinking: false, reasoningEffort: false, valores: null, origem: '' });
  buildThinkMenu(); updateVisionStatus();
  el('studio-model').innerText = shortModelName(state.settings.model) || 'Escolha um modelo';
}

async function switchProvider(id: string) {
  if (isRunning) { renderActiveProvider(); notifica('Pare a geração antes de trocar de provedor.'); return; }
  rememberProvider(state.settings); activateProvider(state.settings, id);
  resetProviderCapabilities(); renderActiveProvider(); applySettingsToForm();
  updateInputState();
  el('consumption-provider').value = id; updateQuotaMeter();
  refreshActiveConsumption();
  consumptionProfiles();
  await persist(); await refreshModelContext();
}

async function fetchModels() {
  const request = ++modelRequest;
  const providerId = draftProviderId;
  const status = el('info-model-status');
  const select = el('model-name');
  // Endpoint e chave saem do FORMULÁRIO, não do que está salvo: quem acabou de digitar a
  // chave e clicou em "Recarregar" espera o teste com o que está na tela — usar a chave
  // salva devolvia 401 justamente no servidor que a chave nova abre. Quem lembra de gravar
  // depois é o selo de alteração pendente (atualizaEstadoSalvamento).
  const apiUrl = el('api-url').value.trim() || state.settings.apiUrl;
  const apiKey = String(el('api-key').value || '').trim();

  status.innerText = 'Consultando endpoint...';
  try {
    const headers = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    const res = await fetch(`${apiUrl}/models`, { headers, signal: AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (request !== modelRequest || providerId !== draftProviderId || apiUrl !== el('api-url').value.trim() || apiKey !== el('api-key').value.trim()) return;
    const models = json.data || [];

    if (models.length === 0) throw new Error('Nenhum modelo retornado.');

    select.innerHTML = '';
    models.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.innerText = shortModelName(m.id);
      select.appendChild(opt);
    });

    // Mantém a seleção salva se ainda existir; senão pega o primeiro
    const selectedModel = providerDrafts.find(p => p.id === providerId)?.model || state.settings.model;
    if (selectedModel && models.some(m => m.id === selectedModel)) {
      select.value = selectedModel;
    } else {
      select.value = models[0].id;
    }
    if (providerId === state.settings.activeProviderId && apiUrl === state.settings.apiUrl && apiKey === state.settings.apiKey && !el('settings-modal').classList.contains('active')) {
      state.settings.model = select.value;
      updateModelInfo(models.find(m => m.id === select.value) || models[0]);
      detectVision(json, select.value); detectThink(json, apiUrl, select.value); updateVisionStatus();
    }
    status.innerText = `${models.length} modelo(s) disponível(is)` +
      (modelSupportsVision ? ' — multimodal: o agente vê os prints do capture_page.' : '.') +
      pendenciaDaConexao();
  } catch (err) {
    if (request !== modelRequest || providerId !== draftProviderId) return;
    // 401/403 é quase sempre a chave: dizer só "HTTP 401" deixa o usuário procurando no
    // lugar errado (endpoint, modelo) enquanto o campo que falta está logo abaixo.
    status.innerText = err.name === 'TimeoutError'
      ? 'A consulta dos modelos passou de 5s. Tente novamente ou informe o ID manual.'
      : /HTTP 40[13]/.test(err.message)
      ? `O servidor em ${apiUrl} recusou a autenticação (${err.message}) — confira a API Key.` + pendenciaDaConexao()
      : `Não foi possível carregar modelos de ${apiUrl}/models — ${err.message}`;
    // Preserve o ID salvo quando a descoberta estiver indisponível.
  }
  atualizaEstadoSalvamento(); // recarregar a lista pode ter trocado o modelo selecionado
}

function pendenciaDaConexao(): string {
  const form = leSettingsDoFormulario();
  const mudou = form.apiUrl !== settingsSalvas.apiUrl || form.apiKey !== settingsSalvas.apiKey;
  return mudou ? ' Endpoint/API Key da tela ainda NÃO foram salvos — clique em "Salvar e Fechar".' : '';
}

function shortModelName(id) {
  // Caminhos completos de gguf ficam enormes; mostra só o nome do arquivo
  const parts = id.split(/[\\/]/);
  return parts[parts.length - 1] || id;
}

function updateModelInfo(model) {
  const meta = { ...((model && model.meta) || {}) };
  const ctx = Number(meta.n_ctx || model.context_length || model.max_model_len || model.top_provider?.context_length);
  meta.n_ctx = Number.isFinite(ctx) && ctx > 0 ? ctx : 0;
  el('info-model-name').innerText = shortModelName(model.id);
  el('info-model-quant').innerText = meta.ftype || '—';
  el('info-model-ctx').innerText = meta.n_ctx
    ? `${meta.n_ctx.toLocaleString('pt-BR')} tkn` : '—';
  el('info-model-size').innerText = meta.size
    ? `${(meta.size / 1e9).toFixed(2)} GB` : '—';
  el('info-model-params').innerText = meta.n_params
    ? `${(meta.n_params / 1e9).toFixed(2)} B` : '—';
  el('info-model-owner').innerText = model.owned_by || '—';
  state.modelCtx = meta.n_ctx || 0;
  el('studio-model').innerText = shortModelName(model.id);
  renderUsage();
}

// Atualiza silenciosamente os dados do modelo (n_ctx etc.) direto do endpoint,
// sem mexer no dropdown — chamado a cada nova requisição para manter o contexto fresco.
async function refreshModelContext(signal?: AbortSignal) {
  const { apiUrl, apiKey, model } = state.settings;
  if (!model) return false;
  try {
    const headers = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    const timeout = AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS);
    const res = await fetch(`${apiUrl}/models`, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) return false;
    const json = await res.json();
    if (signal?.aborted || apiUrl !== state.settings.apiUrl || apiKey !== state.settings.apiKey || model !== state.settings.model) return false;
    const models = json.data || [];
    const m = models.find(x => x.id === model) || models[0];
    if (m) updateModelInfo(m);
    detectVision(json, model);
    detectThink(json, apiUrl, model);
    if (state.modelCtx) contextoEstimadoAvisado = '';
    return state.modelCtx > 0;
  } catch (e) { return false; }
}

// --------------------------------------------------------------------------
//  Configurações (formulário do modal)
// --------------------------------------------------------------------------
function applySettingsToForm() {
  const s = state.settings;
  providerDrafts = (s.providers || []).map(p => ({ ...p })); draftProviderId = s.activeProviderId;
  showProviderDraft(); renderActiveProvider();
  el('api-url').value = s.apiUrl;
  el('api-key').value = s.apiKey;
  el('range-temp').value = String(s.temperature);
  q<HTMLElement>('.range-value', el('range-temp').parentElement).innerText = String(s.temperature);
  el('range-topp').value = String(s.topP);
  q<HTMLElement>('.range-value', el('range-topp').parentElement).innerText = String(s.topP);
  el('input-maxtokens').value = String(s.maxTokens);
  // 0 é "sem teto": mostrar "0" faria pensar que o histórico foi zerado.
  el('input-historycap').value = s.historyCap > 0 ? String(s.historyCap) : '';
  el('input-cmdtimeout').value = String(s.cmdTimeout);
  el('check-safety-interactions').checked = s.safetyInteractions;
  el('check-websearch').checked = s.webSearch;
  el('check-vision').checked = s.visionFeedback;
  el('check-computer').checked = s.computerUse === true;
  el('check-hide-console').checked = s.hideCommandConsole !== false;
  el('check-free-dir').checked = s.freeDirEnabled !== false;
  el('input-free-dir').value = s.freeDir || '';
  el('input-custom-prompt').value = s.customPrompt || '';
  el('input-mcp').value = s.mcpConfig || '';
  fechaFormMcp();
  renderMcpStatus();
  el('check-prompt-replace').checked = s.promptMode === 'replace';
  renderSkillList();
  updateVisionStatus();
  atualizaEstadoSalvamento(); // o formulário acabou de refletir o disco: nada pendente
}

// Diz se o modelo escolhido aceita imagem — sem isso o usuário liga a opção e não
// entende por que os prints continuam voltando só como texto.
function updateVisionStatus() {
  const aviso = el('vision-status');
  if (!aviso) return;
  aviso.innerText = modelSupportsVision
    ? 'o modelo atual é multimodal.'
    : 'o modelo atual não anuncia suporte a imagem.';
}

const CAMPO_DA_SETTING = {
  apiUrl: 'api-url', apiKey: 'api-key', model: 'model-name',
  temperature: 'range-temp', topP: 'range-topp', maxTokens: 'input-maxtokens',
  cmdTimeout: 'input-cmdtimeout', historyCap: 'input-historycap',
  safetyInteractions: 'check-safety-interactions',
  webSearch: 'check-websearch', visionFeedback: 'check-vision', computerUse: 'check-computer',
  hideCommandConsole: 'check-hide-console', freeDirEnabled: 'check-free-dir', freeDir: 'input-free-dir', customPrompt: 'input-custom-prompt', mcpConfig: 'input-mcp',
  promptMode: 'check-prompt-replace'
};

// thinkLevel NÃO entra no formulário: ele mora no rodapé do compositor e já se grava ao ser
// escolhido; reler um campo que não existe mais no modal zeraria a escolha ao salvar.
// As skills também não: o interruptor e o ✕ gravam sozinhos, e reler uma lista que o
// formulário não guarda apagaria o que foi importado nesta sessão.
function leSettingsDoFormulario(): Partial<Settings> {
  return {
    apiUrl: el('api-url').value.trim() || DEFAULT_SETTINGS.apiUrl,
    apiKey: el('api-key').value.trim(),
    model: el('model-name').value,
    temperature: parseFloat(el('range-temp').value),
    topP: parseFloat(el('range-topp').value),
    maxTokens: parseInt(el('input-maxtokens').value, 10) || DEFAULT_SETTINGS.maxTokens,
    // Campo vazio (ou lixo) = sem teto, e não o valor de fábrica: apagar o número é como
    // o usuário desliga a opção.
    historyCap: Math.max(parseInt(el('input-historycap').value, 10) || 0, 0),
    cmdTimeout: parseInt(el('input-cmdtimeout').value, 10) || DEFAULT_SETTINGS.cmdTimeout,
    safetyInteractions: el('check-safety-interactions').checked,
    webSearch: el('check-websearch').checked,
    visionFeedback: el('check-vision').checked,
    computerUse: el('check-computer').checked,
    hideCommandConsole: el('check-hide-console').checked,
    freeDirEnabled: el('check-free-dir').checked,
    freeDir: el('input-free-dir').value.trim(),
    customPrompt: el('input-custom-prompt').value,
    mcpConfig: el('input-mcp').value,
    promptMode: el('check-prompt-replace').checked ? 'replace' : 'append'
  };
}

function readSettingsFromForm() {
  if (isRunning) throw new Error('Pare a geração antes de alterar a conexão.');
  captureProviderDraft();
  providerDrafts.forEach(validateProvider);
  parseMcpConfig(el('input-mcp').value); // JSON inválido não chega ao disco
  Object.assign(state.settings, leSettingsDoFormulario());
  state.settings.providers = providerDrafts.map(p => ({ ...p }));
  activateProvider(state.settings, draftProviderId);
  resetProviderCapabilities(); renderActiveProvider();
  updateQuotaMeter();
  refreshActiveConsumption();
}

// O formulário só vai para o disco no "Salvar e Fechar", enquanto o "Recarregar" da
// lista de modelos já usa o que está DIGITADO: digitar a API Key, recarregar com sucesso e
// fechar no X parecia ter salvo a chave, e a mensagem seguinte voltava 401 sem explicação.
function atualizaEstadoSalvamento() {
  const selo = el('settings-dirty');
  if (!selo) return; // o persist() roda muito antes de qualquer modal existir
  // Com o modal fechado não há o que realçar, e quem chama é o persist() — que roda a cada
  // turno do agente. Ler treze campos do formulário ali é trabalho jogado fora.
  const modal = el('settings-modal');
  if (modal && !modal.classList.contains('active')) return;
  const form = leSettingsDoFormulario();
  let pendentes = 0;
  captureProviderDraft();
  if (JSON.stringify(providerDrafts) !== JSON.stringify(state.settings.providers) || draftProviderId !== state.settings.activeProviderId) pendentes++;
  for (const chave of Object.keys(CAMPO_DA_SETTING)) {
    // Endpoint fora do ar: o <select> de modelos fica vazio, e compará-lo marcaria uma
    // alteração que o usuário não fez.
    if (chave === 'model' && !form.model) continue;
    const campo = el(CAMPO_DA_SETTING[chave]);
    if (!campo) continue;
    const mudou = String(form[chave]) !== String(settingsSalvas[chave]);
    if (mudou) pendentes++;
    campo.classList.toggle('campo-alterado', mudou);
  }
  selo.hidden = !pendentes;
  selo.innerText = pendentes === 1 ? '1 alteração não salva' : `${pendentes} alterações não salvas`;
  el('btn-save-settings').classList.toggle('pendente', !!pendentes);
}

// --------------------------------------------------------------------------
//  Pasta segura (workspace) — o agente só enxerga daqui para dentro
// --------------------------------------------------------------------------

// O caminho inteiro não cabe no cabeçalho e o começo (/home/fulano/...) é a parte que
// menos identifica a pasta — então o corte tira do começo, não do fim.
function encurtaCaminho(caminho, max = 44) {
  if (!caminho || caminho.length <= max) return caminho || 'Selecionar ambiente';
  return '…' + caminho.slice(-(max - 1));
}

function mostraCaminhoAtivo(caminho) {
  const alvo = el('selected-path');
  alvo.innerText = caminho ? caminho.split(/[\\/]/).filter(Boolean).pop() || caminho : 'Abrir projeto';
  alvo.title = caminho
    ? `Pasta segura deste chat: ${caminho}`
    : 'Nenhuma pasta segura definida — escolha uma para liberar o agente';
}

function registraPastaRecente(caminho) {
  state.recentPaths = [caminho, ...state.recentPaths.filter(p => p !== caminho)].slice(0, MAX_RECENT_PATHS);
}

// Ponto único de troca de workspace: o cache do autocomplete de @ é por pasta e ficaria
// apontando para a árvore antiga se a troca acontecesse em outro lugar.
function defineWorkspace(caminho) {
  if (isRunning || !caminho) return;
  const chat = activeChat();
  if (chat.path === caminho) return;
  chat.path = caminho;
  mentionFiles = []; mentionFilesFor = null;
  registraPastaRecente(caminho);
  mostraCaminhoAtivo(caminho);
  notifica(`Pasta segura definida para: ${caminho}`);
  updateInputState();
  persist();
}

function abreMenuPastas() {
  const menu = el('folder-menu');
  const atual = activeChat().path;
  menu.innerHTML = '';

  const recentes = state.recentPaths.filter(p => p !== atual);
  if (atual) {
    const titulo = document.createElement('div');
    titulo.className = 'folder-menu-title';
    titulo.innerText = 'Pasta atual';
    menu.appendChild(titulo);
    const item = document.createElement('div');
    item.className = 'folder-item atual';
    item.innerText = atual;
    item.title = atual;
    menu.appendChild(item);
  }

  if (recentes.length) {
    const titulo = document.createElement('div');
    titulo.className = 'folder-menu-title';
    titulo.innerText = 'Recentes';
    menu.appendChild(titulo);
    for (const caminho of recentes) {
      const item = document.createElement('div');
      item.className = 'folder-item';
      item.title = caminho;

      const label = document.createElement("span");
      label.classList = "label-folder";
      label.innerText = caminho;
      item.appendChild(label);

      const trash = document.createElement("button");
      trash.className = "trash-folder";
      trash.title = "Remover dos recentes";
      trash.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="feather feather-trash-2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>`;
      // Lixeira: remove a pasta dos recentes. stopPropagation impede que o clique
      // também dispare a troca de workspace do item (que fecharia o menu).
      trash.addEventListener('click', (e) => {
        e.stopPropagation();
        state.recentPaths = state.recentPaths.filter(p => p !== caminho);
        persist();
        abreMenuPastas(); // reabre o menu já sem o item removido
      });
      item.appendChild(trash);
      item.addEventListener('click', () => {
        menu.hidden = true;
        defineWorkspace(caminho);
      });
      menu.appendChild(item);
    }
  }

  const escolher = document.createElement('div');
  escolher.className = 'folder-item acao';
  escolher.innerHTML = iconeSvg('folder', 13);
  escolher.append('Escolher outra pasta…');
  escolher.addEventListener('click', async () => {
    menu.hidden = true;
    defineWorkspace(await window.electronAPI.selectFolder());
  });
  menu.appendChild(escolher);

  menu.hidden = false;
}

// --------------------------------------------------------------------------
//  Ligação de eventos da interface
// --------------------------------------------------------------------------
async function executeSlashCommand(command, args) {
  if (command.action === 'prompt') return command.prompt + args;
  if (isRunning && ['novo', 'projeto', 'compactar'].includes(command.name)) {
    notifica('Aguarde o fim da geração ou use /parar antes desse comando.');
    return false;
  }
  switch (command.name) {
    case 'novo': {
      el('user-input').value = '';
      abreNovoChat();
      break;
    }
    case 'projeto': el('btn-select-folder').click(); break;
    case 'config': el('btn-open-settings').click(); break;
    case 'consumo': openConsumption(); break;
    case 'modelo':
      el('btn-open-settings').click();
      q<HTMLButtonElement>('.nav-tab-btn[data-tab="tab-personalizacao"]').click();
      el('model-name').focus();
      break;
    case 'compactar': compactarAgora(); break;
    case 'processos': openProcessesModal(); break;
    case 'parar':
      if (isRunning) stopAgent();
      else notifica('Nenhuma geração em andamento.');
      break;
  }
  return true;
}

function wireEvents() {
  // Quem desliga o acompanhamento é a INTENÇÃO de subir, não a distância até o fim. A roda do
  // mouse rola animada: o primeiro passo sobe ~20 px, ainda "perto do fim", e o próximo pedaço
  // do stream chamava scrollChat(), cancelava a animação e puxava de volta — a tela piscava
  // e não deixava subir. Religar só quando o usuário DESCE até o fim; subida com o conteúdo
  // encolhendo (scrollTop preso no máximo) não conta como intenção.
  const chatBox = el('chat-box');
  const soltaDoFim = () => { stickToBottom = false; el('btn-chat-bottom').hidden = false; };
  let topoAnterior = chatBox.scrollTop, toqueY = 0;
  chatBox.addEventListener('wheel', e => { if (e.deltaY < 0) soltaDoFim(); }, { passive: true });
  chatBox.addEventListener('touchstart', e => { toqueY = e.touches[0]?.clientY ?? 0; }, { passive: true });
  chatBox.addEventListener('touchmove', e => { if ((e.touches[0]?.clientY ?? 0) > toqueY + 2) soltaDoFim(); }, { passive: true });
  chatBox.addEventListener('keydown', e => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) soltaDoFim(); });
  chatBox.addEventListener('scroll', () => {
    const topo = chatBox.scrollTop, falta = chatBox.scrollHeight - topo - chatBox.clientHeight;
    if (topo < topoAnterior && falta > 2) soltaDoFim();
    else if (topo > topoAnterior && falta < 80) { stickToBottom = true; el('btn-chat-bottom').hidden = true; }
    topoAnterior = topo;
    agendaPedidoTopo();
  });
  el('pedido-topo-btn').addEventListener('click', () => {
    if (!pedidoNoTopo) return;
    soltaDoFim(); // senão o próximo pedaço do stream puxaria de volta para o fim
    pedidoNoTopo.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  el('btn-chat-bottom').addEventListener('click', () => { forceScrollBottom(); el('user-input').focus(); });

  el('btn-compactar').addEventListener('click', compactarAgora);

  // Trocar a pasta segura: o botão abre o menu de recentes; o diálogo nativo fica a um
  // clique dentro dele. Sem os recentes, alternar entre dois projetos exigia navegar a
  // árvore inteira no diálogo do sistema toda vez.
  const btnPasta = el('btn-select-folder');
  const menuPasta = el('folder-menu');

  btnPasta.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menuPasta.hidden) abreMenuPastas(); else menuPasta.hidden = true;
  });

  document.addEventListener('click', (e) => {
    if (!menuPasta.hidden && !menuPasta.contains(e.target as Node)) menuPasta.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menuPasta.hidden) menuPasta.hidden = true;
  });

  // Enviar mensagem (com anexos, se houver)
  const inputEl = el<HTMLTextAreaElement>('user-input');
  syncMentionHighlight = mountMentionHighlight(inputEl, el('mention-highlight'));
  const slash = mountSlashCommands(inputEl, el('slash-menu'), {
    execute: executeSlashCommand, notify: logSystem, opened: closeMention
  });
  const autoGrow = () => {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 180) + 'px';
    syncMentionHighlight();
  };
  const sendMessage = () => {
    if (slash.submit()) return;
    const prompt = inputEl.value.trim();
    if ((prompt || pendingAttachments.length) && !activeChat()?.path) {
      notifica('Selecione um projeto com /projeto antes de enviar uma mensagem.');
      return;
    }
    if ((prompt || pendingAttachments.length) && !state.settings.model) {
      appendError('Escolha um modelo nas Configurações antes de enviar. Seu rascunho foi mantido.');
      return;
    }
    if (!prompt && pendingAttachments.length === 0) {
      // Campo vazio mas com fila pendurada: sobrou de uma geração interrompida antes da
      // virada de turno. Sem isto os chips ficariam encalhados, esperando o usuário
      // adivinhar que precisa digitar QUALQUER coisa para despachá-los.
      if (!isRunning && filaMensagens.length) runAgent();
      return;
    }
    slash.close();
    closeMention();
    const attachments = pendingAttachments.slice();
    inputEl.value = '';
    autoGrow();
    pendingAttachments = [];
    renderAttachments();
    // Com o agente rodando a mensagem NÃO vira requisição na hora: espera a virada de
    // turno (drenaFila). Mandar agora quebraria o par tool_call/tool em aberto.
    if (isRunning) enfileiraMensagem(prompt, attachments);
    else submitUserMessage(prompt, attachments);
  };
  // Botão único: envia quando ocioso; rodando, para a geração se o campo está vazio e
  // manda para a fila se há algo escrito — senão não haveria como despachar a mensagem
  // sem antes abortar a resposta.
  el('btn-send').addEventListener('click', () => {
    if (isRunning && !inputEl.value.trim() && pendingAttachments.length === 0) stopAgent();
    else sendMessage();
  });
  el('btn-stop').addEventListener('click', stopAgent);
  inputEl.addEventListener('input', () => { autoGrow(); updateInputState(); });
  inputEl.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (slash.keydown(e)) return;
    if (handleMentionKeydown(e)) return; // o menu de menção captura setas/Enter/Tab/Esc
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });

  q<HTMLButtonElement>('#btn-slash').addEventListener('click', () => {
    if (inputEl.value.trim()) { notifica('Digite / em um campo vazio para abrir os comandos. Seu rascunho foi mantido.'); return; }
    inputEl.value = '/'; inputEl.focus(); inputEl.dispatchEvent(new Event('input'));
  });

  // Autocomplete de menção de arquivo (@): abre/atualiza conforme o texto e o cursor
  inputEl.addEventListener('input', () => updateMentionMenu());
  inputEl.addEventListener('click', () => updateMentionMenu());
  inputEl.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) updateMentionMenu();
  });
  // O atraso deixa o clique no item chegar; se o foco voltou nesse meio-tempo, o menu é de
  // uma menção nova e não pode ser fechado pelo blur antigo.
  inputEl.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inputEl) closeMention(); }, 120));

  // Anexar arquivos: botão + seletor nativo
  const fileInput = el('file-input');
  el('btn-attach').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { handleFiles(fileInput.files); fileInput.value = ''; });

  // Anexar por colar (Ctrl+V): print de tela ou foto vira anexo, igual ao
  // drag-and-drop. Só consome o evento quando há imagem no clipboard — texto
  // colado segue o comportamento padrão do textarea, e arquivo arrastado
  // continua entrando pelo drop da área principal.
  inputEl.addEventListener('paste', (e: ClipboardEvent) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    const imgs: File[] = [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imgs.push(f);
      }
    }
    if (!imgs.length) return;
    e.preventDefault();
    handleFiles(imgs);
  });

  // Anexar arquivos: arrastar-e-soltar sobre a área principal
  const dropZone = document.querySelector('.main-content');
  const overlay = el('drop-overlay');
  let dragDepth = 0;
  dropZone.addEventListener('dragenter', (e: DragEvent) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault(); dragDepth++; overlay.classList.add('active');
  });
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); });
  dropZone.addEventListener('dragleave', (e) => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.classList.remove('active');
  });
  dropZone.addEventListener('drop', (e: DragEvent) => {
    e.preventDefault(); dragDepth = 0; overlay.classList.remove('active');
    if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });

  // Novo chat
  q('.btn-new-chat').addEventListener('click', () => {
    if (abreNovoChat()) inputEl.focus();
  });

  const ocultaSidebar = (oculta: boolean) => {
    document.body.classList.toggle('sidebar-oculta', oculta);
    el('btn-sidebar-show').hidden = !oculta;
    try { localStorage.setItem('pofu.sidebarOculta', oculta ? '1' : '0'); } catch { /* armazenamento indisponível */ }
  };
  ocultaSidebar((() => { try { return localStorage.getItem('pofu.sidebarOculta') === '1'; } catch { return false; } })());
  el('btn-sidebar-hide').addEventListener('click', () => { ocultaSidebar(true); el('btn-sidebar-show').focus(); });
  el('btn-sidebar-show').addEventListener('click', () => { ocultaSidebar(false); el('btn-sidebar-hide').focus(); });
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || document.querySelector('.modal-overlay.active, .modal.active')) return;
    if (e.key.toLowerCase() === 'b') { e.preventDefault(); ocultaSidebar(!document.body.classList.contains('sidebar-oculta')); }
    if (e.key === ',') { e.preventDefault(); el('btn-open-settings').click(); }
  });

  const filtro = el('chat-filter') as HTMLInputElement;
  filtro.addEventListener('input', () => { filtroChats = semAcento(filtro.value.trim()); renderChatList(); });
  filtro.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && filtro.value) { e.stopPropagation(); filtro.value = ''; filtroChats = ''; renderChatList(); }
  });

  temaClaroDoSistema.addEventListener('change', () => { if (state.settings.theme === 'system') aplicaTema(); });
  el('btn-theme').addEventListener('click', () => escolheTema(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));
  for (const b of document.querySelectorAll<HTMLElement>('[data-theme-opt]')) {
    b.addEventListener('click', () => escolheTema(b.dataset.themeOpt as Tema));
  }

  // Abas do modal
  const tabButtons = document.querySelectorAll('.nav-tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');
  tabButtons.forEach(button => {
    button.addEventListener('click', () => {
      tabButtons.forEach(btn => btn.classList.remove('active'));
      tabPanels.forEach(panel => panel.classList.remove('active'));
      button.classList.add('active');
      el(button.getAttribute('data-tab')).classList.add('active');
    });
  });

  // Abrir/fechar modal
  window.electronAPI.onComputerStopped?.(() => { stopAgent(); logSystem('Controle do computador interrompido pelo atalho Ctrl+Alt+Esc.'); });
  const modal = el('settings-modal');
  el('btn-open-settings').addEventListener('click', () => {
    // 'active' primeiro: o applySettingsToForm recalcula o selo de alteração pendente, e
    // esse cálculo é pulado enquanto o modal está fechado (ver atualizaEstadoSalvamento).
    openDialog('settings-modal');
    applySettingsToForm();
    fetchModels();
    consumptionProfiles();
  });
  modal.addEventListener('input', atualizaEstadoSalvamento);
  modal.addEventListener('change', atualizaEstadoSalvamento);
  el('input-mcp').addEventListener('input', () => renderMcpStatus());
  el('btn-mcp-add').addEventListener('click', () => abreFormMcp(null));
  el('btn-mcp-cancelar').addEventListener('click', fechaFormMcp);
  el('btn-mcp-ok').addEventListener('click', aplicaFormMcp);
  for (const r of document.querySelectorAll('input[name="mcp-tipo"]')) r.addEventListener('change', () => { el('mcp-form-erro').hidden = true; mostraCamposMcp(); });
  el('mcp-form').addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'radio') { e.preventDefault(); aplicaFormMcp(); }
  });
  const closeModal = () => {
    const selo = el('settings-dirty');
    // Sair com campo pendente é silencioso demais: o formulário some com o que foi digitado
    // e nada na tela principal diria que a chave nova não chegou a valer.
    if (selo && !selo.hidden) notifica('Configurações fechadas sem salvar — o que estava no formulário não foi gravado.');
    closeDialog('settings-modal');
  };
  el('btn-close-modal').addEventListener('click', closeModal);
  bindDialogKeyboard('settings-modal', closeModal);
  bindDialogKeyboard('processes-modal', closeProcessesModal);
  // Esperar o persist antes de fechar mantém o selo honesto: fechar antes da gravação
  // faria o closeModal avisar "sem salvar" logo depois de o usuário ter salvado.
  el('btn-save-settings').addEventListener('click', async () => {
    // Servidor preenchido e não aplicado: quem clica em Salvar espera que ele entre.
    if (!el('mcp-form').hidden) {
      const preenchido = ['mcp-nome', 'mcp-comando', 'mcp-url', 'mcp-colar'].some(id => el(id).value.trim());
      if (preenchido) aplicaFormMcp(); else fechaFormMcp();
      if (!el('mcp-form').hidden) { el('settings-dirty').hidden = false; el('settings-dirty').innerText = 'Corrija o servidor MCP antes de salvar.'; return; }
    }
    try { readSettingsFromForm(); } catch (e) { el('settings-dirty').hidden = false; el('settings-dirty').innerText = e.message; return; }
    await persist();
    closeModal();
    await atualizaPastaLivre();
    await refreshModelContext();
    notifica('Configurações salvas.', 'ok');
    void sincronizaMcp(); // um servidor via npx leva segundos para subir: não prende o modal
  });

  el('btn-free-dir-choose').addEventListener('click', async () => {
    const pasta = await window.electronAPI.selectFolder();
    if (!pasta) return;
    el('input-free-dir').value = pasta;
    atualizaEstadoSalvamento();
  });
  el('btn-free-dir-open').addEventListener('click', async () => {
    const res = await window.electronAPI.freeDir(el('input-free-dir').value.trim());
    const aberta = res.success ? await window.electronAPI.openFolder(res.path) : res;
    if (!aberta.success) notifica(`Não foi possível abrir a pasta: ${aberta.error}`, 'erro');
  });

  // Recarregar modelos manualmente
  el('btn-refresh-models').addEventListener('click', fetchModels);
  el('btn-consumption').addEventListener('click', openConsumption);
  const consumptionModal = el('consumption-modal');
  const closeConsumption = () => { consumptionModal.classList.remove('active'); el('btn-consumption').focus(); };
  el('btn-close-consumption').addEventListener('click', closeConsumption);
  consumptionModal.addEventListener('click', e => { if (e.target === consumptionModal) closeConsumption(); });
  consumptionModal.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); closeConsumption(); }
    if (e.key === 'Tab') {
      const targets = [...consumptionModal.querySelectorAll<HTMLElement>('button, select:not([hidden]), summary')].filter(x => !x.hidden);
      const first = targets[0], last = targets[targets.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  el('btn-refresh-consumption').addEventListener('click', refreshConsumption);
  el('consumption-provider').addEventListener('change', refreshConsumption);
  el('consumption-period').addEventListener('change', refreshConsumption);

  // Atualiza a info do modelo ao trocar a seleção
  el('model-name').addEventListener('change', (e) => {
    captureProviderDraft(); atualizaEstadoSalvamento();
  });
  el('active-provider').addEventListener('change', () => switchProvider(el('active-provider').value));
  el('provider-select').addEventListener('change', () => {
    captureProviderDraft(); draftProviderId = el('provider-select').value; showProviderDraft(); atualizaEstadoSalvamento();
  });
  el('provider-name').addEventListener('input', atualizaEstadoSalvamento);
  el('btn-add-provider').addEventListener('click', () => {
    captureProviderDraft(); const id = crypto.randomUUID();
    providerDrafts.push({ id, name: `Provedor ${providerDrafts.length + 1}`, apiUrl: '', apiKey: '', model: '', thinkLevel: 'padrao' });
    draftProviderId = id; showProviderDraft(); atualizaEstadoSalvamento(); el('provider-name').focus();
  });
  el('btn-remove-provider').addEventListener('click', () => {
    if (providerDrafts.length < 2) return;
    providerDrafts = providerDrafts.filter(p => p.id !== draftProviderId); draftProviderId = providerDrafts[0].id;
    showProviderDraft(); atualizaEstadoSalvamento();
  });
  el('btn-manual-model').addEventListener('click', () => {
    el('manual-model').hidden = !el('manual-model').hidden; el('manual-model').value = el('model-name').value; el('manual-model').focus();
  });
  el('manual-model').addEventListener('change', () => {
    const model = el('manual-model').value;
    if (!model.trim()) return;
    const option = document.createElement('option'); option.value = model.trim(); option.textContent = model.trim();
    el('model-name').appendChild(option); el('model-name').value = model.trim(); captureProviderDraft(); atualizaEstadoSalvamento();
  });
  el('manual-model').addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); el('manual-model').dispatchEvent(new Event('change')); el('manual-model').hidden = true; }
  });

  // Toggle Auto/Manual de execução de comandos
  el('exec-mode').addEventListener('click', (e) => {
    const opt = (e.target as HTMLElement).closest<HTMLElement>('.exec-opt');
    if (!opt) return;
    state.settings.execMode = opt.dataset.mode as ExecMode;
    updateExecModeUI();
    persist();
  });

  // Menu de nível de raciocínio
  el('btn-think').addEventListener('click', (e) => {
    e.stopPropagation(); // senão o clique fecha o menu que ele acabou de abrir
    const menu = el('think-menu');
    menu.hidden = !menu.hidden;
    el('btn-think').setAttribute('aria-expanded', String(!menu.hidden));
    updateThinkUI();
  });
  document.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('.think-picker')) fechaThinkMenu();
  });
  el('think-menu').addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); fechaThinkMenu(); el('btn-think').focus(); }
  });

  // Modal de confirmação de execução
  const skillInput = el('skill-input');
  el('btn-import-skill').addEventListener('click', () => skillInput.click());
  skillInput.addEventListener('change', () => { importarSkills(skillInput.files); skillInput.value = ''; });

  el('question-send').addEventListener('click', () => resolveQuestion(false));
  el('question-skip').addEventListener('click', () => resolveQuestion(true));
  el('question-free').addEventListener('keydown', (e: KeyboardEvent) => {
    // Enter envia; Shift+Enter quebra linha, como no compositor.
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); resolveQuestion(false); }
  });

  el('confirm-approve').addEventListener('click', () => resolveConfirm('approve'));
  el('confirm-always').addEventListener('click', () => resolveConfirm('always'));
  el('confirm-reject').addEventListener('click', () => resolveConfirm('reject'));
  el('confirm-modal').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); resolveConfirm('approve'); }
    if (e.key === 'Escape') { e.preventDefault(); resolveConfirm('reject'); }
  });
  // Esc no card de pergunta é "pular", não "cancelar": o agente segue trabalhando.
  el('question-modal').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); resolveQuestion(true); }
  });
  // Clique na notificação do sistema: a janela já foi focada pelo main; focar o
  // primeiro campo da pergunta é o que falta para o usuário responder.
  window.electronAPI?.onNotifyClick?.(() => {
    const alvo = el('question-modal').querySelector('button.question-opt') || el('question-free');
    alvo && (alvo as HTMLElement).focus();
  });

  // Painel de processos
  el('btn-processes').addEventListener('click', openProcessesModal);
  el('btn-close-processes').addEventListener('click', closeProcessesModal);
  el('btn-clear-finished').addEventListener('click', clearFinishedProcesses);

  // Renomear o chat ativo pelo título do cabeçalho (duplo clique)
  el('active-chat-title').addEventListener('dblclick', renameActiveChat);

  // Botão do GitHub (abre a URL do package.json no navegador externo via window.open,
  // que passa pelo setWindowOpenHandler do main.js)
  el('btn-github').addEventListener('click', () => {
    if (appInfo.githubUrl) window.open(appInfo.githubUrl, '_blank');
  });

  // Verificação de atualização sob demanda
  el('btn-check-update').addEventListener('click', checkForUpdate);
  el('btn-settings-update').addEventListener('click', abreModalAtualizacao);
  el('btn-sidebar-update').addEventListener('click', abreModalAtualizacao);
  el('btn-close-update').addEventListener('click', fechaModalAtualizacao);
  el('btn-update-now').addEventListener('click', executaAtualizacao);
  el('btn-update-later').addEventListener('click', () => { if (atualizando) void window.electronAPI.cancelUpdate(); else fechaModalAtualizacao(); });
  window.electronAPI.onUpdateProgress(progressoAtualizacao);
  window.electronAPI.onUpdateOpen(async () => { if (!atualizacao) await checkForUpdate(); abreModalAtualizacao(); });
  // Quem deixa o app aberto por dias também precisa saber da versão nova.
  setInterval(() => { if (!atualizando) void checkForUpdate(); }, 6 * 60 * 60 * 1000);

  // Atualiza o contador de processos periodicamente (badge no cabeçalho)
  setInterval(refreshProcesses, 3000);
}

// Informações do app (URL do GitHub etc.) lidas do package.json via IPC
let appInfo = { githubUrl: '', version: '', name: '', author: '', license: '' };
async function loadAppInfo() {
  try { appInfo = await window.electronAPI.getAppInfo(); } catch (e) { /* ignora */ }
  const gh = el('btn-github');
  if (gh) gh.style.display = appInfo.githubUrl ? '' : 'none'; // esconde se não houver URL configurada

  // "Pingo" de versão na sidebar + cards de "Informação do produto" (aba Visão geral).
  // O get-app-info devolve { githubUrl, version, name, author, license } lidos do package.json.
  const dot = el('info-version-dot');
  if (dot && appInfo.version) { dot.textContent = `Pofu Studio ${appInfo.version}`; dot.title = `Versão instalada: ${appInfo.version}`; }
  const ver = el('info-version');
  if (ver && appInfo.version) ver.innerText = appInfo.version;
  const nome = el('info-product-name');
  if (nome && appInfo.name) nome.innerText = appInfo.name;
  const autor = el('info-product-author');
  if (autor && appInfo.author) autor.innerText = appInfo.author;
  const lic = el('info-product-license');
  if (lic && appInfo.license) lic.innerText = appInfo.license;
  const link = el('info-product-github');
  if (link) {
    if (appInfo.githubUrl) {
      link.innerText = appInfo.githubUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
      link.title = appInfo.githubUrl;
      link.style.cursor = 'pointer';
      link.onclick = () => window.open(appInfo.githubUrl, '_blank');
    } else {
      link.innerText = '—';
      link.onclick = null;
    }
  }
  // A consulta inicial preenche este card assim que as informações do app chegam.
  const upd = el('info-update-status');
  if (upd) upd.innerText = 'Não verificado';
}

async function checkForUpdate() {
  const status = el('info-update-status');
  const atual = el('info-update-current');
  if (status) status.innerText = 'Verificando…';
  if (atual && appInfo.version) atual.innerText = `v${appInfo.version}`;
  let res;
  try { res = await window.electronAPI.checkUpdate(); }
  catch (e) { res = { success: false, error: String(e.message || e) }; }
  if (!res || !res.success) {
    if (status) status.innerText = 'Falha: ' + ((res && res.error) || 'erro desconhecido');
    return;
  }
  if (status) {
    status.innerText = res.maior
      ? `Nova versão disponível: v${res.remota}`
      : 'Você está na versão mais recente';
  }
  const link = el<HTMLAnchorElement>('info-update-link');
  if (link) {
    if (res.maior && res.releaseUrl) {
      link.hidden = false;
      link.href = res.releaseUrl;
      link.innerText = 'Abrir página do release';
    } else link.hidden = true;
  }
  mostraAtualizacao(res.maior ? res : null);
}

let atualizacao: any = null, atualizando = false;
function mostraAtualizacao(info) {
  atualizacao = info;
  el('sidebar-update-wrap').hidden = !info;
  el('btn-settings-update').hidden = !info;
  if (info) el('sidebar-update-version').textContent = `v${info.atual} → v${info.remota}`;
}

const MB = (n: number) => (n / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
function dicaAtualizacao(info) {
  const pacote = info.metodo === 'deb' ? '.deb' : '.rpm';
  const base = info.metodo === 'nsis' ? 'O Studio fecha, instala a nova versão e abre de novo sozinho. As conversas ficam salvas.'
    : info.metodo ? `O sistema vai pedir a senha de administrador para instalar o pacote ${pacote}. Depois o Studio reabre sozinho.`
    : 'Esta instalação não se atualiza sozinha (versão de desenvolvimento ou formato sem suporte). Baixe o instalador na página do release.';
  return document.body.classList.contains('agent-running') ? base + ' O agente está trabalhando: atualizar agora interrompe a tarefa.' : base;
}

function abreModalAtualizacao() {
  if (!atualizacao) return;
  const info = atualizacao;
  el('update-from').textContent = `v${info.atual}`;
  el('update-to').textContent = `v${info.remota}`;
  renderMarkdownInto(el('update-notes'), info.notas || '');
  el('update-hint').textContent = dicaAtualizacao(info);
  el<HTMLAnchorElement>('update-release-link').href = info.releaseUrl;
  if (!atualizando) {
    el('update-progress').hidden = true;
    el('update-error').hidden = true;
    el('btn-update-now').textContent = info.metodo ? 'Atualizar agora' : 'Abrir página do release';
    el<HTMLButtonElement>('btn-update-now').disabled = false;
    el('btn-update-later').textContent = 'Depois';
  }
  el('update-modal').classList.add('active');
}

function fechaModalAtualizacao() {
  if (!atualizando) el('update-modal').classList.remove('active');
}

function progressoAtualizacao(p) {
  const box = el('update-progress'); box.hidden = false;
  const pct = p.total ? Math.min(100, Math.round((p.recebidos || 0) / p.total * 100)) : null;
  el('update-progress-label').textContent = p.fase === 'baixando' ? `Baixando ${MB(p.recebidos || 0)}${p.total ? ` de ${MB(p.total)}` : ''} MB` : p.fase === 'conferindo' ? 'Conferindo o instalador…' : 'Instalando… o Studio vai reiniciar';
  el('update-progress-pct').textContent = p.fase === 'baixando' && pct !== null ? `${pct}%` : '';
  el('update-progress-fill').style.width = `${p.fase === 'baixando' ? pct || 0 : 100}%`;
}

async function executaAtualizacao() {
  if (!atualizacao || atualizando) return;
  if (!atualizacao.metodo) { window.open(atualizacao.releaseUrl, '_blank'); return; }
  atualizando = true;
  el('update-error').hidden = true;
  el<HTMLButtonElement>('btn-update-now').disabled = true;
  el('btn-update-now').textContent = 'Atualizando…';
  el('btn-update-later').textContent = 'Cancelar';
  progressoAtualizacao({ fase: 'baixando', recebidos: 0, total: 0 });
  try { await persist(); } catch { /* o disco já tem o último estado salvo */ }
  let res;
  try { res = await window.electronAPI.installUpdate(); }
  catch (e) { res = { success: false, error: String(e?.message || e) }; }
  if (res.success) return;
  atualizando = false;
  el('update-progress').hidden = true;
  el<HTMLButtonElement>('btn-update-now').disabled = false;
  el('btn-update-later').textContent = 'Depois';
  if (res.manual) { atualizacao.metodo = null; el('update-hint').textContent = dicaAtualizacao(atualizacao); }
  el('btn-update-now').textContent = atualizacao.metodo ? 'Tentar de novo' : 'Abrir página do release';
  if (!res.cancelado) { el('update-error').textContent = res.error || 'A atualização falhou.'; el('update-error').hidden = false; }
}

// --------------------------------------------------------------------------
//  Inicialização
// --------------------------------------------------------------------------
let remoteEnabled = false;
const remoteHistory = new RemoteHistory();
let remoteProcesses: any[] = [], remoteProcessOutput = '';
let remoteDiff: { snapshotId: string; file: string; text: string } = null;
let remoteImage: { messageId: string; index: number; name: string; dataUrl: string } = null;
// O espelho inteiro tem teto de 200 KB (studioRemoteSnapshot) e ainda leva as mensagens: a imagem
// pedida pelo site vai em JPEG reduzido até caber em ~100 mil caracteres.
async function imagemParaRemoto(dataUrl: string): Promise<string> {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  try {
    for (const [largura, qualidade] of [[1024, 0.8], [800, 0.72], [640, 0.65], [480, 0.6], [320, 0.55]]) {
      const escala = Math.min(1, largura / bitmap.width), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bitmap.width * escala)); c.height = Math.max(1, Math.round(bitmap.height * escala));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bitmap, 0, 0, c.width, c.height);
      const saida = c.toDataURL('image/jpeg', qualidade);
      if (saida.length <= 100000) return saida;
    }
  } finally { bitmap.close(); }
  throw new Error('Imagem grande demais para o controle remoto.');
}
function remoteChatMessages() {
  const messages: { role: string; text: string; id?: string; sourceText?: string; editable?: boolean; change?: { snapshotId: string; file: string }; images?: { name: string; thumb: string }[] }[] = [];
  let budget = 60000;
  const nos = [...el('chat-box').children].flatMap(n => n.matches('.tool-grupo') ? [...n.querySelectorAll('.tool-card')] : [n]);
  for (const node of nos.reverse()) {
    const item = node as HTMLElement;
    if (!item.matches('.message,.tool-card,.tool-log,.system-log,.error-msg,.error-card')) continue;
    const role = item.classList.contains('user') ? 'user' : item.classList.contains('agent') ? 'assistant' : item.classList.contains('tool-card') ? 'tool' : 'system';
    const body = role === 'user' ? q<HTMLElement>('.user-message-text', item) : role === 'assistant' ? q<HTMLElement>('.md-body', item) : item;
    // O innerText omite o que está recolhido no card, e o site mostra o resultado inteiro.
    let text = role === 'tool' ? ['.tool-title', '.tool-arg', '.tool-progresso .prog-txt', '.tool-result'].map(s => q(s, item)?.textContent).filter(Boolean).join('\n')
      : body?.innerText || '';
    if (role === 'assistant') { const reason = q<HTMLElement>('.reasoning-body', item); if (reason?.textContent) text = 'Raciocínio\n' + reason.textContent + '\n\n' + text; }
    if (!text.trim() && role === 'user' && item.dataset.messageIndex !== undefined) text = (activeChat()?.messages[Number(item.dataset.messageIndex)]?.attachments || []).filter(a => a.imagemPath).map(a => 'Imagem: ' + a.name).join('\n');
    if (!text.trim()) continue;
    const stored = activeChat()?.messages[Number(item.dataset.messageIndex)], hasReference = item.dataset.messageIndex !== undefined && stored?.role === role;
    const sourceText = hasReference && typeof stored.content === 'string' && stored.content.length <= 12000 ? stored.content : '';
    const editable = hasReference && ['user', 'assistant'].includes(role) && !!sourceText && budget > sourceText.length;
    const limit = Math.min(budget - (editable ? sourceText.length : 0), 12000), notice = '[Trecho final. Mensagem completa no desktop.]\n';
    if (text.length > limit) { if (limit <= notice.length) break; text = notice + text.slice(-(limit - notice.length)); }
    messages.unshift({ role, text, ...(item.matches('.error-msg,.error-card') ? { kind: item.classList.contains('retry-card') ? 'retry' : 'error' } : {}), ...(hasReference ? { id: remoteHistory.reference(stored) } : {}), ...(editable ? { sourceText, editable: true } : {}), ...(role === 'tool' && item.dataset.snapshotId ? { change: { snapshotId: item.dataset.snapshotId, file: item.dataset.changedFile } } : {}), ...(role === 'user' && stored?.attachments ? { images: stored.attachments.filter(a => a.imagemPath).map(a => ({ name: a.name, thumb: typeof a.thumb === 'string' && a.thumb.length <= 16000 ? a.thumb : '' })).slice(0, 3) } : {}) }); budget -= text.length + (editable ? sourceText.length : 0);
    if (budget <= 0 || messages.length >= 80) break;
  }
  return messages;
}
function studioRemoteSnapshot() {
  const chats = Object.values(state.chats), providers = state.settings.providers || [];
  const snapshot = {
    activeChatId: state.activeChatId, running: isRunning, queued: filaMensagens.length,
    capabilities: ['history-v1', 'processes-v1', 'compact-v1', 'diff-v1', 'images-v1', 'image-view-v1'], historyRevision: activeChat() ? remoteHistory.revision(activeChat()) : '', processes: remoteProcesses, processOutput: remoteProcessOutput, diff: remoteDiff, image: remoteImage, vision: visionEnabled(),
    chats: [activeChat(), ...chats.filter(c => c.id !== state.activeChatId)].filter(Boolean).slice(0, 100).map(c => ({ id: c.id, name: c.name.slice(0, 200), path: c.path.slice(0, 500) })),
    messages: remoteChatMessages(),
    providers: [...providers.filter(p => p.id === state.settings.activeProviderId), ...providers.filter(p => p.id !== state.settings.activeProviderId)].slice(0, 50).map(p => ({ id: p.id.slice(0, 200), name: p.name.slice(0, 200), model: p.model.slice(0, 200) })),
    providerId: state.settings.activeProviderId, thinkLevel: state.settings.thinkLevel, thinkLevels: Object.keys(THINK_LEVELS), execMode: state.settings.execMode,
    workspaces: [...new Set([activeChat()?.path, ...state.recentPaths].filter(Boolean))].slice(0, 40).map(p => p.slice(0, 1000)),
    approval: pendingConfirm ? { id: pendingConfirm.remoteId, tool: pendingConfirm.remoteTool, description: pendingConfirm.remoteDescription } : null,
    question: pendingQuestion ? { id: pendingQuestion.remoteId, question: String(pendingQuestion.remoteArgs.question || ''), multi: !!pendingQuestion.remoteArgs.multi_select,
      options: normalizaOpcoes(pendingQuestion.remoteArgs.options) } : null,
    usage: { contextUsed: state.usage.lastTotal, contextLimit: state.modelCtx || null,
      quotaPercent: el('hdr-quota-meter').hasAttribute('aria-valuenow') ? Number(el('hdr-quota-percent').textContent.replace('%', '')) : null, quotaText: el('hdr-quota-text').textContent },
    consumption: remoteConsumption,
    limited: false,
  };
  const oversized = () => new TextEncoder().encode(JSON.stringify(snapshot)).length > 200000;
  for (const group of [snapshot.chats, snapshot.providers, snapshot.workspaces, snapshot.processes]) while (group.length > 1 && oversized()) { group.pop(); snapshot.limited = true; }
  if (snapshot.image && oversized()) { snapshot.image = null; snapshot.limited = true; }
  while (snapshot.messages.length > 1 && oversized()) { snapshot.messages.shift(); snapshot.limited = true; }
  while (oversized() && (snapshot.processOutput.length > 100 || (snapshot.diff?.text.length || 0) > 100)) { if (snapshot.processOutput.length > 100) snapshot.processOutput = snapshot.processOutput.slice(0, Math.floor(snapshot.processOutput.length / 2)); if ((snapshot.diff?.text.length || 0) > 100) snapshot.diff = { ...snapshot.diff, text: snapshot.diff.text.slice(0, Math.floor(snapshot.diff.text.length / 2)) + '\n[Diff abreviado. Conteúdo completo no Studio.]' }; snapshot.limited = true; }
  return snapshot;
}
async function executeRemoteCommand(c: any) {
  const idleOnly = !['send', 'stop', 'approve', 'answer', 'consumption-refresh', 'processes-refresh', 'process-output', 'stop-process', 'get-image'].includes(c.type);
  if (idleOnly && isRunning) throw new Error('Aguarde a tarefa terminar ou interrompa-a antes de trocar a sessão.');
  const chat = () => { const found = state.chats[c.chatId]; if (!found) throw new Error('Chat não encontrado.'); return found; };
  const editableChat = () => { const found = chat(); if (c.chatId !== state.activeChatId) throw new Error('Selecione novamente esta conversa antes de alterar mensagens.'); remoteHistory.check(found, c.revision); return found; };
  switch (c.type) {
    case 'send':
      chat();
      if (typeof c.text !== 'string' || (!c.text.trim() && !c.images?.length) || c.text.length > 20000) throw new Error('Mensagem inválida.');
      if (isRunning && c.chatId !== state.activeChatId) throw new Error('Outra conversa está em execução.');
      if (!isRunning && c.chatId !== state.activeChatId) { switchChat(c.chatId); await renderActiveChat(); }
      if (!activeChat().path || !state.settings.model) throw new Error('Escolha o projeto e o modelo no Studio.');
      { const attachments: Attachment[] = []; if (c.images?.length) { if (!Array.isArray(c.images) || c.images.length > 3 || !visionEnabled() || c.images.reduce((bytes, image) => bytes + String(image?.dataUrl || '').length, 0) > 2000000) throw new Error('Selecione um modelo com visão ou reduza as imagens.'); for (const image of c.images) { if (typeof image?.dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.dataUrl)) throw new Error('Imagem inválida.'); const saved = await window.electronAPI.saveAttachmentImage(await emPngOuJpeg(image.dataUrl), String(image.name || 'imagem').slice(0, 100)); if (!saved?.success) throw new Error('Não foi possível salvar a imagem no Studio.'); guardaNoCacheDeImagens(saved.path, saved.dataUrl); attachments.push({ name: String(image.name || 'imagem').slice(0, 100), content: '', binary: true, imagemPath: saved.path, ...(saved.transparente ? { fundoTransparente: true } : {}), thumb: typeof image.thumb === 'string' && image.thumb.length <= 16000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.thumb) ? image.thumb : undefined }); } }
        if (isRunning) { if (filaMensagens.length >= 20) throw new Error('Aguarde as mensagens na fila.'); enfileiraMensagem(c.text, attachments); }
        else void submitUserMessage(c.text, attachments).catch(e => notifica(String(e.message || 'Falha ao enviar mensagem remota.'), 'erro')); }
      break;
    case 'stop': stopAgent(); break;
    case 'select-chat': chat(); switchChat(c.chatId); break;
    case 'new-chat': abreNovoChat(); await persist(); break;
    case 'delete-chat': chat(); deleteChat(c.chatId); break;
    case 'rename-chat': chat().name = String(c.name).slice(0, 200); renderChatList(); renderActiveChat(); await persist(); break;
    case 'duplicate-chat': { const original = chat(), copy = structuredClone(original), id = createChat(original.name + ' (cópia)'); copy.id = id; copy.name = original.name + ' (cópia)'; state.chats[id] = copy; switchChat(id); await renderActiveChat(); await persist(); break; }
    case 'clear-chat': { const found = editableChat(); truncaHistorico(found, 0); filaMensagens = []; renderFila(); await renderActiveChat(); await persist(); break; }
    case 'edit-message': case 'delete-message': case 'regenerate-message': {
      const found = editableChat(), { index, message } = remoteHistory.locate(found, c.messageId, c.revision);
      if (c.type === 'edit-message') {
        if (typeof c.text !== 'string' || !c.text.trim() || c.text.length > 20000) throw new Error('Mensagem inválida.');
        if (c.regenerate && message.role !== 'user') throw new Error('Só uma mensagem sua pode ser reenviada.');
        if (c.regenerate && (!found.path || !state.settings.model)) throw new Error('Escolha o projeto e o modelo no Studio.');
        message.content = c.text;
        if (c.regenerate) truncaHistorico(found, index + 1);
        await renderActiveChat(); await persist(); if (c.regenerate) void runAgent();
      } else if (c.type === 'delete-message') { truncaHistorico(found, index); await renderActiveChat(); await persist(); }
      else { if (message.role !== 'assistant' || !found.path || !state.settings.model) throw new Error('Não é possível regenerar esta mensagem.'); await regenerateFromAssistant(index); }
      break;
    }
    case 'compact-chat': editableChat(); compactarAgora(); await persist(); break;
    case 'get-diff': case 'undo-change': {
      const found = chat(); if (found.id !== state.activeChatId) throw new Error('Selecione novamente esta conversa.');
      const message = found.messages.find(m => m.alteracao?.snapshotId === c.snapshotId);
      if (!message || !/^[a-zA-Z0-9_-]{1,100}$/.test(c.snapshotId)) throw new Error('Alteração não encontrada nesta conversa.');
      if (c.type === 'get-diff') { const diff = await window.electronAPI.getDiff(c.snapshotId); remoteDiff = { snapshotId: c.snapshotId, file: message.alteracao.arquivo, text: diff?.indisponivel ? 'O ponto de restauração não existe mais.' : (diff?.linhas || []).slice(0, 1000).map(line => line.tipo === 'pulo' ? '... ' + line.quantas + ' linhas de contexto omitidas ...' : (line.tipo === 'adicao' || line.tipo === 'add' ? '+ ' : line.tipo === 'remocao' || line.tipo === 'del' ? '− ' : '  ') + line.texto).join('\n').slice(0, 24000) }; }
      else { const result = await window.electronAPI.undoChange(c.snapshotId); if (!result?.success) throw new Error(result?.error || 'Não foi possível desfazer.'); message.alteracao.snapshotId = result.refazerId; remoteDiff = null; await renderActiveChat(); await persist(); logSystem('Alteração revertida em ' + message.alteracao.arquivo + '. Avise ao agente antes de continuar.'); }
      break;
    }
    case 'get-image': {
      const found = chat(); if (found.id !== state.activeChatId) throw new Error('Selecione novamente esta conversa.');
      const message = found.messages.find(m => m.role === 'user' && remoteHistory.reference(m) === c.messageId);
      const anexo = Number.isInteger(c.index) ? (message?.attachments || []).filter(a => a.imagemPath)[c.index] : null;
      if (!anexo) throw new Error('Imagem não encontrada nesta conversa.');
      const res = await window.electronAPI.readImage(anexo.imagemPath);
      if (!res?.success) throw new Error('A imagem não está mais guardada no Studio.');
      remoteImage = { messageId: c.messageId, index: c.index, name: String(anexo.name).slice(0, 100), dataUrl: await imagemParaRemoto(res.dataUrl) };
      break;
    }
    case 'processes-refresh': { const result = await window.electronAPI.listProcesses(); remoteProcesses = (Array.isArray(result) ? result : result?.processes || []).slice(0, 50).map(p => ({ pid: p.pid, command: String(p.command || '').slice(0, 500), running: p.status === 'running', exitCode: p.exitCode ?? null })); break; }
    case 'process-output': case 'stop-process': {
      const result = await window.electronAPI.listProcesses(), processes = Array.isArray(result) ? result : result?.processes || [];
      if (!Number.isSafeInteger(c.pid) || !processes.some(p => p.pid === c.pid)) throw new Error('Processo não encontrado no Studio.');
      if (c.type === 'stop-process') { await window.electronAPI.stopProcess(c.pid); await executeRemoteCommand({ type: 'processes-refresh' }); }
      else { const output = await window.electronAPI.readProcessOutput(c.pid); remoteProcessOutput = ('PID ' + c.pid + '\n' + (output?.success ? [output.stdout, output.stderr].filter(Boolean).join('\n') || '(sem saída ainda)' : output?.error || 'Saída indisponível')).slice(-16000); }
      break;
    }
    case 'set-workspace': if (!studioRemoteSnapshot().workspaces.includes(c.path)) throw new Error('Abra primeiro esta pasta no Studio.'); defineWorkspace(c.path); break;
    case 'set-provider': if (!state.settings.providers.some(p => p.id === c.providerId)) throw new Error('Provedor não encontrado.'); switchProvider(c.providerId); break;
    case 'set-thinking': if (!THINK_LEVELS[c.level]) throw new Error('Nível de raciocínio inválido.'); state.settings.thinkLevel = c.level; state.settings.noThink = c.level === 'desligado'; updateThinkUI(); await persist(); break;
    case 'set-exec-mode': if (!['manual', 'auto'].includes(c.mode)) throw new Error('Modo inválido.'); state.settings.execMode = c.mode; updateExecModeUI(); await persist(); break;
    case 'approve': if (!pendingConfirm || pendingConfirm.remoteId !== c.requestId || !['approve', 'reject'].includes(c.decision)) throw new Error('A aprovação já foi encerrada.'); resolveConfirm(c.decision); break;
    case 'answer': {
      if (!pendingQuestion || pendingQuestion.remoteId !== c.requestId) throw new Error('A pergunta já foi encerrada.');
      const options = normalizaOpcoes(pendingQuestion.remoteArgs.options).map(o => o.label);
      const selected = Array.isArray(c.selected) ? c.selected.filter(s => options.includes(s)) : [];
      if (!pendingQuestion.remoteArgs.multi_select && selected.length > 1) throw new Error('Selecione somente uma opção.');
      const notes = String(c.notes || '').slice(0, 10000);
      pendingQuestion.coletar = () => ({ answered: true, selected, notes }); resolveQuestion(c.skip === true); break;
    }
    case 'consumption-refresh':
      consumptionProfiles();
      if (!state.settings.providers.some(p => p.id === c.providerId) || !['month', '7d', '30d'].includes(c.period)) throw new Error('Consulta inválida.');
      el('consumption-provider').value = c.providerId; el('consumption-period').value = c.period; await refreshConsumption(); break;
    default: throw new Error('Comando remoto desconhecido.');
  }
}
let remoteStatusView: any = null;
let remoteFeedbackMessage: string | null = null;
let remoteFeedbackError = false;
function renderRemoteConnection() {
  const status = remoteStatusView; if (!status) return;
  const seconds = status.retryAt ? Math.max(0, Math.ceil((status.retryAt - Date.now()) / 1000)) : 0;
  const message = status.retryAt ? (seconds ? `Reconectando em ${seconds}s…` : 'Reconectando…') : status.message;
  for (const id of ['remote-status', 'sidebar-remote-status']) {
    const feedback = id === 'remote-status' && remoteFeedbackMessage !== null;
    el(id).textContent = id === 'sidebar-remote-status' ? (status.state === 'online' ? 'Conectado' : status.retryAt ? `Reconectar em ${seconds}s` : status.enabled ? 'Conectando…' : 'Sem conexão') : feedback ? remoteFeedbackMessage : message;
    el(id).classList.toggle('remote-error', feedback ? remoteFeedbackError : status.state === 'error');
  }
  el('remote-dot').className = `remote-dot ${status.state}`;
}
function showRemoteStatus(status: any) {
  const first = !remoteEnabled && status.enabled;
  remoteEnabled = status.enabled === true;
  remoteStatusView = status; remoteFeedbackMessage = null; renderRemoteConnection();
  el('sidebar-remote-action').textContent = remoteEnabled ? 'Desligar' : 'Ligar';
  el('btn-sidebar-remote-toggle').setAttribute('aria-pressed', String(remoteEnabled));
  el('btn-sidebar-remote-toggle').title = status.deviceId ? (remoteEnabled ? 'Desligar controle remoto' : 'Ligar controle remoto') : 'Ligar controle remoto: configurar pareamento';
  el('remote-server').value = status.server; if (status.name) el('remote-name').value = status.name;
  el('btn-remote-toggle').hidden = !status.deviceId; el('btn-remote-forget').hidden = !status.deviceId;
  el('btn-remote-toggle').textContent = remoteEnabled ? 'Desligar' : 'Ligar';
  if (first && !remoteConsumption) { consumptionProfiles(); void refreshConsumption(); }
}
function remoteFeedback(message: string, error = true) {
  remoteFeedbackMessage = message; remoteFeedbackError = error; renderRemoteConnection();
}
async function initRemoteControl() {
  window.electronAPI.onRemoteStatus(showRemoteStatus);
  let commands = Promise.resolve();
  window.electronAPI.onRemoteCommand(c => { commands = commands.then(async () => {
    let ok = false;
    try { if (!remoteEnabled || c.expiresAt < Date.now()) throw new Error('Comando expirado.'); await executeRemoteCommand(c); ok = true; }
    catch (e) { notifica(`Controle remoto: ${e.message || 'comando não executado'}`, 'erro'); }
    finally { window.electronAPI.remoteResult(c.id, ok); if (remoteEnabled) window.electronAPI.remotePublish(studioRemoteSnapshot()); }
  }); });
  el('btn-remote-pair').addEventListener('click', async () => {
    if (!/^[A-F0-9]{10}$/i.test(el('remote-code').value.trim())) { remoteFeedback('Digite o código de 10 caracteres exibido no site.'); el('remote-code').focus(); return; }
    const btn = el<HTMLButtonElement>('btn-remote-pair'); btn.disabled = true; remoteFeedback('Conectando…', false);
    try { const r = await window.electronAPI.remotePair(el('remote-server').value, el('remote-code').value, el('remote-name').value); if (!r.success) throw new Error(r.error); el('remote-code').value = ''; showRemoteStatus(r.status); }
    catch (e) { remoteFeedback(e.message || 'Não foi possível conectar ao site.'); } finally { btn.disabled = false; }
  });
  const toggle = async (forget = false) => { const r = await window.electronAPI.remoteEnable(!remoteEnabled && !forget, forget); if (r.success) showRemoteStatus(r.status); else remoteFeedback(r.error || 'Não foi possível alterar a conexão.'); };
  el('btn-remote-toggle').addEventListener('click', () => toggle());
  el('btn-sidebar-remote-toggle').addEventListener('click', async () => {
    if (!remoteStatusView?.deviceId) { el('btn-open-settings').click(); q<HTMLButtonElement>('.nav-tab-btn[data-tab="tab-remoto"]').click(); el('remote-code').focus(); return; }
    const btn = el<HTMLButtonElement>('btn-sidebar-remote-toggle'); btn.disabled = true;
    try { await toggle(); } finally { btn.disabled = false; }
  });
  setInterval(renderRemoteConnection, 250);
  el('btn-remote-forget').addEventListener('click', () => toggle(true));
  showRemoteStatus(await window.electronAPI.remoteStatus());
  setInterval(() => { if (remoteEnabled) window.electronAPI.remotePublish(studioRemoteSnapshot()); }, 750);
  setInterval(() => { if (!consumptionRefreshing) refreshActiveConsumption(); }, 60000);
}
async function init() {
  await loadPersisted();
  aplicaTema();
  // Grava o tema.txt do main também para quem veio de uma versão sem ele.
  void window.electronAPI.setTheme(state.settings.theme);
  wireEvents();
  renderChatList();
  renderActiveChat();
  renderAttachments();
  renderUsage();
  updateExecModeUI();   // reflete o modo salvo (auto/manual)
  // Os campos do modal precisam estar com o que está SALVO antes do fetchModels abaixo:
  // ele lê o endpoint do próprio campo, e o applySettingsToForm só rodava ao abrir as
  // configurações — até lá o campo tinha o valor fixo do index.html, e a abertura do app
  // consultava um servidor que não é o do usuário (silenciosamente, quando o padrão
  // respondia). É também o que faz n_ctx, visão e níveis de raciocínio virem certos já
  // na primeira mensagem, sem precisar abrir as configurações uma vez.
  applySettingsToForm();
  void atualizaPastaLivre();
  buildThinkMenu();     // monta o menu a partir de THINK_LEVELS
  updateThinkUI();      // reflete o nível de raciocínio salvo
  refreshActiveConsumption();
  void initRemoteControl();
  refreshProcesses();   // popula o badge de processos
  void sincronizaMcp();  // em segundo plano: a janela não espera servidor MCP nenhum
  void loadAppInfo().then(checkForUpdate);
  // Já na abertura: modelos, n_ctx, visão e níveis de raciocínio do endpoint salvo
  fetchModels();
}

init();

export { runTool, tools, activeTools, compactToolResults, retainToolOutput, toApiMessages, activeChat, truncaHistorico, studioRemoteSnapshot, executeRemoteCommand };
