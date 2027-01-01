import test from 'node:test';
import assert from 'node:assert/strict';
import { achataTransparencia, FUNDO_DA_TRANSPARENCIA as F } from '../out/transparencia.js';

test('pixel transparente vira o fundo cinza e o opaco não muda', () => {
  const px = Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255]);
  assert.deepEqual(achataTransparencia(px), { mudou: true, avisar: true });
  assert.deepEqual([...px], [F, F, F, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
});

test('meio transparente soma a cor pré-multiplicada com a parte do fundo', () => {
  const px = Uint8Array.from([0, 0, 128, 128]);
  achataTransparencia(px);
  assert.deepEqual([...px], [64, 64, 192, 255]);
});

test('imagem opaca fica como está', () => {
  const px = new Uint8Array(400).fill(255);
  assert.deepEqual(achataTransparencia(px), { mudou: false, avisar: false });
});

test('só os cantos vazados: compõe, mas não avisa', () => {
  const px = new Uint8Array(4 * 1000).fill(255);
  px.set([0, 0, 0, 0], 0);
  assert.deepEqual(achataTransparencia(px), { mudou: true, avisar: false });
});
