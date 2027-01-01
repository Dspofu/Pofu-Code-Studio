import test from 'node:test';
import assert from 'node:assert/strict';
import { bloqueiosRepetidos, encurtaChamadas, planoDePoda, podaRaciocinio, ARG_CABECA } from '../out/poda.js';

const aviso = m => JSON.stringify({ compacted: true, result_id: `history:${m.tool_call_id}` });
const chamada = (id, code) => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'mcp__blender__execute_blender_code', arguments: JSON.stringify({ code, user_prompt: 'carro' }) } }] });
const resultado = (id, texto = 'Code executed successfully') => ({ role: 'tool', tool_call_id: id, content: texto });
const opcoes = (o = {}) => ({ orcamento: 20000, alvo: 12000, manual: 0, auto: 0, manterRecentes: 2, cortaMin: 1024, saltoMin: 1000, aviso, ...o });

// Agente que escreve muito código e recebe resultados curtos, como o do MCP do Blender.
function conversa(passos, tamanhoCodigo = 3000) {
  const msgs = [{ role: 'user', content: 'monte o carro' }];
  for (let n = 0; n < passos; n++) msgs.push(chamada(`c${n}`, `# passo ${n}\n` + 'x = 1\n'.repeat(tamanhoCodigo / 6)), resultado(`c${n}`));
  return msgs;
}

test('chamada antiga encolhe em JSON válido, com o começo do código e os campos curtos intactos', () => {
  const [tc] = encurtaChamadas(chamada('a', '# corpo v27\n' + 'y'.repeat(5000)).tool_calls);
  const args = JSON.parse(tc.function.arguments);
  assert.equal(args.user_prompt, 'carro');
  assert.ok(args.code.startsWith('# corpo v27\n'));
  assert.match(args.code, /more characters of this old, already executed call omitted/);
  assert.ok(args.code.length < ARG_CABECA + 120);
  assert.equal(tc.id, 'a');
  assert.equal(encurtaChamadas(chamada('b', 'curto').tool_calls), null);
  assert.equal(encurtaChamadas([{ id: 'q', function: { name: 'x', arguments: '{quebrado' + 'z'.repeat(900) } }]), null);
});

test('o código escrito nas chamadas é podado quando ele é o que enche o histórico', () => {
  const msgs = conversa(20);
  const { subs } = planoDePoda(msgs, opcoes());
  const chamadasPodadas = [...subs.entries()].filter(([i]) => msgs[i].role === 'assistant');
  assert.ok(chamadasPodadas.length > 0);
  const total = msgs.reduce((n, m, i) => {
    const s = subs.get(i);
    const tc = Array.isArray(s) ? s : m.tool_calls;
    return n + (typeof s === 'string' ? s.length : (m.content || '').length) + (tc || []).reduce((a, t) => a + t.function.arguments.length, 0);
  }, 0);
  assert.ok(total <= 20000, `histórico de ${total} caracteres`);
});

test('os resultados recentes e as chamadas que os pediram ficam inteiros', () => {
  const msgs = conversa(20);
  const { subs } = planoDePoda(msgs, opcoes());
  for (let i = msgs.length - 4; i < msgs.length; i++) assert.equal(subs.has(i), false, `mensagem ${i}`);
});

// A cada turno chega uma chamada e um resultado; a marca vem do turno anterior, como no chat.
function turnos(msgs, de, o) {
  let auto = 0;
  const planos = [];
  for (let k = de; k <= msgs.length; k += 2) {
    const r = planoDePoda(msgs.slice(0, k), { ...o, auto });
    auto = r.auto;
    planos.push(r);
  }
  return planos;
}
const mudouAntesDe = (a, b, fim) => {
  for (let i = 0; i < fim; i++) if (JSON.stringify(a.subs.get(i)) !== JSON.stringify(b.subs.get(i))) return true;
  return false;
};

const quebrasDe = (msgs, de, o) => {
  const planos = turnos(msgs, de, o);
  let quebras = 0;
  for (let t = 1; t < planos.length; t++) if (mudouAntesDe(planos[t - 1], planos[t], de + 2 * (t - 1))) quebras++;
  return { quebras, turnos: planos.length };
};

test('a marca anda em saltos: entre um salto e outro o que já foi enviado não muda', () => {
  const { quebras, turnos: n } = quebrasDe(conversa(80), 21, opcoes({ orcamento: 60000, alvo: 36000, saltoMin: 3000 }));
  assert.ok(quebras <= n / 4, `${quebras} quebras em ${n} turnos`);
});

test('piso que não cabe nem podando não faz a marca andar um pouquinho a cada turno', () => {
  // Uma mensagem do usuário maior que o orçamento: nenhuma poda resolve, e encurtar um
  // resultado de 300 caracteres por turno só quebraria o cache.
  const msgs = [{ role: 'user', content: 'z'.repeat(30000) }];
  for (let n = 0; n < 40; n++) msgs.push({ role: 'assistant', content: null, tool_calls: [{ id: `r${n}`, function: { name: 'look', arguments: '{}' } }] }, resultado(`r${n}`, 'y'.repeat(300)));
  const semSalto = quebrasDe(msgs, 11, opcoes({ saltoMin: 0 }));
  const comSalto = quebrasDe(msgs, 11, opcoes({ saltoMin: 1000 }));
  assert.ok(semSalto.quebras >= semSalto.turnos - 2, `sem salto mínimo: ${semSalto.quebras}`);
  assert.ok(comSalto.quebras <= comSalto.turnos / 3, `${comSalto.quebras} quebras em ${comSalto.turnos} turnos`);
});

test('marca manual encurta tudo antes dela, chamadas incluídas', () => {
  const msgs = conversa(10);
  const { subs } = planoDePoda(msgs, opcoes({ orcamento: 1e9, alvo: 1e9, manual: 9 }));
  assert.ok(Array.isArray(subs.get(1)));
  assert.equal(typeof subs.get(2), 'string');
  assert.equal(subs.has(9), false);
});

test('de cada sequência de chamadas bloqueadas por looping fica só a primeira, com o resultado', () => {
  const bloq = id => ({ role: 'tool', tool_call_id: id, content: '{"error":"Loop detected: this exact edit_file call already returned the same result 2 times in a row"}' });
  const chama = id => ({ role: 'assistant', content: null, tool_calls: [{ id, function: { name: 'edit_file', arguments: '{}' } }] });
  const msgs = [
    { role: 'user', content: 'faz' },
    chama('a'), resultado('a'),
    chama('b'), bloq('b'), chama('c'), bloq('c'), chama('d'), bloq('d'),
    chama('e'), resultado('e'),
    chama('f'), bloq('f'), chama('g'), bloq('g')
  ];
  assert.deepEqual([...bloqueiosRepetidos(msgs)].sort((x, y) => x - y), [5, 6, 7, 8, 13, 14]);
  // Chamada com texto do assistente não some: o texto é conversa, não repetição.
  const comTexto = [chama('x'), bloq('x'), { ...chama('y'), content: 'vou tentar outra coisa' }, bloq('y')];
  assert.equal(bloqueiosRepetidos(comTexto).size, 0);
});

test('raciocínio antigo sai de uma vez até o alvo; o recente fica', () => {
  const msgs = [10, 10, 10, 10].map(n => ({ role: 'assistant', reasoning_content: 'x'.repeat(n) }));
  assert.equal(podaRaciocinio(msgs, 40, 20), 40);
  assert.ok(msgs.every(m => m.reasoning_content));
  assert.equal(podaRaciocinio(msgs, 39, 20), 20);
  assert.deepEqual(msgs.map(m => !!m.reasoning_content), [false, false, true, true]);
});
