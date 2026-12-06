// SPDX-License-Identifier: Apache-2.0

function entradasDoModelo(json: any, modelId: string): any[] {
  if (!modelId) return [];
  const models = [
    ...(Array.isArray(json?.models) ? json.models : []),
    ...(Array.isArray(json?.data) ? json.data : [])
  ];
  return models.filter(m => m && [m.id, m.name, m.model,
    ...(Array.isArray(m.aliases) ? m.aliases : [])].includes(modelId));
}

const modalidadesDe = (m: any) => m.architecture?.input_modalities ?? m.input_modalities ?? m.supported_input_modalities;

export function supportsVision(json: any, modelId: string): boolean {
  return entradasDoModelo(json, modelId).some(m => {
    const caps = m.capabilities;
    if (Array.isArray(caps) && caps.some(c => /^(multimodal|vision|image)$/i.test(String(c)))) return true;
    if (caps && typeof caps === 'object' && ['multimodal', 'vision', 'image'].some(k => caps[k] === true)) return true;
    const modalities = modalidadesDe(m);
    return Array.isArray(modalities) && modalities.some(c => String(c).toLowerCase() === 'image');
  });
}

// "Não anunciou visão" tem dois sentidos: o servidor listou o que o modelo aceita e imagem não
// está lá, ou não disse nada. O segundo pede uma sondagem — o qwen-variant do ai.pofuserver.com
// lê imagem e o /models dele só traz id, nome, preço e n_ctx.
export function declaresInputs(json: any, modelId: string): boolean {
  return entradasDoModelo(json, modelId).some(m => m.capabilities !== undefined || Array.isArray(modalidadesDe(m)));
}
