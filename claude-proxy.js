// Cloudflare Worker: ตัวกลางเรียก Claude API (เก็บ API key ไว้ฝั่งเซิร์ฟเวอร์ ไม่ใส่ในหน้าเว็บ)
// Secrets/Vars ที่ต้องตั้ง: ANTHROPIC_API_KEY (secret), OWNER_EMAIL, FIREBASE_PROJECT_ID, ALLOWED_ORIGIN (เช่น https://yourname.github.io)
const MODELS = { quick: 'claude-haiku-5-5', default: 'claude-sonnet-5-5', complex: 'claude-opus-5-5' };
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const dec = s => JSON.parse(new TextDecoder().decode(b64u(s)));

async function verify(token, env) {
  const [h, p, sig] = token.split('.');
  if (!sig) throw new Error('bad token');
  const head = dec(h), pay = dec(p);
  const jwks = await (await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
    { cf: { cacheTtl: 3600, cacheEverything: true } })).json();
  const jwk = jwks.keys.find(k => k.kid === head.kid);
  if (!jwk || head.alg !== 'RS256') throw new Error('bad key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sig), new TextEncoder().encode(h + '.' + p));
  const now = Date.now() / 1000;
  if (!ok || pay.aud !== env.FIREBASE_PROJECT_ID || pay.iss !== 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID || pay.exp < now)
    throw new Error('invalid token');
  return pay;
}

export default {
  async fetch(req, env) {
    const cors = {
      'access-control-allow-origin': env.ALLOWED_ORIGIN || '*',
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS'
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors });
    try {
      const pay = await verify((req.headers.get('authorization') || '').replace(/^Bearer /, ''), env);
      if (!pay.email_verified || String(pay.email).toLowerCase() !== env.OWNER_EMAIL.toLowerCase())
        return new Response('forbidden', { status: 403, headers: cors });
      const b = await req.json();
      const messages = typeof b.input === 'string' ? [{ role: 'user', content: b.input }] : b.input;
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: MODELS[b.tier] || MODELS.default,
          max_tokens: 8192,
          system: b.json ? 'Respond with ONLY valid JSON. No preamble, no markdown fences.' : undefined,
          messages
        })
      });
      if (!r.ok) return new Response(await r.text(), { status: r.status === 429 ? 429 : 502, headers: cors });
      const j = await r.json();
      const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      return new Response(JSON.stringify({ text, truncated: j.stop_reason === 'max_tokens' }),
        { headers: { ...cors, 'content-type': 'application/json' } });
    } catch (e) {
      return new Response('unauthorized', { status: 401, headers: cors });
    }
  }
};
