import test from 'node:test';
import assert from 'node:assert/strict';
import { imagensDaMensagem, janelaDeVisao, tetoDeImagens } from '../out/janela-visao.js';

const print = n => ({ role: 'tool', content: 'ok', image: { path: `shot-${n}.png` } });
const texto = s => ({ role: 'assistant', content: s });

// Simula um agente que tira um print por passo e devolve, por turno, quais prints vão como
// pixels — guardando a marca como o renderer guarda no chat.
function simula(passos, teto, manter) {
  const msgs = [];
  let desde = 0, fixa;
  const turnos = [];
  for (let n = 0; n < passos; n++) {
    msgs.push(texto(`passo ${n}`), print(n));
    const r = janelaDeVisao(msgs, desde, teto, manter, fixa);
    desde = r.desde; fixa = r.fixa;
    turnos.push([...r.indices].map(i => msgs[i].image.path));
  }
  return turnos;
}

// Um turno "quebra o cache" quando alguma imagem que ia no turno anterior deixou de ir:
// o prefixo mudou no meio da conversa.
const quebras = turnos => turnos.filter((t, i) => i > 0 && turnos[i - 1].some(p => !t.includes(p))).length;

test('imagens já enviadas continuam indo até a janela saltar', () => {
  const turnos = simula(20, 8, 2);
  // 20 prints, teto 8, mantém 2: salta no 9º e no 15º — 6 prints novos entre saltos.
  assert.equal(quebras(turnos), 2);
  for (const t of turnos) assert.ok(t.length >= 1 && t.length <= 9);
  // A primeira do pedido (a referência) fica junto das 2 mais recentes.
  assert.deepEqual(turnos[8], ['shot-0.png', 'shot-7.png', 'shot-8.png']);
});

test('o jeito antigo (sempre as 2 últimas) quebrava a cada print', () => {
  const turnos = simula(20, 2, 2);
  // Só o 3º print não quebra: a imagem que sairia é a primeira, que fica fixa.
  assert.equal(quebras(turnos), 17);
});

test('o print mais recente sempre vai', () => {
  for (const t of simula(30, 5, 2)) assert.ok(t.includes(t.at(-1)));
  const turnos = simula(30, 5, 2);
  turnos.forEach((t, n) => assert.ok(t.includes(`shot-${n}.png`)));
});

test('marca além do fim (histórico truncado) recomeça do zero', () => {
  const msgs = [texto('a'), print(0), texto('b'), print(1)];
  const r = janelaDeVisao(msgs, 50, 8, 2);
  assert.equal(r.desde, 0);
  assert.deepEqual([...r.indices], [1, 3]);
});

test('mensagem com várias imagens entra inteira ao saltar', () => {
  const anexo = { role: 'user', content: 'veja', attachments: [{ imagemPath: 'a.png' }, { imagemPath: 'b.png' }, { name: 'x.md' }] };
  assert.deepEqual(imagensDaMensagem(anexo), ['a.png', 'b.png']);
  const msgs = [print(0), print(1), print(2), anexo];
  const r = janelaDeVisao(msgs, 0, 3, 2);
  assert.deepEqual([...r.indices], [3]);
  assert.equal(r.desde, 3);
});

test('imagem só conta em ferramenta e anexo do usuário', () => {
  assert.deepEqual(imagensDaMensagem({ role: 'assistant', image: { path: 'x.png' } }), []);
  assert.deepEqual(imagensDaMensagem({ role: 'tool', content: 'sem imagem' }), []);
});

test('com os limites do app, 40 imagens cabem num contexto grande e poucas num pequeno', async () => {
  const c = await import('../out/constants.js');
  const o = { manter: c.MAX_VISION_IMAGES, maximo: c.VISAO_TETO_IMAGENS, fracao: c.VISAO_FRACAO_CONTEXTO, tokensPorImagem: c.TOKENS_POR_IMAGEM };
  assert.deepEqual([8192, 32768, 131072, 248144].map(n => tetoDeImagens(n, o)), [2, 5, 22, 40]);
});

test('teto acompanha o contexto, entre o mínimo e o máximo', () => {
  const o = { manter: 2, maximo: 8, fracao: 0.1, tokensPorImagem: 1000 };
  assert.equal(tetoDeImagens(8192, o), 2);
  assert.equal(tetoDeImagens(32768, o), 3);
  assert.equal(tetoDeImagens(65536, o), 6);
  assert.equal(tetoDeImagens(262144, o), 8);
});

test('o salto mantém a referência do pedido e não a troca até o salto seguinte', () => {
  const msgs = [{ role: 'user', content: 'antigo' }, print('velho'), { role: 'user', content: 'recrie' }, print('ref')];
  let desde = 0, fixa;
  const enviados = [];
  for (let n = 0; n < 16; n++) {
    msgs.push(texto(`passo ${n}`), print(n));
    const r = janelaDeVisao(msgs, desde, 8, 2, fixa);
    desde = r.desde; fixa = r.fixa;
    enviados.push([...r.indices].map(i => msgs[i].image.path));
  }
  assert.ok(enviados.every(t => t.includes('shot-ref.png')));
  assert.ok(!enviados.at(-1).includes('shot-velho.png'));
  assert.equal(fixa, 3);
  assert.ok(quebras(enviados) <= 3);
});

test('mensagem no meio da execução e "continuar" não trocam a referência', () => {
  const msgs = [{ role: 'user', content: 'recrie' }, print('ref'), print(1), { role: 'user', content: 'e aí?', duranteExecucao: true },
    print(2), { role: 'user', content: 'x', continuacao: true }, print(3), print(4)];
  const r = janelaDeVisao(msgs, 0, 3, 2);
  assert.equal(r.fixa, 1);
  assert.deepEqual([...r.indices], [1, 6, 7]);
});

test('referência fora do histórico é descartada', () => {
  assert.equal(janelaDeVisao([print(0), print(1)], 1, 8, 2, 40).fixa, undefined);
});
