// Cloudflare Worker สร้างภาพธีมแชท
// ตั้งค่า: Settings > Bindings > Add > Workers AI  ชื่อตัวแปร: AI
// แล้วนำ URL ของ Worker ไปใส่ที่ APP_CONFIG.imageProxy ใน index.html
const ORIGIN = 'https://artistprofilethailandhub.vercel.app';
const FIREBASE_KEY = 'AIzaSyAdUQ2S-pe1MgCaVKjd8IM-togmZ0ETMFk'; // คีย์เว็บ Firebase (เป็นค่าสาธารณะ)

export default {
  async fetch(req, env) {
    const cors = {
      'access-control-allow-origin': ORIGIN,
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    };
    const out = (body, status, type) =>
      new Response(body, { status, headers: { ...cors, 'content-type': type || 'text/plain' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return out('method', 405);

    // ให้เฉพาะผู้ที่ล็อกอินแล้วใช้ได้
    const idToken = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_KEY, {
      method: 'POST',
      headers: { 'content-type': 'application/json', referer: ORIGIN + '/' },
      body: JSON.stringify({ idToken }),
    });
    if (!who.ok) return out('unauthorized', 401);

    try {
      const { prompt, seed } = await req.json();
      let text = String(prompt || '').slice(0, 200);
      if (!text) return out('empty', 400);
      if (/[\u0e00-\u0e7f]/.test(text)) {
        const t = await env.AI.run('@cf/meta/m2m100-1.2b', { text, source_lang: 'th', target_lang: 'en' });
        text = t.translated_text || text;
      }
      const r = await env.AI.run('@cf/black-forest-labs/flux-1-schnell', {
        prompt: text + ', phone chat wallpaper, soft, beautiful, no text',
        steps: 4,
        seed: Number(seed) || Math.floor(Math.random() * 1e9),
      });
      const bin = Uint8Array.from(atob(r.image), (c) => c.charCodeAt(0));
      return out(bin, 200, 'image/jpeg');
    } catch (e) {
      return out('error', 500);
    }
  },
};
