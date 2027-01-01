import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonDoModelo } from '../out/json-modelo.js';

test('quebra de linha crua dentro de uma string de args é aceita', () => {
  const texto = '["-c","print(1)\\nprint(\\"a\\"),\n\tprint(2)\\\\n"]';
  assert.throws(() => JSON.parse(texto));
  assert.deepEqual(jsonDoModelo(texto, []), ['-c', 'print(1)\nprint("a"),\n\tprint(2)\\n']);
});

test('aspa faltando na chave e quebra crua no mesmo texto', () => {
  assert.deepEqual(jsonDoModelo('[{"old_text": "a\nb",new_text":"c"}]', ['old_text', 'new_text']),
    [{ old_text: 'a\nb', new_text: 'c' }]);
});

test('JSON válido passa intacto, com quebra entre os itens e barra no fim', () => {
  const v = ['C:\\pasta\\', 'x\ty', ''];
  assert.deepEqual(jsonDoModelo(JSON.stringify(v, null, 2), []), v);
});

test('texto que não é JSON continua recusado', () => {
  for (const t of ['["a"', '[a]', '']) assert.equal(jsonDoModelo(t, []), undefined);
});
