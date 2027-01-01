// Poda do histórico ENVIADO ao modelo (o salvo continua íntegro). Puro, para medir e testar
// em Node; o renderer calcula o orçamento e aplica o plano no payload.
//
// Duas coisas que só apareceram numa conversa real de 625 mensagens montando um carro pelo MCP
// do Blender:
// 1. O código que o modelo ESCREVE nas chamadas era intocável, e ali ele era 82% do histórico
//    (366 mil caracteres de Python em `execute_blender_code`, contra 78 mil de resultados). Só
//    os resultados podiam encolher, então a poda nunca chegava ao alvo: o prompt passou de 174
//    mil tokens e a conversa ia estourar o contexto. Agora a chamada antiga também encolhe.
// 2. Sem chegar ao alvo, a marca andava a cada turno até a borda dos recentes, encurtando um
//    resultado de 200 caracteres uns 12 passos atrás. Num modelo híbrido (o Qwen do
//    pofuserver) mudar qualquer coisa antes do último turno reprocessa a conversa INTEIRA: 0%
//    de cache em quase toda requisição, 89 s até o primeiro token. Por isso a marca só anda
//    quando o salto libera pelo menos `saltoMin` — ou quando é isso que faz caber.

export type ChamadaPoda = { id?: string; type?: string; function?: { name?: string; arguments?: string } };
export type MsgPoda = {
  role: string;
  content?: unknown;
  attachments?: { content?: string }[] | null;
  tool_calls?: ChamadaPoda[] | null;
  tool_call_id?: string;
};

export type OpcoesPoda = {
  orcamento: number;      // caracteres que o histórico pode ocupar
  alvo: number;           // até onde descer quando a poda dispara (fração do orçamento)
  manual: number;         // marca do botão "Compactar"
  auto: number;           // marca automática salva no chat
  manterRecentes: number; // resultados recentes que nunca viram aviso
  cortaMin: number;       // abaixo disto um resultado recente não é cortado
  saltoMin: number;       // ganho mínimo para a marca andar sem que isso faça caber
  aviso: (m: MsgPoda) => string;
};

export type PlanoPoda = {
  // Índice → conteúdo novo (mensagem `tool`) ou chamadas encurtadas (mensagem `assistant`).
  subs: Map<number, string | ChamadaPoda[]>;
  auto: number;
};

// Texto de argumento maior que isto encolhe numa chamada antiga. O começo fica: costuma ser o
// comentário ou a primeira linha, que dizem o que a chamada fez.
export const ARG_LONGO = 600;
export const ARG_CABECA = 240;

function encurtaValor(v: unknown): unknown {
  if (typeof v === 'string') {
    if (v.length <= ARG_LONGO) return v;
    return `${v.slice(0, ARG_CABECA)}\n… [${v.length - ARG_CABECA} more characters of this old, already executed call omitted to save context]`;
  }
  if (Array.isArray(v)) return v.map(encurtaValor);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encurtaValor(x)]));
  return v;
}

// Chamadas com os argumentos longos encurtados, sempre em JSON válido (o template do servidor
// faz o parse); null quando nada muda. Argumento que já não era JSON fica para o
// sanitizeToolCalls do renderer.
export function encurtaChamadas(chamadas: ChamadaPoda[]): ChamadaPoda[] | null {
  let mudou = false;
  const novas = chamadas.map(tc => {
    const args = tc?.function?.arguments || '';
    if (args.length <= ARG_LONGO) return tc;
    let obj: unknown;
    try { obj = JSON.parse(args); } catch { return tc; }
    const curto = JSON.stringify(encurtaValor(obj));
    if (curto.length >= args.length) return tc;
    mudou = true;
    return { ...tc, function: { ...tc.function, arguments: curto } };
  });
  return mudou ? novas : null;
}

// Peso da mensagem no corpo da requisição: os argumentos do tool_call e a estrutura do JSON
// também ocupam contexto, e contar só o content fazia a poda parar cedo demais.
export function tamanhoMsg(m: MsgPoda, chamadas: ChamadaPoda[] | null | undefined = m.tool_calls): number {
  let n = 80;
  if (typeof m.content === 'string') n += m.content.length;
  for (const a of (m.attachments || [])) n += (a?.content || '').length + 60;
  for (const tc of (chamadas || [])) {
    const f = tc?.function || {};
    n += 70 + (f.arguments || '').length + (f.name || '').length;
  }
  return n;
}

export function planoDePoda(messages: MsgPoda[], o: OpcoesPoda): PlanoPoda {
  let total = 0;
  for (const m of messages) total += tamanhoMsg(m);
  const subs = new Map<number, string | ChamadaPoda[]>();

  const encurta = (i: number) => {
    const m = messages[i];
    if (subs.has(i)) return false;
    if (m.role === 'tool') {
      const aviso = o.aviso(m);
      const ganho = tamanhoMsg(m) - aviso.length;
      if (ganho <= 0) return false;
      total -= ganho;
      subs.set(i, aviso);
      return true;
    }
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
      const curtas = encurtaChamadas(m.tool_calls);
      if (!curtas) return false;
      total -= tamanhoMsg(m) - tamanhoMsg(m, curtas);
      subs.set(i, curtas);
      return true;
    }
    return false;
  };

  // Os últimos resultados nunca viram aviso — sem eles o agente repete as chamadas em looping
  // —, e as chamadas que os pediram também ficam inteiras: o modelo precisa ver o código que
  // acabou de rodar para corrigir o erro dele. `limite` é a mensagem do assistente que pediu o
  // resultado recente mais antigo.
  const recentes: number[] = [];
  for (let i = messages.length - 1; i >= 0 && recentes.length < o.manterRecentes; i--) {
    if (messages[i].role === 'tool') recentes.push(i);
  }
  let limite = recentes.length ? Math.min(...recentes) : messages.length;
  while (limite > 0 && messages[limite - 1].role === 'tool') limite--;
  if (limite > 0 && messages[limite - 1].role === 'assistant' && messages[limite - 1].tool_calls?.length) limite--;

  // Tudo antes das marcas vai encurtado, caiba ou não: é o que mantém o prefixo igual entre
  // um turno e o outro. O `limite` protege os recentes até de uma marca velha.
  const auto = Math.min(o.auto, limite);
  let marca = Math.max(o.manual, auto);
  for (let i = 0; i < Math.min(marca, messages.length); i++) encurta(i);
  if (total <= o.orcamento) return { subs, auto };

  // A marca avança do mais antigo para o mais novo, de uma vez até o alvo.
  const antes = { total, marca, chaves: new Set(subs.keys()) };
  for (let i = marca; i < limite && total > o.alvo; i++) {
    if (encurta(i)) marca = i + 1;
  }
  if (total > o.orcamento && antes.total - total < o.saltoMin) {
    // Salto que não faz caber e quase nada libera: só quebraria o cache.
    for (const k of [...subs.keys()]) if (!antes.chaves.has(k)) subs.delete(k);
    total = antes.total;
    marca = antes.marca;
  }
  const novaAuto = Math.min(Math.max(auto, marca), limite);
  if (total <= o.orcamento) return { subs, auto: novaAuto };

  // Ainda não coube: corta os resultados recentes grandes, do mais antigo para o mais novo. O
  // original continua no histórico e volta pelo read_tool_result.
  for (const i of [...recentes].reverse()) {
    if (total <= o.orcamento) break;
    const c = messages[i].content;
    if (typeof c !== 'string' || c.length <= o.cortaMin) continue;
    const aviso = o.aviso(messages[i]);
    subs.set(i, aviso);
    total -= c.length - aviso.length;
  }
  return { subs, auto: novaAuto };
}

const bloqueado = (m: MsgPoda | undefined) => !!m && m.role === 'tool' && typeof m.content === 'string' && m.content.startsWith('{"error":"Loop detected');

// Índices que saem do payload: de cada sequência de respostas bloqueadas pela trava de
// looping, fica só a primeira (chamada + resultado). O resto é a mesma chamada e o mesmo
// "Loop detected" repetidos — numa conversa real, 460 pares, mais de 100 mil tokens que só
// reforçavam o atrator: o modelo via a mesma resposta 460 vezes e gerava a 461ª. Tirar o par
// inteiro mantém cada tool_call com o seu resultado; e como a PRIMEIRA fica, o prefixo já
// enviado não muda quando chega mais uma bloqueada.
export function bloqueiosRepetidos(messages: MsgPoda[]): Set<number> {
  const fora = new Set<number>();
  let emSequencia = false;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant' || !m.tool_calls?.length) {
      if (m.role !== 'tool') emSequencia = false;
      continue;
    }
    const n = m.tool_calls.length;
    const resultados = messages.slice(i + 1, i + 1 + n);
    const todoBloqueado = resultados.length === n && resultados.every(bloqueado)
      && !(typeof m.content === 'string' && m.content.trim());
    if (!todoBloqueado) { emSequencia = false; continue; }
    if (emSequencia) for (let k = i; k <= i + n; k++) fora.add(k);
    emSequencia = true;
    i += n;
  }
  return fora;
}

// O raciocínio das etapas anteriores volta ao modelo. Sem ele, cada passo começava sem saber o que o
// anterior decidiu: montando um personagem em 3D, o modelo refez as mesmas nadadeiras cinco vezes, cada
// uma com outra forma. O teto existe porque um passo sozinho pode pensar 30 mil tokens; quando passa,
// os mais antigos saem de uma vez até o alvo (saltos raros, pelo cache de prefixo) e são apagados da
// própria mensagem, então não há marca para manter em dia.
export function podaRaciocinio(messages: { reasoning_content?: string }[], teto: number, alvo: number): number {
  let total = messages.reduce((n, m) => n + (m.reasoning_content || '').length, 0);
  if (total <= teto) return total;
  for (const m of messages) {
    if (total <= alvo) break;
    if (!m.reasoning_content) continue;
    total -= m.reasoning_content.length;
    delete m.reasoning_content;
  }
  return total;
}
