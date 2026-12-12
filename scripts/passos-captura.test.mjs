import test from 'node:test';
import assert from 'node:assert/strict';
import { teclaElectron, normalizaPassos, instantesDosQuadros, descrevePasso, QUADROS_MAX } from '../out/passos-captura.js';

test('nome de tecla do DOM vira keyCode do Electron', () => {
  assert.equal(teclaElectron('ArrowUp'), 'Up');
  assert.equal(teclaElectron(' '), 'Space');
  assert.equal(teclaElectron('W'), 'w');
  assert.equal(teclaElectron('KeyA'), 'a');
  assert.equal(teclaElectron('Digit3'), '3');
  assert.equal(teclaElectron('f5'), 'F5');
  assert.equal(teclaElectron('Ctrl'), 'Control');
  assert.equal(teclaElectron('NaoExiste'), null);
});

test('passos: key, keys, shot, coordenadas e limites', () => {
  const { passos, erro } = normalizaPassos([
    { click: '#start' }, { click: '120, 40' }, { key: 'ArrowUp', hold_ms: 99999, frames: 3 },
    { keys: ['ArrowUp', 'ArrowLeft'], hold_ms: 500, shot: true }, { wait_ms: 200, eval: 'player.x' }, { frames: 50 }
  ]);
  assert.equal(erro, undefined);
  assert.equal(passos[0].click, '#start');
  assert.deepEqual(passos[1].click, [120, 40]);
  assert.deepEqual(passos[2].keys, ['Up']); assert.equal(passos[2].hold_ms, 15000); assert.equal(passos[2].frames, 3);
  assert.deepEqual(passos[3].keys, ['Up', 'Left']); assert.equal(passos[3].frames, 1);
  assert.equal(passos[5].frames, QUADROS_MAX);
  assert.equal(descrevePasso(passos[3]), 'hold Up+Left 500 ms');
});

test('passos inválidos são recusados com o índice', () => {
  assert.match(normalizaPassos([{ key: 'Banana' }]).erro, /steps\[0\]: unknown key "Banana"/);
  assert.match(normalizaPassos([{ click: '#a' }, {}]).erro, /steps\[1\] does nothing/);
  assert.match(normalizaPassos('x').erro, /array/);
  assert.deepEqual(normalizaPassos(undefined), { passos: [] });
});

test('quadros espalhados pela duração, o último no fim', () => {
  assert.deepEqual(instantesDosQuadros(2000, 4), [500, 1000, 1500, 2000]);
  assert.deepEqual(instantesDosQuadros(0, 2), [0, 0]);
  assert.deepEqual(instantesDosQuadros(1000, 0), []);
});
