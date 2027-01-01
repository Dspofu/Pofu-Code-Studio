// Quebra de linha ou tabulação CRUA dentro de uma string, que o JSON proíbe. O modelo escapa quase
// todas e deixa passar uma: num script Python de 25 linhas em `args`, uma só derrubou a chamada.
function escapaControles(texto: string) {
  let dentro = false, saida = '';
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (dentro && c === '\\') { saida += c + (texto[++i] ?? ''); continue; }
    if (c === '"') dentro = !dentro;
    saida += dentro && c < ' ' ? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0') : c;
  }
  return saida;
}

// O `edits` do edit_file chegou como texto 47 vezes num chat real, e em 45 delas com a aspa de
// abertura da segunda chave faltando (`"new_text": "…",old_text":"…"`): o JSON não abria, o lote
// virava "Empty old_text" e o agente acabou editando pelo PowerShell. Só se repõe a aspa das
// chaves que o schema declara, e só depois de o JSON ter falhado como veio.
export function jsonDoModelo(texto: string, chaves: string[]) {
  const nomes = chaves.map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const comAspas = chaves.length ? texto.replace(new RegExp(`([,{]\\s*)(${nomes})"\\s*:`, 'g'), '$1"$2":') : texto;
  for (const tentativa of [() => texto, () => escapaControles(texto), () => comAspas, () => escapaControles(comAspas)]) {
    try { return JSON.parse(tentativa()); } catch { /* próxima forma de reparo */ }
  }
  return undefined;
}
