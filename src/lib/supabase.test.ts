import { describe, it, expect } from 'vitest';
import { exigirSesion, fetchConLimite } from './supabase';

// Un fetch que nunca contesta (red colgada) pero respeta la señal de corte.
const colgado: typeof fetch = (_u, init) => new Promise((_, rechazar) => {
  init?.signal?.addEventListener('abort', () => rechazar(init.signal!.reason));
});

describe('fetchConLimite', () => {
  it('corta una consulta colgada en vez de esperar para siempre', async () => {
    await expect(fetchConLimite(50, colgado)('https://x')).rejects.toBeTruthy();
  });

  it('respeta también un corte pedido por quien llama', async () => {
    const c = new AbortController();
    const p = fetchConLimite(10_000, colgado)('https://x', { signal: c.signal });
    c.abort();
    await expect(p).rejects.toBeTruthy();
  });

  it('una respuesta a tiempo pasa igual', async () => {
    const r = await fetchConLimite(1000, async () => new Response('ok'))('https://x');
    expect(await r.text()).toBe('ok');
  });
});

describe('exigirSesion', () => {
  const pedir = exigirSesion('clave-anonima', async () => new Response('ok'));
  const con = (a?: string) => ({ headers: a ? { Authorization: a } : undefined });

  it('un pedido de datos sin la sesión del usuario falla como corte de red (no sale como anónimo)', async () => {
    await expect(pedir('https://x/rest/v1/rpc/registrar_venta', con('Bearer clave-anonima'))).rejects.toThrow('Failed to fetch');
    await expect(pedir('https://x/rest/v1/ventas_ventas', con())).rejects.toThrow('sin sesión');
  });

  it('con sesión pasa, y el ingreso (auth) también', async () => {
    expect((await pedir('https://x/rest/v1/lotes', con('Bearer token-del-usuario'))).ok).toBe(true);
    expect((await pedir('https://x/auth/v1/token', con('Bearer clave-anonima'))).ok).toBe(true);
  });
});
