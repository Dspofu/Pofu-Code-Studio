import test from 'node:test';
import assert from 'node:assert/strict';
import { imagensDaMensagem, janelaDeVisao, tetoDeImagens } from '../out/janela-visao.js';

const print = n => ({ role: 'tool', content: 'ok', image: { path: `shot-${n}.png` } });
const texto = s => ({ role: 'assistant', content: s });

// Simula um agente que tira um print por passo e devolve, por turno, quais prints vão como
// pixels — guardando a marca como o renderer guarda no chat.
function simula(passos, teto, manter) {
  const msgs = [];
  let desde = 0;
  const turnos = [];
  for (let n = 0; n < passos; n++) {
    msgs.push(texto(`passo ${n}`), print(n));
    const r = janelaDeVisao(msgs, desde, teto, manter);
    desde = r.desde;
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
  for (const t of turnos) assert.ok(t.length >= 1 && t.length <= 8);
  assert.deepEqual(turnos[8], ['shot-7.png', 'shot-8.png']);
});

test('o jeito antigo (sempre as 2 últimas) quebrava a cada print', () => {
  const turnos = simula(20, 2, 2);
  assert.equal(quebras(turnos), 18);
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

test('teto acompanha o contexto, entre o mínimo e o máximo', () => {
  const o = { manter: 2, maximo: 8, fracao: 0.1, tokensPorImagem: 1000 };
  assert.equal(tetoDeImagens(8192, o), 2);
  assert.equal(tetoDeImagens(32768, o), 3);
  assert.equal(tetoDeImagens(65536, o), 6);
  assert.equal(tetoDeImagens(262144, o), 8);
});
