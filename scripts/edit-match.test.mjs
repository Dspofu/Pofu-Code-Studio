import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, applyEdits, reindent, vezesJaAplicada } from '../out/edit-match.js';

test('exato continua o primeiro caminho, com $& literal', () => {
  const r = applyEdit('const a = 1;\n', 'a = 1', 'a = "$&$1$$"');
  assert.equal(r.ok, true); assert.equal(r.strategy, 'exact');
  assert.equal(r.content, 'const a = "$&$1$$";\n');
});

test('CRLF: trecho em LF casa e o texto novo entra em CRLF', () => {
  const r = applyEdit('a\r\nb\r\nc\r\n', 'a\nb', 'x\ny');
  assert.equal(r.strategy, 'crlf');
  assert.equal(r.content, 'x\r\ny\r\nc\r\n');
});

test('indentação diferente casa e o novo bloco herda o recuo do arquivo', () => {
  const file = 'def f():\n    if x:\n        return 1\n    return 2\n';
  const r = applyEdit(file, 'if x:\n    return 1', 'if x:\n    log()\n    return 1');
  assert.equal(r.ok, true); assert.equal(r.strategy, 'trimmed');
  assert.equal(r.content, 'def f():\n    if x:\n        log()\n        return 1\n    return 2\n');
});

test('espaço no fim da linha e tabs misturados não impedem o casamento', () => {
  const r = applyEdit('\tfoo(a,  b);   \n\tbar();\n', 'foo(a, b);\nbar();', 'foo(a, b);\nbaz();');
  assert.equal(r.ok, true); assert.equal(r.strategy, 'whitespace');
  assert.equal(r.content, '\tfoo(a, b);\n\tbaz();\n');
});

test('aspas tipográficas do modelo casam com aspas retas do arquivo', () => {
  const r = applyEdit('msg = "it\'s ok"\nnext()\n', 'msg = \u201cit\u2019s ok\u201d\nnext()', 'msg = "fine"\nnext()');
  assert.equal(r.ok, true); assert.equal(r.strategy, 'unicode');
  assert.equal(r.content, 'msg = "fine"\nnext()\n');
});

test('\\n literal de argumento serializado duas vezes', () => {
  const r = applyEdit('one\ntwo\nthree', 'one\\ntwo', 'uno\\ndos');
  assert.equal(r.strategy, 'escaped'); assert.equal(r.content, 'uno\ndos\nthree');
});

test('ambíguo devolve as linhas e não escreve', () => {
  const r = applyEdit('x();\ny();\nx();\n', 'x();', 'z();');
  assert.equal(r.ok, false); assert.equal(r.kind, 'ambiguous'); assert.deepEqual(r.lines, [1, 3]);
});

test('replace_all exige texto exato quando há mais de um casamento', () => {
  assert.equal(applyEdit('x();\nx();\n', 'x();', 'z();', true).content, 'z();\nz();\n');
  const r = applyEdit('  x();\n    x();\n', 'x(); ', 'z();', true);
  assert.equal(r.ok, false); assert.equal(r.kind, 'ambiguous_fuzzy');
});

test('sem casamento nem por espaço: not_found (diagnóstico fica com editDiagnostics)', () => {
  const r = applyEdit('alpha\nbeta\n', 'alpha\ngamma', 'x');
  assert.equal(r.ok, false); assert.equal(r.kind, 'not_found');
});

test('trecho vazio, só espaço ou idêntico são recusados', () => {
  assert.equal(applyEdit('a', '', 'b').kind, 'empty');
  assert.equal(applyEdit('a', '   ', 'b').kind, 'empty');
  assert.equal(applyEdit('a', 'a', 'a').kind, 'identical');
});

test('old_text terminado em quebra consome a quebra também', () => {
  const r = applyEdit('  a\n  b\nc\n', 'a\nb\n', '');
  assert.equal(r.ok, true); assert.equal(r.content, 'c\n');
});

test('várias edições são atômicas e enxergam a anterior', () => {
  const ok = applyEdits('a\nb\nc\n', [{ old_text: 'a', new_text: 'A' }, { old_text: 'A\nb', new_text: 'A\nB' }]);
  assert.equal(ok.ok, true); assert.equal(ok.content, 'A\nB\nc\n');
  assert.deepEqual(ok.applied.map(e => e.line), [1, 1]);
  const falha = applyEdits('a\nb\n', [{ old_text: 'a', new_text: 'A' }, { old_text: 'nope', new_text: 'x' }]);
  assert.equal(falha.ok, false); assert.equal(falha.index, 1); assert.equal(falha.failure.kind, 'not_found');
});

test('reindent preserva o aninhamento relativo', () => {
  assert.equal(reindent('    if a:', 'if a:', 'if a:\n  b()\nc()'), '    if a:\n      b()\n    c()');
});

test('new_text igual ao old_text sem a quebra do fim é recusado, sem gravar', () => {
  const arquivo = 'a\n  for (x) {\n    f(x);\n  }\n  depois();\n';
  const bloco = '  for (x) {\n    f(x);\n  }\n';
  assert.deepEqual(applyEdit(arquivo, bloco, bloco.trimEnd()), { ok: false, kind: 'trailing_only' });
  assert.deepEqual(applyEdit(arquivo, bloco + '  ', bloco), { ok: false, kind: 'trailing_only' });
  // Indentação mudada no meio é legítima: grava, mas avisa que só espaço mudou.
  const r = applyEdit(arquivo, '    f(x);', '      f(x);');
  assert.equal(r.ok, true); assert.equal(r.soEspaco, true);
  const real = applyEdit(arquivo, '    f(x);', '    g(x);');
  assert.equal(real.ok, true); assert.equal(real.soEspaco, undefined);
});

test('lote marca as edições que só mexem em espaço', () => {
  const r = applyEdits('a\nb\nc\n', [{ old_text: 'a', new_text: 'A' }, { old_text: 'b', new_text: ' b' }]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.applied.map(a => !!a.soEspaco), [false, true]);
});

test('conta as vezes que a mesma edição já foi aplicada com sucesso no histórico', () => {
  const args = { filename: 'jogo/index.html', edits: [{ old_text: 'x', new_text: 'y' }] };
  const chamada = (id, a) => ({ role: 'assistant', content: null, tool_calls: [{ id, function: { name: 'edit_file', arguments: JSON.stringify(a) } }] });
  const res = (id, ok) => ({ role: 'tool', tool_call_id: id, content: JSON.stringify({ operation_status: ok ? 'completed' : 'failed', success: ok }) });
  const msgs = [
    chamada('1', args), res('1', true),
    chamada('2', { ...args, filename: 'JOGO\\index.html' }), res('2', true),
    chamada('3', args), res('3', false),
    chamada('4', { ...args, edits: [{ old_text: 'x', new_text: 'z' }] }), res('4', true),
    chamada('5', args)
  ];
  assert.equal(vezesJaAplicada(msgs, args), 2);
  assert.equal(vezesJaAplicada(msgs, { filename: 'outro.html', old_text: 'x', new_text: 'y' }), 0);
});

test('lotes em texto JSON contam cada um pela sua troca, não todos como a mesma edição', () => {
  // Formato real do Qwen: edits como texto e sem a aspa de abertura do old_text.
  const lote = (velho, novo) => ({ filename: 'parser.py', edits: `[{"new_text": ${JSON.stringify(novo)},old_text":${JSON.stringify(velho)}}]` });
  const chamada = (id, a) => ({ role: 'assistant', content: null, tool_calls: [{ id, function: { name: 'edit_file', arguments: JSON.stringify(a) } }] });
  const ok = id => ({ role: 'tool', tool_call_id: id, content: '{"success":true}' });
  const msgs = [];
  for (let i = 0; i < 4; i++) msgs.push(chamada('c' + i, lote('a' + i, 'b' + i)), ok('c' + i));
  assert.equal(vezesJaAplicada(msgs, lote('Method, New', 'Method, MethodCall, New')), 0);
  assert.equal(vezesJaAplicada(msgs, lote('a1', 'b1')), 1);
  // O runTool já trocou o texto pela lista quando a contagem roda depois de aplicar.
  assert.equal(vezesJaAplicada(msgs, { filename: 'parser.py', edits: [{ old_text: 'a1', new_text: 'b1' }] }), 1);
  assert.equal(vezesJaAplicada(msgs, { filename: 'parser.py', edits: '[{quebrado' }), 0);
});
