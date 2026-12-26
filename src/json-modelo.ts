// O `edits` do edit_file chegou como texto 47 vezes num chat real, e em 45 delas com a aspa de
// abertura da segunda chave faltando (`"new_text": "…",old_text":"…"`): o JSON não abria, o lote
// virava "Empty old_text" e o agente acabou editando pelo PowerShell. Só se repõe a aspa das
// chaves que o schema declara, e só depois de o JSON ter falhado como veio.
export function jsonDoModelo(texto: string, chaves: string[]) {
  try { return JSON.parse(texto); } catch { /* tenta reparar */ }
  if (!chaves.length) return undefined;
  const nomes = chaves.map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  try { return JSON.parse(texto.replace(new RegExp(`([,{]\\s*)(${nomes})"\\s*:`, 'g'), '$1"$2":')); }
  catch { return undefined; }
}
