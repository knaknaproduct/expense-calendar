
/** Подписывает initData так же, как Telegram (Web Crypto). */
export async function signInitData(
  token: string,
  user: { id: number; first_name: string; username?: string; allows_write_to_pm?: boolean },
  authDate: number,
  extra: Record<string, string> = {},
): Promise<string> {
  const params: Record<string, string> = { auth_date: String(authDate), user: JSON.stringify(user), ...extra };
  const check = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('\n');
  const enc = new TextEncoder();
  const hmac = async (key: BufferSource, data: string) =>
    crypto.subtle.sign(
      'HMAC',
      await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
      enc.encode(data),
    );
  const secret = await hmac(enc.encode('WebAppData'), token);
  const hash = [...new Uint8Array(await hmac(secret, check))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return new URLSearchParams({ ...params, hash }).toString();
}
