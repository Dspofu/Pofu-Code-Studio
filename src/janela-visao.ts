// Quais mensagens levam os PIXELS das suas imagens ao modelo. Cada imagem custa centenas a
// milhares de tokens de visão, então nem todas voltam — mas QUAIS voltam precisa ser estável
// de um turno para o outro. A versão anterior mandava sempre as 2 mais recentes: a cada
// print novo (capture_page, capture_screen, imagem de resultado MCP), a imagem mais antiga
// sumia do MEIO da conversa, o prefixo mudava ali e o servidor reprocessava tudo depois dela.
// Num modelo híbrido (Qwen3.5/Qwen4 no airun ou no llama.cpp) é pior: o estado recorrente só
// volta até o último turno, então qualquer mudança lá atrás reprocessa a conversa INTEIRA —
// visto num agente usando um MCP que devolve imagem de referência a cada passo.
//
// Mesma ideia da poda de resultados (`podaAutoAte`): uma marca (`chat.visaoDesde`) diz a
// partir de qual mensagem as imagens vão. Ela só anda quando as imagens depois dela passam do
// teto, e aí anda de uma vez, até sobrarem as `manter` mais recentes. Entre um salto e outro
// as imagens já enviadas continuam iguais e o cache do servidor vale.
//
// O salto também levava embora a imagem de REFERÊNCIA: numa recriação em 3D a partir de um
// desenho, depois de oito renders o modelo seguia comparando com um original que não via mais.
// Por isso o salto guarda (`fixa`) a primeira imagem do pedido atual, além das mais recentes.

type ComImagem = {
  role?: string;
  duranteExecucao?: boolean;
  continuacao?: boolean;
  image?: { path?: string } | null;
  attachments?: { imagemPath?: string }[] | null;
};

// Caminhos das imagens que uma mensagem carrega: print de ferramenta (capture_page,
// capture_screen, view_image, imagem de resultado MCP) ou imagem que o usuário anexou.
// As duas custam o mesmo orçamento de visão, então dividem o mesmo teto.
export function imagensDaMensagem(m: ComImagem): string[] {
  if (m.role === 'tool' && m.image && m.image.path) return [m.image.path];
  if (m.role === 'user' && m.attachments) return m.attachments.filter(a => a && a.imagemPath).map(a => a.imagemPath as string);
  return [];
}

// Quantas imagens a janela pode juntar antes de saltar: uma fração do contexto, nunca menos
// que `manter` (o mínimo de sempre) nem mais que `maximo`.
export function tetoDeImagens(ctxTokens: number, opcoes: { manter: number; maximo: number; fracao: number; tokensPorImagem: number }): number {
  const cabem = Math.floor((ctxTokens * opcoes.fracao) / opcoes.tokensPorImagem);
  return Math.max(opcoes.manter, Math.min(opcoes.maximo, cabem));
}

function primeiraDoPedido(messages: ComImagem[]): number {
  let pedido = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user' && !m.duranteExecucao && !m.continuacao) { pedido = i; break; }
  }
  for (let i = pedido; i < messages.length; i++) if (imagensDaMensagem(messages[i]).length) return i;
  return -1;
}

// Índices das mensagens cujas imagens vão ao modelo e as marcas novas (grave-as no chat). A
// `fixa` só é escolhida no salto: trocá-la entre um salto e outro mudaria o prefixo à toa.
// `desde` além do fim vem de histórico truncado sem levar a marca junto: recomeça do zero.
export function janelaDeVisao(messages: ComImagem[], desde: number, teto: number, manter: number, fixaAtual?: number): { indices: Set<number>; desde: number; fixa?: number } {
  let marca = desde > 0 && desde <= messages.length ? desde : 0;
  let fixa = marca > 0 && fixaAtual >= 0 && fixaAtual < marca ? fixaAtual : undefined;
  let total = 0;
  for (let i = marca; i < messages.length; i++) total += imagensDaMensagem(messages[i]).length;
  if (total > teto) {
    // Salta até sobrarem as `manter` mais recentes (uma mensagem com várias vai inteira).
    let juntas = 0;
    let i = messages.length - 1;
    for (; i >= marca && juntas < manter; i--) juntas += imagensDaMensagem(messages[i]).length;
    marca = i + 1;
    const primeira = primeiraDoPedido(messages);
    fixa = primeira >= 0 && primeira < marca ? primeira : undefined;
  }
  const indices = new Set<number>();
  if (fixa !== undefined && imagensDaMensagem(messages[fixa]).length) indices.add(fixa);
  for (let i = marca; i < messages.length; i++) if (imagensDaMensagem(messages[i]).length) indices.add(i);
  return { indices, desde: marca, fixa };
}
