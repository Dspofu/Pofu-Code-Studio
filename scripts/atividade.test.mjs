import test from 'node:test';
import assert from 'node:assert/strict';
import { ehConsulta, fazendo, fmtTokens, resumoCurto, resumoDoGrupo } from '../out/atividade.js';

test('resumo do grupo conta arquivos distintos e junta os tipos', () => {
  assert.equal(resumoDoGrupo([
    { nome: 'read_file', alvo: 'a.ts' }, { nome: 'read_file', alvo: 'a.ts' }, { nome: 'read_file', alvo: 'b.ts' },
    { nome: 'search_files', alvo: 'x' }, { nome: 'list_files', alvo: './' }
  ]), 'Leu 2 arquivos, fez 1 busca, listou 1 pasta');
  assert.equal(ehConsulta('edit_file'), false);
  assert.equal(ehConsulta('constructor'), false);
});

test('comando que falha mostra o código e a última linha, que diz o motivo', () => {
  assert.deepEqual(resumoCurto('execute_command', 'Traceback\n  File x\nNameError: y\n[código de saída: 1]'),
    { texto: 'código 1 · NameError: y', tom: 'erro' });
  assert.deepEqual(resumoCurto('execute_command', 'ok\nmais'), { texto: 'ok  … +1 linha', tom: 'ok' });
});

test('falha e orientação viram tom, e a busca sai do inglês do modelo', () => {
  assert.deepEqual(resumoCurto('read_file', '⚠ Arquivo não encontrado.'), { texto: 'Arquivo não encontrado.', tom: 'erro' });
  assert.equal(resumoCurto('edit_file', '↷ Edição sem trecho de busca.').tom, 'aviso');
  assert.equal(resumoCurto('search_files', '3 matches:\na.ts\n1:x').texto, '3 ocorrências');
  assert.equal(resumoCurto('search_files', 'No matches for "x" (scanned 2 files).').texto, 'nenhuma ocorrência');
  assert.equal(resumoCurto('search_files', '2 files with 5 matching lines:\na: 1').texto, '5 ocorrências em 2 arquivos');
  assert.equal(resumoCurto('edit_file', '✓ Editado · linha 3').texto, 'Editado · linha 3');
});

test('verbo da atividade e tokens', () => {
  assert.equal(fazendo('edit_file'), 'Editando');
  assert.equal(fazendo('mcp__x__y', 'x · y'), 'Usando x · y');
  assert.equal(fmtTokens(302), '302'); assert.equal(fmtTokens(3240), '3,2 mil'); assert.equal(fmtTokens(12600), '13 mil');
});
