import test from 'node:test';
import assert from 'node:assert/strict';
import { lembreteDeOlhar, referenciaDoRender, scriptsSemOlhar, lembreteDeConstruir, medicoesSemConstruir, lembreteDeCopia, rendersSemCopia, RENDERS_SEM_COPIA } from '../out/lembrete-copia.js';

let n = 0;
const chama = (nome, args, resultado = '{"success":true}') => {
  const id = `c${++n}`;
  return [{ role: 'assistant', tool_calls: [{ id, function: { name: nome, arguments: JSON.stringify(args) } }] }, { role: 'tool', tool_call_id: id, content: resultado }];
};
const edita = (code = 'bpy.ops.render.render(write_still=True)', r) => chama('mcp__blender__exec', { code }, r);
const olha = nome => chama('view_image', { filename: nome });
const conta = msgs => rendersSemCopia(msgs, msgs.at(-2).tool_calls[0].id);
const pedido = { role: 'user', content: 'recrie' };

test('conta os renders diferentes vistos depois de mexer no programa externo', () => {
  assert.equal(conta([pedido, ...olha('ref.png')]), 0);
  assert.equal(conta([pedido, ...olha('ref.png'), ...edita(), ...olha('1.png'), ...edita(), ...olha('2.png')]), 2);
  const consulta = [...chama('mcp__hf-blender__bl_get_skill', { name: 'x' }), ...chama('mcp__hf-blender__get_host_status', {})];
  assert.equal(conta([pedido, ...consulta, ...olha('1.png'), ...olha('2.png'), ...olha('3.png')]), 0);
  assert.equal(conta([pedido, ...edita(), ...olha('a/1.png'), ...olha('a\\1.png')]), 1);
  assert.equal(conta([pedido, ...edita(), ...olha('1.png'), ...edita(), ...olha('1.png'), ...edita(), ...olha('1.png')]), 3);
});

test('salvar uma cópia zera a contagem; renderizar e cópia que falhou não zeram', () => {
  const tres = [pedido, ...edita(), ...olha('1.png'), ...edita(), ...olha('2.png')];
  assert.equal(conta([...tres, ...edita('bpy.ops.wm.save_as_mainfile(filepath="b.blend", copy=True)'), ...olha('3.png')]), 1);
  assert.equal(conta([...tres, ...edita('bpy.ops.wm.save_as_mainfile(filepath="b.blend")', '{"error":"Traceback"}'), ...olha('3.png')]), 3);
  assert.equal(conta([...tres, ...edita('img.save("x.png")'), ...olha('3.png')]), 3);
});

test('pedido novo recomeça a contagem; mensagem durante a execução não', () => {
  const dois = [pedido, ...edita(), ...olha('1.png'), ...edita(), ...olha('2.png')];
  assert.equal(conta([...dois, { role: 'user', content: 'agora outro' }, ...edita(), ...olha('3.png')]), 1);
  assert.equal(conta([...dois, { role: 'user', content: 'e aí?', duranteExecucao: true }, ...olha('3.png')]), 3);
});

test('o aviso sai a cada três renders, e sem MCP nunca', () => {
  assert.equal(lembreteDeCopia(0), '');
  assert.equal(lembreteDeCopia(RENDERS_SEM_COPIA - 1), '');
  assert.match(lembreteDeCopia(RENDERS_SEM_COPIA), /3 renders/);
  assert.equal(lembreteDeCopia(RENDERS_SEM_COPIA + 1), '');
  assert.equal(conta([pedido, ...chama('execute_command', { command: 'python draw.py' }), ...olha('1.png'), ...olha('2.png'), ...olha('3.png')]), 0);
});

const mede = (r = JSON.stringify({ success: true, stdout: '1 2 3\n'.repeat(200) })) => chama('execute_command', { command: 'python mede.py' }, r);
const medicoes = msgs => medicoesSemConstruir(msgs, msgs.at(-2).tool_calls[0].id, msgs.at(-1).content);
const abre = [pedido, ...chama('mcp__blender__get_host_status', {}), ...olha('ref.png')];

test('avisa para construir a partir da segunda medição, até a primeira construção', () => {
  assert.equal(lembreteDeConstruir(medicoes([...abre, ...mede()])), '');
  assert.match(lembreteDeConstruir(medicoes([...abre, ...mede(), ...mede()])), /run 2 scripts/);
  assert.equal(medicoes([...abre, ...mede(), ...mede(), ...edita('result = bpy.app.version'), ...mede()]), 3);
  assert.equal(medicoes([...abre, ...mede(), ...mede(), ...edita('x'.repeat(2000)), ...mede()]), 0);
  assert.equal(medicoes([...abre, ...edita(), ...edita(), ...edita(), ...edita(), ...mede()]), 0);
});

test('checagem curta e script que falhou não contam como medição', () => {
  const curta = mede('{"success":true,"stdout":"12.3.0"}'), falhou = mede(JSON.stringify({ success: false, stderr: 'x'.repeat(900) }));
  assert.equal(medicoes([...abre, ...curta, ...falhou]), 0);
  assert.equal(medicoes([...abre, ...curta, ...falhou, ...mede()]), 1);
  assert.equal(medicoes([...abre, ...mede(), ...mede(), ...curta]), 0);
});

test('comando em tarefa sem imagem ou sem programa externo não recebe aviso', () => {
  assert.equal(medicoes([pedido, ...chama('mcp__blender__get_host_status', {}), ...mede(), ...mede(), ...mede()]), 0);
  assert.equal(medicoes([pedido, ...olha('tela.png'), ...mede(), ...mede(), ...mede()]), 0);
});

test('o render vem com a primeira imagem do pedido, e a própria referência não', () => {
  const abreCom = (nome, path) => { const [a, t] = olha(nome); return [a, { ...t, image: { path } }]; };
  const ref = msgs => referenciaDoRender(msgs, msgs.at(-2).tool_calls[0].id);
  const inicio = [pedido, ...abreCom('pasta/ref.png', 's/ref.png')];
  assert.equal(ref(inicio), null);
  assert.equal(ref([...inicio, ...abreCom('recorte.png', 's/recorte.png')]), null);
  assert.deepEqual(ref([...inicio, ...abreCom('recorte.png', 's/recorte.png'), ...edita(), ...olha('1.png')]), { path: 's/ref.png', nome: 'ref.png' });
  assert.equal(ref([...inicio, ...edita(), { role: 'user', content: 'outra coisa' }, ...edita(), ...olha('1.png')]), null);
  const anexo = { role: 'user', content: 'recrie', attachments: [{ name: 'a.png', imagemPath: 's/a.png' }] };
  assert.deepEqual(ref([anexo, ...edita(), ...olha('1.png')]), { path: 's/a.png', nome: 'a.png' });
});

test('três scripts longos sem ver nenhuma imagem pedem um render', () => {
  const anexo = { role: 'user', content: 'recrie', attachments: [{ name: 'a.png', imagemPath: 's/a.png' }] };
  const longo = r => edita('x'.repeat(1000), r), vistos = msgs => scriptsSemOlhar(msgs, msgs.at(-2).tool_calls[0].id);
  const ve = () => { const [a, t] = olha('1.png'); return [a, { ...t, image: { path: 's/1.png' } }]; };
  assert.equal(vistos([anexo, ...longo(), ...edita('curto'), ...longo('{"error":"Traceback"}'), ...longo()]), 2);
  assert.match(lembreteDeOlhar(vistos([anexo, ...longo(), ...longo(), ...longo()])), /^Reminder: 3 scripts/);
  assert.equal(vistos([anexo, ...longo(), ...longo(), ...ve(), ...longo()]), 1);
  assert.equal(vistos([pedido, ...longo(), ...longo(), ...longo()]), 0);
  assert.equal(vistos([anexo, ...[1, 2, 3].flatMap(() => chama('mcp__github__create_issue', { body: 'x'.repeat(1000) }))]), 0);
  assert.equal(lembreteDeOlhar(4), '');
});
