import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** true para endereços que nunca devem receber webhooks (loopback, rede privada, link-local, metadata...). */
export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local / metadata de cloud
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast/reservado
    );
  }
  if (family === 6) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    if (v.startsWith('::ffff:')) {
      const tail = v.slice(7);
      if (isIP(tail) === 4) return isPrivateIp(tail);
      return true; // IPv4-mapped em hex: trate como não confiável
    }
    return /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
  }
  return true; // não é IP válido
}

export class UnsafeUrlError extends Error {}

/**
 * Valida URL de webhook: https (http só fora de produção), sem credenciais,
 * e nenhum IP resolvido pode ser privado. Reexecutado a cada entrega.
 */
export async function assertSafeWebhookUrl(
  raw: string,
  opts: { production: boolean; allowPrivate: boolean },
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError('URL inválida');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !opts.production)) {
    throw new UnsafeUrlError(opts.production ? 'Somente https é permitido' : 'Use http ou https');
  }
  if (url.username || url.password) throw new UnsafeUrlError('URL não pode conter credenciais');
  if (opts.allowPrivate && !opts.production) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0) throw new UnsafeUrlError('Host não resolvido');
  if (addrs.some((a) => isPrivateIp(a.address))) throw new UnsafeUrlError('Destino em rede privada não permitido');
  return url;
}
