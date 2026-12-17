// Cloudflare Worker: ตั้ง Secrets ชื่อ ANTHROPIC_API_KEY และ FIREBASE_API_KEY
const OWNER = 'zxyntofficial@gmail.com';
const hits = new Map(); // จำกัดความถี่แบบคร่าว ๆ ต่อ worker instance

export default {
  async fetch(req, env) {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type, authorization',
      'access-control-allow-methods': 'POST, OPTIONS'
    };
    const out = (body, status = 200) => Response.json(body, { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return out({ error: 'method' }, 405);

    // ตรวจว่าเป็นผู้ใช้ที่ล็อกอิน Firebase จริง
    const idToken = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + env.FIREBASE_API_KEY,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken }) });
    const user = who.ok && (await who.json()).users?.[0];
    if (!user) return out({ error: 'auth' }, 403);
    const isOwner = user.emailVerified && (user.email || '').toLowerCase() === OWNER;

    const now = Date.now();
    const recent = (hits.get(user.localId) || []).filter(t => now - t < 60000);
    if (!isOwner && recent.length >= 5) return out({ error: 'rate' }, 429);
    hits.set(user.localId, [...recent, now]);

    let data;
    try { data = await req.json(); } catch { return out({ error: 'json' }, 400); }
    const input = data.input;
    if (typeof input !== 'string' || !input || input.length > (isOwner ? 100000 : 600))
      return out({ error: 'input' }, 400);

    const big = isOwner && data.tier === 'complex';
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: big ? 'claude-sonnet-5-5' : 'claude-haiku-5-5',
        max_tokens: isOwner ? 8000 : 1000,
        messages: [{ role: 'user', content: data.json ? input + '\n\nตอบเป็น JSON เท่านั้น' : input }]
      })
    });
    if (!res.ok) return out({ error: 'claude' }, res.status === 429 ? 429 : 502);
    const j = await res.json();
    return out({
      text: (j.content || []).filter(c => c.type === 'text').map(c => c.text).join(''),
      truncated: j.stop_reason === 'max_tokens'
    });
  }
};
