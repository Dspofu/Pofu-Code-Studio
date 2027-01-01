// Arquivo do projeto tem instantâneo e "Desfazer"; cena aberta num programa controlado por MCP
// (Blender, Premiere) não tem. Medido recriando um desenho em 3D: com a regra só no prompt, o modelo
// fez a primeira cópia depois de 33 renders, e já tinha perdido versões melhores.
export const RENDERS_SEM_COPIA = 3;

const SALVOU = /save_(as_)?(mainfile|copy|project|document|file)|save[-_ ]?(project|document|scene)|"(cp|copy|copy-item)\b|\b(cp|copy-item)\s/i;

// Nem todo servidor declara readOnlyHint: sem isto, consultar a cena e recortar a referência já contava
// como três renders, e o aviso saía antes de existir trabalho para guardar.
const CONSULTA = /(^|_)(get|list|search|read|find|describe|status|ping)(_|$)/i;

const consulta = (nome: string, somenteLeitura: (nome: string) => boolean) => CONSULTA.test(nome.split('__').slice(2).join('__')) || somenteLeitura(nome);

/** Quantos renders diferentes o modelo já olhou, contando a chamada `idAtual`, desde a última cópia do trabalho. */
export function rendersSemCopia(mensagens: any[], idAtual: string, somenteLeitura: (nome: string) => boolean = () => false): number {
  const falhou = new Set(mensagens.filter(m => m.role === 'tool' && /^\s*\{"(error|success":\s*false)/.test(typeof m.content === 'string' ? m.content : '')).map(m => m.tool_call_id));
  let vistos = new Set<string>();
  // O mesmo arquivo regravado depois de uma mudança é outro render: o modelo que sempre escrevia em
  // tux_front.png contava um só, e o aviso não saiu em sete renders.
  let mudancas = 0;
  for (const m of mensagens) {
    if (m.role === 'user' && !m.duranteExecucao) { vistos = new Set(); mudancas = 0; }
    for (const tc of m.tool_calls || []) {
      const nome = tc.function?.name || '', args = String(tc.function?.arguments || '');
      if (falhou.has(tc.id)) continue;
      if (nome === 'view_image') {
        if (mudancas) vistos.add(mudancas + args.replace(/\\+/g, '/').toLowerCase());
        if (tc.id === idAtual) return mudancas ? vistos.size : 0;
      } else if (nome.startsWith('mcp__') || nome === 'execute_command') {
        if (SALVOU.test(nome + ' ' + args)) vistos = new Set();
        if (nome.startsWith('mcp__') && !consulta(nome, somenteLeitura)) mudancas++;
      }
    }
  }
  return 0;
}

/** A primeira imagem do pedido, aberta antes de mexer no programa externo: é com ela que o render é comparado. */
export function referenciaDoRender(mensagens: any[], idAtual: string, somenteLeitura: (nome: string) => boolean = () => false): { path: string; nome: string } | null {
  const imagens = new Map(mensagens.filter(m => m.role === 'tool' && m.image?.path).map(m => [m.tool_call_id, m.image.path]));
  let referencia: { path: string; nome: string } | null = null, mexeu = false;
  for (const m of mensagens) {
    if (m.role === 'user' && !m.duranteExecucao && !m.continuacao) {
      const anexo = m.attachments?.find(a => a.imagemPath);
      referencia = anexo ? { path: anexo.imagemPath, nome: anexo.name } : null;
      mexeu = false;
    }
    for (const tc of m.tool_calls || []) {
      const nome = tc.function?.name || '';
      if (tc.id === idAtual) return mexeu ? referencia : null;
      if (nome.startsWith('mcp__') && !consulta(nome, somenteLeitura)) mexeu = true;
      else if (nome === 'view_image' && !mexeu && !referencia && imagens.has(tc.id)) {
        let arquivo = '';
        try { arquivo = JSON.parse(tc.function.arguments).filename || ''; } catch { /* argumento quebrado: fica sem nome */ }
        referencia = { path: imagens.get(tc.id), nome: arquivo.split(/[\\/]/).pop() || 'the reference' };
      }
    }
  }
  return null;
}

// Vai em todo render: com a regra só no prompt, o modelo escreveu "olhos com pupilas" e "aceitável" para
// olhos tapados, e gastou onze chamadas numa animação que só o guia do servidor MCP pedia.
export const COMPARE_COM_A_REFERENCIA = 'Compare them part by part (each eye, mouth, arm, hand, foot, then colors and proportions) and write down every difference you see in the pixels, whatever the numbers say. Fix the most visible one next. The work is not ready while a part is hidden, missing, or has a clearly different shape or color from the left picture, and fixing that comes before animation or anything else the user did not ask for.';

// Só script longo num executor de código: ferramenta de outro tipo de servidor (abrir uma issue com um
// print anexado) não tem o que olhar.
const SCRIPT_NO_PROGRAMA = /"(code|script|python)"\s*:/;
export const SCRIPTS_SEM_OLHAR = 3;

/** Scripts que rodaram no programa externo, contando o atual, desde a última imagem que o modelo viu. */
export function scriptsSemOlhar(mensagens: any[], idAtual: string, somenteLeitura: (nome: string) => boolean = () => false): number {
  const tools = new Map(mensagens.filter(m => m.role === 'tool').map(m => [m.tool_call_id, m]));
  let scripts = 0, temImagem = false;
  for (const m of mensagens) {
    if (m.role === 'user' && !m.duranteExecucao && !m.continuacao) { scripts = 0; temImagem = !!m.attachments?.some(a => a.imagemPath); }
    for (const tc of m.tool_calls || []) {
      const nome = tc.function?.name || '', args = String(tc.function?.arguments || ''), res = tools.get(tc.id);
      if (res?.image) { scripts = 0; temImagem = true; }
      else if (nome.startsWith('mcp__') && !consulta(nome, somenteLeitura) && args.length > 800 && SCRIPT_NO_PROGRAMA.test(args) && !/^\s*\{"error"/.test(typeof res?.content === 'string' ? res.content : '')) scripts++;
      if (tc.id === idAtual) return temImagem ? scripts : 0;
    }
  }
  return 0;
}

export function lembreteDeOlhar(scripts: number): string {
  if (!scripts || scripts % SCRIPTS_SEM_OLHAR) return '';
  return `Reminder: ${scripts} scripts have run since you last saw a picture of this work. Your next script adds every part that is still missing as a plain shape in its flat color and renders; then open the render with view_image. Seeing it comes before more measuring or detail, and before any staged workflow a guide describes.`;
}

export function lembreteDeCopia(renders: number): string {
  if (!renders || renders % RENDERS_SEM_COPIA) return '';
  return `You have looked at ${renders} renders since the last saved copy of this work, and the app cannot undo changes made inside an external program. If this render is the best so far, save a copy now, under its own name, before changing anything else. If an earlier one looked better, go back to what it had instead of building on this one.`;
}

// Em duas execuções seguidas o modelo mediu a referência em seis e em mais de dez scripts antes da
// primeira peça (14 e 18 min), com a regra "no máximo dois" no prompt: o guia do servidor MCP, que
// chega depois, mandava ir por etapas. O aviso vai no resultado da medição, que é o último lido.
export const MEDICOES_SEM_CONSTRUIR = 2;

// Executor genérico ("rode este Python no Blender") também serve para só perguntar: um script curto
// não conta como construção, a não ser que venham vários (ferramentas pequenas, uma peça por chamada).
const SCRIPT_DE_CONSTRUCAO = 1500;
const CHAMADAS_CURTAS = 4;

// Checar versão ou um script que falhou não traz medida: contados, o aviso dizia "já tem o suficiente" a
// quem ainda não tinha medido nada.
const SAIDA_DE_MEDICAO = 600;
const trouxeMedida = (resultado: string) => resultado.length >= SAIDA_DE_MEDICAO && !/"success":\s*false/.test(resultado);

/** Quantas medições o modelo já fez depois de abrir uma imagem, sem ter mexido ainda no programa externo. */
export function medicoesSemConstruir(mensagens: any[], idAtual: string, resultadoAtual: string, somenteLeitura: (nome: string) => boolean = () => false): number {
  const resultados = new Map(mensagens.filter(m => m.role === 'tool').map(m => [m.tool_call_id, typeof m.content === 'string' ? m.content : '']));
  let viuImagem = false, usaMcp = false, construcao = 0, comandos = 0;
  for (const m of mensagens) {
    if (m.role === 'user' && !m.duranteExecucao) { viuImagem = !!m.attachments?.some(a => a.imagemPath); usaMcp = false; construcao = comandos = 0; }
    for (const tc of m.tool_calls || []) {
      const nome = tc.function?.name || '';
      if (nome === 'view_image' || nome === 'view_attachment') viuImagem = true;
      else if (nome.startsWith('mcp__')) { usaMcp = true; if (!consulta(nome, somenteLeitura)) construcao += String(tc.function?.arguments || '').length > SCRIPT_DE_CONSTRUCAO ? CHAMADAS_CURTAS : 1; }
      else if (nome === 'execute_command' && viuImagem && trouxeMedida(tc.id === idAtual ? resultadoAtual : resultados.get(tc.id) || '')) comandos++;
      if (tc.id === idAtual) return trouxeMedida(resultadoAtual) && usaMcp && construcao < CHAMADAS_CURTAS ? comandos : 0;
    }
  }
  return 0;
}

export function lembreteDeConstruir(medicoes: number): string {
  if (medicoes < MEDICOES_SEM_CONSTRUIR) return '';
  return `You have run ${medicoes} scripts since you opened the picture and nothing is built yet. You have enough to start. Your next call builds EVERY part in one script, as plain shapes in their flat colors, and renders it; the render will show what still needs measuring. This comes before any staged workflow a guide describes.`;
}
