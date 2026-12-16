// Vercel Serverless Function: /api/music
//   GET /api/music?q=ชื่อเพลง            -> ค้นหาเพลงรวมหลายแหล่ง (Spotify ถ้าตั้งคีย์, iTunes, Deezer) รวมผลซ้ำเป็นเพลงเดียว
//   GET /api/music?top=1                 -> มาแรง 50 อันดับทั่วโลก (รวมชาร์ตหลายประเทศ) มีเลขอันดับ rk
//   GET /api/music?fy=1&seed=..&page=0   -> "สำหรับคุณ" ครั้งละ n เพลง (ค่าเริ่มต้น 25) สุ่มถ่วงน้ำหนักจาก
//        - ประเทศของผู้ใช้ (อ่านจาก header x-vercel-ip-country) ~50%
//        - เพลงทั่วโลก ~30%
//        - ศิลปินที่ผู้ใช้เคยใช้/เคยฟัง (พารามิเตอร์ ar=ศิลปิน1|ศิลปิน2) ~20%
//        เปลี่ยน seed = ได้ชุดใหม่, เพิ่ม page = ชุดถัดไป (ไม่จำกัด)
//   GET /api/music?sp=ชื่อเพลง ศิลปิน    -> หา Spotify track id
//   GET /api/music?yt=ชื่อเพลง ศิลปิน    -> หา YouTube video id สำหรับเล่นเสียง
// Environment Variables (ไม่บังคับทั้งหมด):
//   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET  -> ค้นหาจาก Spotify
//   YOUTUBE_API_KEY                           -> หาเสียงด้วย YouTube Data API (ถ้าไม่ตั้ง จะค้นจากหน้าเว็บ YouTube แทน)
let TK = { t: '', e: 0 };

/* ---------- แคชในหน่วยความจำ (ลดการเรียกซ้ำ) ---------- */
const MEM = new Map();
async function cached(key, ttl, fn) {
  const h = MEM.get(key);
  if (h && Date.now() < h.e) return h.v;
  const p = Promise.resolve().then(fn);
  MEM.set(key, { e: Date.now() + ttl, v: p });
  try { return await p; } catch (e) { MEM.delete(key); throw e; }
}

// ทุกคำขอมีเวลาจำกัด แหล่งที่ช้าจะถูกข้าม ไม่ต้องรอ
const fx = (u, o, ms) => fetch(u, Object.assign({ signal: AbortSignal.timeout(ms || 4000) }, o));

/* ---------- Spotify (ไม่บังคับ) ---------- */
async function spToken() {
  const id = process.env.SPOTIFY_CLIENT_ID, sec = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !sec) return '';
  if (TK.t && Date.now() < TK.e) return TK.t;
  const r = await fx('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(id + ':' + sec).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });
  if (!r.ok) throw new Error('spotify token ' + r.status);
  const j = await r.json();
  TK = { t: j.access_token, e: Date.now() + (j.expires_in - 60) * 1000 };
  return TK.t;
}

async function searchSpotify(q, n, off) {
  const tk = await spToken();
  if (!tk) return null;
  const r = await fx('https://api.spotify.com/v1/search?type=track&limit=' + (n || 10) + '&offset=' + (off || 0) + '&q=' + encodeURIComponent(q), {
    headers: { Authorization: 'Bearer ' + tk }
  });
  if (!r.ok) throw new Error('spotify search ' + r.status);
  const j = await r.json();
  return ((j.tracks && j.tracks.items) || []).map(x => {
    const ar = (x.artists || []).map(a => a.name);
    const im = (x.album && x.album.images) || [];
    return {
      t: x.name,
      a: ar[0] || '',
      f: ar.slice(1).join(', '),
      img: (im[1] || im[0] || {}).url || '',
      len: Math.round((x.duration_ms || 0) / 1000),
      pv: x.preview_url || '',
      links: { spotify: (x.external_urls || {}).spotify || '' }
    };
  }).filter(x => x.links.spotify).map(withFeat);
}

async function spFind(q) {
  const list = await searchSpotify(q, 5, 0);
  const want = flatName(q);
  const hit = (list || []).find(x => want.includes(flatName(baseTitle(x.t))) && want.includes(flatName(x.a)) && verOf(x.t) === verOf(q));
  return hit ? (hit.links.spotify.match(/track\/([A-Za-z0-9]{22})/) || [])[1] || '' : '';
}

/* ---------- คนที่ฟีท: ย้าย "(feat. ...)" จากชื่อเพลงไปไว้ช่องศิลปินฟีท ---------- */
const FEAT = /\s*[(\[]\s*(?:featuring|feat|ft)(?:\.\s*|\s+)([^)\]]+)[)\]]|\s+(?:feat|ft)\.\s*([^()\[\]]+)$/i;
function withFeat(x) {
  const m = String(x.t || '').match(FEAT);
  if (!m) return x;
  const seen = new Set([String(x.a || '').toLowerCase()]);
  const f = [x.f, m[1] || m[2]].join(',').split(/\s*(?:,|&)\s*/).map(s => s.trim())
    .filter(s => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
  return Object.assign(x, { t: x.t.replace(FEAT, '').trim() || x.t, f: f.join(', ') });
}

/* ---------- iTunes / Apple ---------- */
function splitAr(name) {
  const ar = String(name || '').split(/\s*(?:,|&|feat\.?|ft\.?)\s+/i).filter(Boolean);
  return { a: ar[0] || '', f: ar.slice(1).join(', ') };
}

function mapItunes(rs) {
  return (rs || []).map(x => {
    const p = splitAr(x.artistName);
    return {
      t: x.trackName,
      a: p.a,
      f: p.f,
      img: String(x.artworkUrl100 || '').replace('100x100', '300x300'),
      len: Math.round((x.trackTimeMillis || 0) / 1000),
      pv: x.previewUrl || '',
      links: { apple: x.trackViewUrl || '' },
      _id: String(x.trackId || '')
    };
  }).filter(x => x.t && x.links.apple).map(withFeat);
}

async function searchItunes(q, cc, n, attr) {
  const r = await fx('https://itunes.apple.com/search?media=music&entity=song' + (attr ? '&attribute=' + attr : '') + '&limit=' + (n || 20) + '&country=' + (cc || 'TH') + '&term=' + encodeURIComponent(q));
  if (!r.ok) throw new Error('itunes ' + r.status);
  const j = await r.json();
  return mapItunes(j.results).map(({ _id, ...x }) => x);
}

/* ---------- Deezer (ไม่ต้องใช้คีย์ มีไฟล์ตัวอย่างเสียงให้ในตัว) ---------- */
async function searchDeezer(q) {
  const r = await fx('https://api.deezer.com/search?limit=20&q=' + encodeURIComponent(q));
  if (!r.ok) throw new Error('deezer ' + r.status);
  const j = await r.json();
  return (j.data || []).map(x => ({
    t: x.title,
    a: (x.artist && x.artist.name) || '',
    f: '',
    img: (x.album && (x.album.cover_medium || x.album.cover_big)) || '',
    len: x.duration | 0,
    pv: x.preview || '',
    links: { deezer: x.link || '' }
  })).filter(x => x.t && /^https:\/\//.test(x.links.deezer)).map(withFeat);
}

const norm = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const VER = /\b(?:remix|live|acoustic|instrumental|karaoke|cover|tribute|sped ?up|slowed|reverb|nightcore|mashup|8d|reaction|teaser)\b|คาราโอเกะ|คัฟเวอร์|อะคูสติก|แสดงสด/gi;
const verOf = s => [...new Set((String(s || '').match(VER) || []).map(v => v.toLowerCase().replace(' ', '')))].sort().join();
const keyOf = x => norm(x.t) + '|' + norm(x.a) + '|' + verOf(x.t);
// ไม่ใช่ต้นฉบับ (cover / คาราโอเกะ / remix / ปรับความเร็ว ฯลฯ) = ไม่แสดง
const COPY = /\b(?:remix|karaoke|cover(?:ed)? (?:by|version)|tribute|sped ?up|slowed|reverb|nightcore|mashup|8d|originally performed|made famous)\b|[(\[\-][^)\]]*\bcover\b|คาราโอเกะ|คัฟเวอร์/i;
const isOriginal = x => !COPY.test(x.t + ' ' + x.a);

/* รวมผลจากหลายแหล่งเป็นรายการเดียว: เพลงซ้ำจะรวมลิงก์/ไฟล์เสียงเข้าด้วยกัน */
function mergeLists(lists, cap) {
  const out = [], idx = {};
  const add = x => {
    const k = keyOf(x);
    if (!k || k === '|') return;
    const h = idx[k];
    if (h) {
      h.links = Object.assign({}, x.links, h.links);
      if (x.pv && (!h.pv || (/dzcdn/.test(h.pv) && !/dzcdn/.test(x.pv)))) h.pv = x.pv; // ลิงก์ Deezer หมดอายุได้ ใช้ของ Apple ก่อน
      if (!h.img && x.img) h.img = x.img;
      if (!h.len && x.len) h.len = x.len;
      if (!h.f && x.f) h.f = x.f;
      return;
    }
    idx[k] = x;
    out.push(x);
  };
  for (let i = 0; out.length < cap * 3; i++) {
    let any = false;
    for (const l of lists) if (l && i < l.length) { any = true; add(l[i]); }
    if (!any) break;
  }
  return out.slice(0, cap);
}

// เพลงที่มีคำค้นครบทุกคำใน ชื่อเพลง / ศิลปิน / คนที่ฟีท ขึ้นก่อน
function rank(items, q) {
  const flat = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const words = q.split(/\s+/).map(flat).filter(Boolean);
  const hit = x => { const s = flat(x.t + x.a + x.f); return words.every(w => s.includes(w)) ? 1 : 0; };
  return items.map(x => [hit(x), x]).sort((a, b) => b[0] - a[0]).map(p => p[1]);
}

async function searchAll(raw, cc) {
  const q = raw.replace(/(^|\s)(?:featuring|feat\.?|ft\.?|ฟีท)(?=\s|$)/gi, ' ').trim() || raw;
  const rs = await Promise.allSettled([
    Promise.all([searchSpotify(q, 10, 0), searchSpotify(q, 10, 10).catch(() => [])]).then(p => (p[0] ? p[0].concat(p[1] || []) : null)),
    searchItunes(q, cc),
    searchItunes(q, cc, 20, 'artistTerm'),
    searchDeezer(q)
  ]);
  const ok = rs.filter(r => r.status === 'fulfilled' && r.value && r.value.length).map(r => r.value);
  if (!ok.length) {
    const bad = rs.find(r => r.status === 'rejected');
    if (bad) throw bad.reason;
    return [];
  }
  const base = rank(mergeLists(ok, 60), q).filter(x => x.pv && isOriginal(x));
  const own = byArtist(base, q);
  if (!own.length) return base.slice(0, 30); // ไม่ใช่ชื่อศิลปิน = ค้นแบบเดิม
  const all = await cached('ar:' + cc + ':' + flatName(q), 1800e3, () => catalog(q, cc));
  const list = mergeLists([own, byArtist(all, q).filter(x => x.pv && isOriginal(x))], 500);
  const seen = new Set(list.map(keyOf));
  return list.concat(base.filter(x => !seen.has(keyOf(x))).slice(0, 30));
}

/* ---------- เพลงทั้งหมดของศิลปิน (เพลงตัวเอง + เพลงที่ไปฟีท) ---------- */
const flatName = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
function byArtist(items, q) {
  const n = flatName(q);
  return n ? items.filter(x => [x.a, x.a + x.f].concat(String(x.f || '').split(', ')).some(s => flatName(s) === n)) : [];
}

async function deezerArtist(q) {
  const get = async u => { const r = await fx('https://api.deezer.com' + u); return r.ok ? (await r.json()).data || [] : []; };
  const found = await get('/search/artist?limit=10&q=' + encodeURIComponent(q));
  const ids = found.filter(a => flatName(a.name) === flatName(q)).slice(0, 2).map(a => a.id);
  const pages = await Promise.all(ids.flatMap(id => [0, 100, 200].map(i => get('/artist/' + id + '/top?limit=100&index=' + i).catch(() => []))));
  return pages.flat().map(x => {
    const main = (x.artist && x.artist.name) || '';
    return withFeat({
      t: x.title || '',
      a: main,
      f: (x.contributors || []).map(c => c.name).filter(s => s && s !== main).join(', '),
      img: (x.album && (x.album.cover_medium || x.album.cover_big)) || '',
      len: x.duration | 0,
      pv: x.preview || '',
      links: { deezer: x.link || '' }
    });
  }).filter(x => x.t && /^https:\/\//.test(x.links.deezer));
}

async function spotifyArtist(q) {
  const s = 'artist:"' + q.replace(/"/g, '') + '"';
  const pages = await Promise.all([0, 10, 20, 30, 40].map(o => searchSpotify(s, 10, o).catch(() => [])));
  return pages.flatMap(p => p || []);
}

async function catalog(q, cc) {
  const rs = await Promise.allSettled([
    spotifyArtist(q),
    searchItunes(q, cc, 200, 'artistTerm'),
    searchItunes(q, cc, 200, 'songTerm'),
    deezerArtist(q)
  ]);
  return mergeLists(rs.map(r => (r.status === 'fulfilled' ? r.value : [])), 1000);
}

/* ---------- ชาร์ตเพลง (Apple Music most-played รายประเทศ) ---------- */
const WGT = { us: 1.6, gb: 1.1, in: 1.2, br: 1.0, mx: 1.0, id: 0.9, jp: 1.0, kr: 0.8, de: 0.9, fr: 0.9, ph: 0.7, tr: 0.6, ca: 0.7, au: 0.7, th: 0.7, es: 0.7, it: 0.6, vn: 0.6, ng: 0.5, za: 0.5, sa: 0.5, eg: 0.5, ar: 0.6, co: 0.6, my: 0.5, sg: 0.4, pl: 0.5, nl: 0.5, se: 0.4, cl: 0.4, pe: 0.4, pk: 0.4, tw: 0.5, hk: 0.4, ae: 0.4 };
const TOPCC = ['us', 'gb', 'in', 'br', 'mx', 'id', 'jp', 'kr', 'de', 'fr', 'ph', 'tr', 'ca', 'au', 'th', 'es', 'it'];
const MIXCC = Object.keys(WGT);

function chart(cc) {
  return cached('ch:' + cc, 3600e3, async () => {
    for (const n of [100, 50, 25]) {
      try {
        const r = await fx('https://rss.applemarketingtools.com/api/v2/' + cc + '/music/most-played/' + n + '/songs.json');
        if (!r.ok) continue;
        const j = await r.json();
        const res = (j.feed && j.feed.results) || [];
        if (!res.length) continue;
        return res.map(x => {
          const p = splitAr(x.artistName);
          return {
            id: String(x.id),
            t: x.name,
            a: p.a,
            f: p.f,
            img: String(x.artworkUrl100 || '').replace('100x100', '300x300'),
            len: 0,
            pv: '',
            links: { apple: x.url || '' }
          };
        }).filter(x => x.id && x.t && /^https:\/\//.test(x.links.apple)).map(withFeat);
      } catch (e) { /* ลองจำนวนที่น้อยลง */ }
    }
    return [];
  });
}

async function charts(list) {
  const cs = await Promise.all(list.map(c => chart(c).then(l => [c, l]).catch(() => [c, []])));
  return cs.filter(([, l]) => l.length);
}

/* เติมความยาวเพลง + ไฟล์ตัวอย่างเสียงจาก iTunes lookup (เฉพาะรายการที่ขาด) */
async function enrich(items, cc) {
  const need = items.filter(x => x.id && !x.pv);
  if (!need.length) return items;
  const got = {};
  for (const c of [String(cc || 'us').toLowerCase(), 'us', 'th', 'gb']) {
    const miss = need.filter(x => !got[x.id]).map(x => x.id);
    if (!miss.length) break;
    try {
      const r = await fx('https://itunes.apple.com/lookup?country=' + c + '&id=' + miss.slice(0, 150).join(','));
      if (!r.ok) continue;
      const j = await r.json();
      (j.results || []).forEach(x => { if (x.trackId) got[String(x.trackId)] = x; });
    } catch (e) { /* ข้าม */ }
  }
  need.forEach(x => {
    const g = got[x.id];
    if (g) {
      x.pv = g.previewUrl || '';
      x.len = Math.round((g.trackTimeMillis || 0) / 1000);
    }
  });
  return items;
}

const pub = ({ id, ...x }) => x;

/* ---------- มาแรง: รวมชาร์ตหลายประเทศ เป็น 50 อันดับทั่วโลก ---------- */
function topGlobal() {
  return cached('top', 1800e3, async () => {
    const cs = await charts(TOPCC);
    const m = new Map();
    cs.forEach(([c, l]) => {
      const w = WGT[c] || 0.5;
      l.forEach((x, i) => {
        const k = x.id;
        const sc = w * (l.length - i) / l.length;
        const h = m.get(k);
        if (h) { h.sc += sc; h.n++; } else m.set(k, { x, sc, n: 1 });
      });
    });
    const arr = [...m.values()].sort((a, b) => b.sc - a.sc).slice(0, 70).map(h => h.x);
    if (!arr.length) return [];
    await enrich(arr, 'us');
    return arr.filter(x => x.pv && isOriginal(x)).slice(0, 50).map((x, i) => Object.assign(pub(x), { rk: i + 1 }));
  });
}

/* ---------- สำหรับคุณ ---------- */
function xmur3(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
}
function rng(seed) {
  let a = xmur3(String(seed))();
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// สุ่มแบบถ่วงน้ำหนัก (Efraimidis–Spirakis): น้ำหนักมาก = มีโอกาสมาก่อน แต่ยังสุ่มได้ทุกเพลง
function wshuffle(arr, wf, rand) {
  return arr.map((x, i) => ({ x, k: Math.pow(rand(), 1 / Math.max(1e-6, wf(x, i))) })).sort((a, b) => b.k - a.k).map(o => o.x);
}
// หยิบเพลงลำดับที่ start.. จำนวน q จากกลุ่ม ถ้าหมดกลุ่มให้สับใหม่แล้ววนต่อ (เลือกได้ไม่จำกัด)
function take(pool, wf, seed, tag, start, q) {
  if (!pool.length || q <= 0) return [];
  const orders = {}, out = [];
  for (let a = start; a < start + q; a++) {
    const cyc = Math.floor(a / pool.length);
    if (!orders[cyc]) orders[cyc] = wshuffle(pool, wf, rng(seed + ':' + tag + ':' + cyc));
    out.push(orders[cyc][a % pool.length]);
  }
  return out;
}

function tasteSongs(ar, cc) {
  return cached('ts:' + cc + ':' + norm(ar), 6 * 3600e3, async () => {
    const r = await fx('https://itunes.apple.com/search?media=music&entity=song&limit=25&country=' + cc + '&term=' + encodeURIComponent(ar));
    if (!r.ok) return [];
    const j = await r.json();
    const n = norm(ar);
    const rs = (j.results || []).filter(x => n && norm(x.artistName).includes(n));
    return mapItunes(rs).map(x => Object.assign(x, { id: x._id, _t: 1 }));
  });
}

async function forYou(o) {
  const cc = o.cc, n = Math.max(5, Math.min(25, o.n || 25)), page = Math.max(0, Math.min(500, o.page | 0)), seed = o.seed || 'x';
  const rand = rng(seed + ':mix:' + page);

  const [loc, glob, taste] = await Promise.all([
    chart(cc.toLowerCase()).catch(() => []),
    charts(MIXCC.filter(c => c !== cc.toLowerCase())).catch(() => []),
    Promise.all((o.ar || []).map(a => tasteSongs(a, cc).catch(() => []))).then(l => l.flat())
  ]);

  // กลุ่มเพลงทั่วโลก: เพลงที่ติดชาร์ตหลายประเทศและอันดับสูง จะมีน้ำหนักมากกว่า
  const gm = new Map();
  glob.forEach(([c, l]) => {
    const w = WGT[c] || 0.5;
    l.forEach((x, i) => {
      const h = gm.get(x.id);
      const sc = w * (l.length - i) / l.length;
      if (h) h.w += sc; else gm.set(x.id, { x, w: sc });
    });
  });
  const locIds = new Set(loc.map(x => x.id));
  const G = [...gm.values()].filter(h => !locIds.has(h.x.id));
  const gW = new Map(G.map(h => [h.x.id, h.w]));
  const gPool = G.map(h => h.x);

  const tSeen = {};
  const tPool = taste.filter(x => { const k = keyOf(x); if (tSeen[k]) return false; tSeen[k] = 1; return true; });

  // โควตาต่อหน้า: ประเทศผู้ใช้มากสุด รองลงมาคือทั่วโลก และเพลงตามรสนิยม
  let nt = tPool.length ? Math.round(n * 0.2) : 0;
  let nl = loc.length ? Math.round(n * 0.5) : 0;
  let ng = n - nt - nl;
  if (!gPool.length) { nl += ng; ng = 0; }
  if (!loc.length && !gPool.length) { nt = n; }

  const picked = []
    .concat(take(loc, (x) => 1 / Math.pow(loc.indexOf(x) + 10, 0.5), seed, 'L', page * Math.max(1, nl), nl))
    .concat(take(gPool, (x) => Math.max(0.05, gW.get(x.id) || 0.1), seed, 'G', page * Math.max(1, ng), ng))
    .concat(take(tPool, () => 1, seed, 'T', page * Math.max(1, nt), nt));

  // ตัดเพลงซ้ำ แล้วสลับลำดับให้ปนกัน
  const seen = {}, uniq = [];
  picked.forEach(x => { const k = keyOf(x); if (!seen[k]) { seen[k] = 1; uniq.push(Object.assign({}, x)); } });
  const mixed = wshuffle(uniq, () => 1, rand);

  await enrich(mixed, cc);
  return mixed.filter(x => x.pv && isOriginal(x)).map(x => { const p = pub(x); delete p._id; delete p._t; return p; });
}

/* ---------- หา YouTube id (ต้องตรงเพลง ไม่ตรง = ไม่เอา) ---------- */
const baseTitle = s => String(s || '').replace(/\s*[(\[].*?[)\]]/g, '').trim() || String(s || '');
const unesc = s => { try { return JSON.parse('"' + s + '"'); } catch (e) { return s; } };
const unhtml = s => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

// ช่องต้นฉบับ: ช่อง "ศิลปิน - Topic", ช่องของศิลปินเอง หรือช่องค่ายที่ยืนยันแล้วและระบุว่า Official
function isOfficial(v, names) {
  const ch = flatName(String(v.channel || '').replace(/\s*-\s*topic$|vevo$|\s*\b(?:official|music|channel)\b|ออฟฟิเชียล/gi, ''));
  if (names.includes(ch)) return true;
  return !!v.verified && /official/i.test(v.title) && names.some(n => flatName(v.title).includes(n));
}

function pickVideo(list, want) {
  if (!want.t) return '';
  const song = flatName(baseTitle(want.t));
  const names = [want.a].concat(String(want.f || '').split(', ')).map(flatName).filter(Boolean);
  const vers = verOf(want.t).split(',');
  let best = '', top = -1;
  list.forEach((v, i) => {
    const title = flatName(v.title), who = title + flatName(v.channel);
    if (!song || !title.includes(song)) return;                        // ชื่อเพลงต้องตรง
    if (verOf(v.title).split(',').some(w => w && !vers.includes(w))) return; // ไม่เอา cover/remix/live
    const artist = names.some(n => who.includes(n));
    const gap = want.len && v.len ? Math.abs(v.len - want.len) : null;
    if (!isOfficial(v, names)) return;                                  // ต้นฉบับเท่านั้น
    if (gap !== null && gap > 5) return;                               // ความยาวต่าง = คนละเวอร์ชัน/มีอินโทร MV
    const sc = (/-\s*topic$/i.test(v.channel) ? 8 : 0) + (artist ? 6 : 0) + (gap === null ? 0 : gap <= 3 ? 4 : gap <= 15 ? 2 : 0) + (/official|topic/i.test(v.title + ' ' + v.channel) ? 1 : 0) + (10 - i) / 20;
    if (sc > top) { top = sc; best = v.id; }
  });
  return best;
}

// ใช้เฉพาะเมื่อ pickVideo หาไม่เจอ: ยังต้องชื่อเพลงตรง และไม่ใช่ cover/remix/live
//   รอบ 1: ช่องต้นฉบับ แต่ความยาวต่างได้ไม่เกิน 60 วิ (เช่น MV มีอินโทร)
//   รอบ 2: ช่องอื่น ต้องมีชื่อศิลปิน และความยาวต่างไม่เกิน 3 วิ
const ALTERED = /bass ?boost|\b(?:1 ?hour|loop|piano|guitar|drum|dance|concert|fan ?cam|teaser|preview|shorts?)\b|ชั่วโมง|เปียโน|กีตาร์/i;
function pickLoose(list, want) {
  if (!want.t) return '';
  const song = flatName(baseTitle(want.t));
  const names = [want.a].concat(String(want.f || '').split(', ')).map(flatName).filter(Boolean);
  const vers = verOf(want.t).split(',');
  const ok = list.filter(v => song && flatName(v.title).includes(song)
    && !verOf(v.title).split(',').some(w => w && !vers.includes(w))
    && !(ALTERED.test(v.title) && !ALTERED.test(want.t)));
  const gap = v => (want.len && v.len ? Math.abs(v.len - want.len) : null);
  const closest = l => l.sort((a, b) => (gap(a) === null ? 99 : gap(a)) - (gap(b) === null ? 99 : gap(b)))[0];
  const hit = closest(ok.filter(v => isOfficial(v, names) && (gap(v) === null || gap(v) <= 60)))
    || closest(ok.filter(v => gap(v) !== null && gap(v) <= 3 && names.some(n => flatName(v.title + v.channel).includes(n))));
  return hit ? hit.id : '';
}

async function ytApi(q, key) {
  const r = await fx('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=' + encodeURIComponent(q) + '&key=' + key);
  if (!r.ok) return [];
  const j = await r.json();
  const list = (j.items || []).map(x => ({ id: x.id && x.id.videoId, title: unhtml(x.snippet && x.snippet.title), channel: unhtml(x.snippet && x.snippet.channelTitle), len: 0 })).filter(x => x.id);
  if (!list.length) return list;
  const d = await fx('https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=' + list.map(x => x.id).join(',') + '&key=' + key);
  if (!d.ok) return [];
  ((await d.json()).items || []).forEach(v => {
    const m = String((v.contentDetails && v.contentDetails.duration) || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    const hit = list.find(x => x.id === v.id);
    if (m && hit) hit.len = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  });
  return list;
}

async function ytPage(q) {
  const r = await fx('https://www.youtube.com/results?hl=en&sp=EgIQAQ%253D%253D&search_query=' + encodeURIComponent(q), {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' }
  }, 6000);
  if (!r.ok) return [];
  const h = await r.text();
  return h.split('"videoRenderer":{').slice(1, 13).map(c => {
    const id = (c.match(/^"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1];
    const title = (c.match(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/) || [])[1];
    const channel = (c.match(/"ownerText":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/) || [])[1];
    const time = (c.match(/"lengthText":\{.*?"simpleText":"([\d:]+)"/) || [])[1] || '';
    const verified = /BADGE_STYLE_TYPE_VERIFIED/.test(c.split('"videoId":"').slice(0, 40).join(''));
    return { id, verified, title: unesc(title || ''), channel: unesc(channel || ''), len: time.split(':').reduce((s, n) => s * 60 + (+n || 0), 0) };
  }).filter(x => x.id);
}

function ytFind(q, want) {
  return cached('yt:' + [q, want.t, want.a, want.len].join('|'), 6 * 3600e3, async () => {
    const key = process.env.YOUTUBE_API_KEY;
    let seen = [];
    if (key) {
      seen = await ytApi(q, key).catch(() => []);
      const id = pickVideo(seen, want);
      if (id) return id;
    }
    const page = await ytPage(q).catch(() => []);
    const first = pickVideo(page, want);
    if (first) return first;
    // ยังไม่เจอ: ค้นเพิ่มด้วยคำค้นอื่น แล้วค่อยผ่อนเกณฑ์
    const base = (baseTitle(want.t) + ' ' + (want.a || '')).trim();
    const more = want.t ? await Promise.all([base + ' official audio', base + ' topic'].map(s => ytPage(s).catch(() => []))) : [];
    const extra = more.flat();
    return pickVideo(extra, want) || pickLoose(seen.concat(page, extra), want);
  });
}

const ccOf = (req) => {
  const h = String((req.headers && (req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'])) || '').trim().toUpperCase();
  const q = String((req.query && req.query.cc) || '').trim().toUpperCase();
  const ok = s => /^[A-Z]{2}$/.test(s) && s !== 'XX' && s !== 'T1';
  return ok(h) ? h : ok(q) ? q : 'US';
};

module.exports = async (req, res) => {
  const Q = req.query || {};
  const q = String(Q.q || '').trim().slice(0, 100);
  const sp = String(Q.sp || '').trim().slice(0, 120);
  const y = String(Q.yt || '').trim().slice(0, 120);
  const cache = (s) => res.setHeader('Cache-Control', s ? 's-maxage=' + s + ', stale-while-revalidate=' + s * 2 : 'no-store');
  try {
    if (Q.top) { cache(900); return res.status(200).json({ items: await topGlobal() }); }
    if (Q.fy) {
      cache(0);
      const cc = ccOf(req);
      const ar = String(Q.ar || '').split('|').map(s => s.trim().slice(0, 40)).filter(Boolean).slice(0, 6);
      const items = await forYou({ cc, ar, seed: String(Q.seed || '').slice(0, 40), page: parseInt(Q.page, 10) || 0, n: parseInt(Q.n, 10) || 25 });
      return res.status(200).json({ items, cc });
    }
    if (sp) { let id = ''; try { id = await spFind(sp); } catch (e) { id = ''; } cache(id ? 300 : 0); return res.status(200).json({ id }); }
    if (y) { const text = k => String(Q[k] || '').trim().slice(0, 120);
      const id = await ytFind(y, { t: text('t'), a: text('a'), f: text('f'), len: parseInt(Q.len, 10) || 0 }); cache(id ? 86400 : 0); return res.status(200).json({ id }); }
    if (!q) { cache(0); return res.status(400).json({ error: 'missing q' }); }
    cache(300);
    return res.status(200).json({ items: await searchAll(q, ccOf(req)) });
  } catch (e) {
    cache(0);
    return res.status(500).json({ error: String((e && e.message) || e).slice(0, 100) });
  }
};

