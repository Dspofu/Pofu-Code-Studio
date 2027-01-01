import test from 'node:test';
import assert from 'node:assert/strict';
import { descricaoDoCarregador, desembrulhaArgs, resolveCarga, respostaDaCarga, MAX_CARGA_POR_CONSULTA } from '../out/mcp-adiadas.js';

const f = (server, tool, description) => ({ nome: `mcp__${server}__${tool}`, server, tool, description });
const adiadas = [
  f('higgsfield', 'balance', 'Returns the credit balance of the account. Free.'),
  f('higgsfield', 'generate_3d', 'Generates a 3D model from text. Spends credits.'),
  f('higgsfield', 'scene_builder_3d_create_project', 'Creates a hosted 3D Jutsu project.'),
  f('higgsfield', 'get_preset_instructions', 'Loads the instructions of a preset.'),
  f('blender', 'render', 'Renders the active scene.')
];

test('índice escreve o prefixo uma vez por servidor', () => {
  const d = descricaoDoCarregador(adiadas);
  assert.match(d, /higgsfield \(full name = mcp__higgsfield__<name>\): balance, generate_3d, scene_builder_3d_create_project, get_preset_instructions/);
  assert.match(d, /blender \(full name = mcp__blender__<name>\): render/);
  assert.equal((d.match(/mcp__higgsfield__/g) || []).length, 1);
});

test('carrega por nome completo, curto e sem diferenciar maiúsculas', () => {
  const r = resolveCarga({ names: ['mcp__higgsfield__balance', 'GENERATE_3D'] }, adiadas);
  assert.deepEqual(r.carregar.map(x => x.tool), ['balance', 'generate_3d']);
  assert.deepEqual(r.naoAchadas, []);
});

test('nome inexistente vira busca por palavra-chave', () => {
  const r = resolveCarga({ names: ['create_3d_project'] }, adiadas);
  assert.deepEqual(r.naoAchadas, ['create_3d_project']);
  assert.equal(r.carregar[0].tool, 'scene_builder_3d_create_project');
});

test('consulta pontua nome acima da descrição e respeita o teto', () => {
  const r = resolveCarga({ query: 'credit balance' }, adiadas);
  assert.equal(r.carregar[0].tool, 'balance');
  const muitas = Array.from({ length: 30 }, (_, i) => f('s', `render_${i}`, 'Renders things.'));
  assert.equal(resolveCarga({ query: 'render' }, muitas).carregar.length, MAX_CARGA_POR_CONSULTA);
});

test('names como string separada por vírgula também vale', () => {
  assert.deepEqual(resolveCarga({ names: 'balance, render' }, adiadas).carregar.map(x => x.tool), ['balance', 'render']);
});

test('resposta lista o carregado e o erro diz o que fazer', () => {
  const ok = respostaDaCarga([adiadas[0]], [], new Set(['mcp__higgsfield__balance']));
  assert.match(ok, /^Loaded 1 MCP tool/);
  assert.match(ok, /- mcp__higgsfield__balance \(already loaded\): Returns the credit balance of the account\./);
  const erro = JSON.parse(respostaDaCarga([], ['xyz'], new Set()));
  assert.match(erro.error, /xyz/);
  assert.ok(erro.hint);
});

test('argumentos embrulhados num campo fora do schema são desembrulhados', () => {
  const schema = { type: 'object', properties: { preset: { type: 'string' } } };
  assert.deepEqual(desembrulhaArgs({ prompt: { preset: '/3d-jutsu' } }, schema), { args: { preset: '/3d-jutsu' }, campo: 'prompt' });
  // Campo que o schema tem, objeto com chave estranha, ou mais de uma chave: fica como veio.
  const comObjeto = { type: 'object', properties: { options: { type: 'object' }, preset: {} } };
  assert.equal(desembrulhaArgs({ options: { preset: 'x' } }, comObjeto).campo, null);
  assert.equal(desembrulhaArgs({ prompt: { outro: 1 } }, schema).campo, null);
  assert.equal(desembrulhaArgs({ prompt: { preset: 'x' }, preset: 'y' }, schema).campo, null);
  assert.equal(desembrulhaArgs({ prompt: { preset: 'x' } }, { type: 'object' }).campo, null);
});

test('busca por ferramenta que já está no payload aponta para ela e não carrega as de outro servidor', () => {
  const longe = [
    f('higgsfield', 'generate_image_batch', 'Submit 1-12 independent image generations in parallel.'),
    f('higgsfield', 'generate_video_batch', 'Submit 1-12 independent video generations in parallel.'),
    f('higgsfield', 'project_camera_media', 'Save a confirmed camera recording or shot to its project.'),
    f('higgsfield', 'scene_builder_3d_query_python', 'Inspect the latest settled Blender scene without committing changes.')
  ];
  const diretas = [
    f('higgsfield-blender', 'bl_render', 'Renders the active scene to an image.'),
    f('higgsfield-blender', 'bl_screenshot', 'Captures the Blender viewport.'),
    f('higgsfield-blender', 'bl_set_material', 'Sets a Principled material.')
  ];
  const r = resolveCarga({ query: 'blender render screenshot blockout checkpoint batch primitive material camera validate' }, longe, diretas);
  assert.deepEqual(r.carregar, []);
  assert.deepEqual(r.jaDisponiveis.map(x => x.tool).sort(), ['bl_render', 'bl_screenshot', 'bl_set_material']);
  const texto = respostaDaCarga(r.carregar, r.naoAchadas, new Set(), r.jaDisponiveis);
  assert.match(texto, /^Already in your tool list.*mcp__higgsfield-blender__bl_render/);
  assert.doesNotMatch(texto, /Loaded|error/);
});

test('ferramenta direta pedida pelo nome não vira busca nem erro', () => {
  const r = resolveCarga({ names: ['bl_render'] }, adiadas, [f('higgsfield-blender', 'bl_render', 'Renders the active scene.')]);
  assert.deepEqual(r.carregar, []);
  assert.deepEqual(r.jaDisponiveis.map(x => x.tool), ['bl_render']);
  assert.deepEqual(r.naoAchadas, []);
});

test('nome do servidor na consulta desempata e o resultado fraco fica de fora', () => {
  const r = resolveCarga({ query: 'blender render' }, [...adiadas, f('higgsfield', 'render_timeline', 'Renders clips.')]);
  assert.equal(r.carregar[0].nome, 'mcp__blender__render');
  assert.ok(!r.carregar.some(x => x.tool === 'balance'));
});

test('servidor citado que já está inteiro no payload responde com todas as ferramentas dele', () => {
  const diretas = [
    f('higgsfield-blender', 'bl_get_scene_summary', 'Return a compact summary of the active scene and its render engine.'),
    f('higgsfield-blender', 'bl_execute', 'Run arbitrary Python inside the connected Blender.')
  ];
  const r = resolveCarga({ query: 'blender scene render checkpoint material' }, adiadas.filter(x => x.server !== 'blender'), diretas);
  assert.deepEqual(r.carregar, []);
  assert.deepEqual(r.jaDisponiveis.map(x => x.tool).sort(), ['bl_execute', 'bl_get_scene_summary']);
  assert.match(respostaDaCarga(r.carregar, r.naoAchadas, new Set(), r.jaDisponiveis, r.servidorInteiro), /bl_execute.*no other tools here/);
  // Servidor citado que ainda tem ferramenta para carregar não pode dizer que acabou.
  assert.equal(resolveCarga({ query: 'blender render' }, adiadas, diretas).servidorInteiro, false);
});
