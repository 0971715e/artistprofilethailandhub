/**
 * claude-proxy — Cloudflare Worker
 * รับคำสั่งจากหลังบ้าน (aiSend ใน index.html) แล้วส่งต่อให้ Claude API
 *
 * สัญญากับหน้าเว็บ:
 *   POST  { input: string, tier: 'default'|'complex', json: boolean }
 *   Header  Authorization: Bearer <Firebase ID token ของเจ้าของเว็บ>
 *   ตอบ   { text: string, truncated: boolean }
 *   403 = ไม่ใช่เจ้าของ, 429 = ถูกจำกัดอัตรา, อื่นๆ = error
 *
 * ตัวแปรที่ต้องตั้ง (wrangler.toml / secret):
 *   ANTHROPIC_API_KEY  (secret)  คีย์จาก console.anthropic.com
 *   FIREBASE_PROJECT   artistprofilethailandhub-d68c3
 *   OWNER_EMAIL        zxyntofficial@gmail.com
 *   ALLOWED_ORIGIN     โดเมนเว็บของคุณ เช่น https://yourdomain.com  (ไม่ใส่ = อนุญาตทุกที่ แต่ยังต้องมี token เจ้าของ)
 *   MODEL_DEFAULT / MODEL_COMPLEX (ไม่บังคับ)
 */
const JWKS_URL='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache=null,jwksAt=0;

const b64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
const j64=s=>JSON.parse(new TextDecoder().decode(b64u(s)));

async function getKeys(){
  if(jwksCache&&Date.now()-jwksAt<3600e3)return jwksCache;
  const r=await fetch(JWKS_URL);if(!r.ok)throw new Error('jwks');
  jwksCache=(await r.json()).keys;jwksAt=Date.now();return jwksCache;
}

async function verifyFirebase(token,env){
  const [h,p,sig]=String(token||'').split('.');if(!h||!p||!sig)throw new Error('format');
  const hd=j64(h),pl=j64(p);
  if(hd.alg!=='RS256')throw new Error('alg');
  const jwk=(await getKeys()).find(k=>k.kid===hd.kid);if(!jwk)throw new Error('kid');
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  const ok=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64u(sig),new TextEncoder().encode(h+'.'+p));
  if(!ok)throw new Error('sig');
  const now=Math.floor(Date.now()/1000);
  if(pl.aud!==env.FIREBASE_PROJECT||pl.iss!=='https://securetoken.google.com/'+env.FIREBASE_PROJECT)throw new Error('aud');
  if(!pl.exp||pl.exp<now||(pl.iat&&pl.iat>now+60))throw new Error('exp');
  return pl;
}

export default{
  async fetch(req,env){
    const origin=req.headers.get('origin')||'';
    const allow=env.ALLOWED_ORIGIN?(origin===env.ALLOWED_ORIGIN?origin:env.ALLOWED_ORIGIN):'*';
    const cors={'access-control-allow-origin':allow,'access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'POST,OPTIONS','vary':'origin'};
    const out=(o,st=200)=>new Response(JSON.stringify(o),{status:st,headers:{...cors,'content-type':'application/json'}});
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
    if(req.method!=='POST')return out({error:'method'},405);
    if(env.ALLOWED_ORIGIN&&origin&&origin!==env.ALLOWED_ORIGIN)return out({error:'origin'},403);

    let user;
    try{user=await verifyFirebase((req.headers.get('authorization')||'').replace(/^Bearer\s+/i,''),env)}
    catch(e){return out({error:'unauthorized'},401)}
    // เฉพาะเจ้าของเว็บ (อีเมลที่ยืนยันแล้ว) เท่านั้นที่ใช้ AI ได้
    if(!user.email||user.email_verified===false||user.email.toLowerCase()!==String(env.OWNER_EMAIL||'').toLowerCase())
      return out({error:'forbidden'},403);

    let b;try{b=await req.json()}catch(e){return out({error:'json'},400)}
    const input=String(b.input||'');if(!input||input.length>60000)return out({error:'input'},400);
    const complex=b.tier==='complex';
    const model=complex?(env.MODEL_COMPLEX||'claude-opus-5-5'):(env.MODEL_DEFAULT||'claude-sonnet-5-5');
    const body={
      model,max_tokens:complex?8192:4096,
      messages:[{role:'user',content:input}]
    };
    if(b.json)body.system='ตอบเป็น JSON ที่ถูกต้องเพียงอย่างเดียว ห้ามมีข้อความอื่น ห้ามใช้ Markdown code fence';

    let r;
    try{
      r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01'},body:JSON.stringify(body)});
    }catch(e){return out({error:'upstream'},502)}
    if(r.status===429)return out({error:'rate_limited'},429);
    if(!r.ok)return out({error:'upstream',status:r.status},502);
    const j=await r.json();
    const text=(j.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('');
    return out({text,truncated:j.stop_reason==='max_tokens'});
  }
};
