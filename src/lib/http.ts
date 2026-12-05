// Leitura limitada de respostas HTTP para evitar consumo ilimitado de memória.

export async function lerTextoComLimite(res: Response, maxBytes: number): Promise<string> {
  const contentLength = res.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`resposta excede o limite de ${maxBytes} bytes`);
    }
  }
  if (!res.body) return '';

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let total = 0;
  let texto = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`resposta excede o limite de ${maxBytes} bytes`);
      }
      texto += decoder.decode(value, { stream: true });
    }
    texto += decoder.decode();
    return texto;
  } finally {
    reader.releaseLock();
  }
}
