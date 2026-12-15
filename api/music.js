// Vercel Serverless Function: /api/music
//   GET /api/music?q=ชื่อเพลง      -> ค้นหาเพลง (Spotify ถ้าตั้งค่าคีย์ไว้ ไม่งั้นใช้ iTunes)
//   GET /api/music?top=1           -> เพลงมาแรงในไทย (Apple Music)
//   GET /api/music?sp=ชื่อเพลง ศิลปิน -> หา Spotify track id สำหรับเล่นด้วยตัวเล่น Spotify
//   GET /api/music?yt=ชื่อเพลง ศิลปิน -> หา YouTube video id สำหรับเล่นเสียง
// Environment Variables (ไม่บังคับทั้งหมด):
//   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET  -> ค้นหาจาก Spotify
//   YOUTUBE_API_KEY                           -> หาเสียงด้วย YouTube Data API (ถ้าไม่ตั้ง จะค้นจากหน้าเว็บ YouTube แทน)
let TK = { t: '', e: 0 };

async function spToken() {
  const id = process.env.SPOTIFY_CLIENT_ID, sec = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !sec) return '';
  if (TK.t && Date.now() < TK.e) return TK.t;
  const r = await fetch('https://accounts.spotify.com/api/token', {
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
  const r = await fetch('https://api.spotify.com/v1/search?type=track&limit=' + (n || 10) + '&offset=' + (off || 0) + '&q=' + encodeURIComponent(q), {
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
      pv: '',
      links: { spotify: (x.external_urls || {}).spotify || '' }
    };
  }).filter(x => x.links.spotify);
}

function mapItunes(rs) {
  return (rs || []).map(x => {
    const ar = String(x.artistName || '').split(/\s*(?:,|&|feat\.?|ft\.?)\s+/i).filter(Boolean);
    return {
      t: x.trackName,
      a: ar[0] || '',
      f: ar.slice(1).join(', '),
      img: String(x.artworkUrl100 || '').replace('100x100', '300x300'),
      len: Math.round((x.trackTimeMillis || 0) / 1000),
      pv: x.previewUrl || '',
      links: { apple: x.trackViewUrl || '' },
      _id: String(x.trackId || '')
    };
  }).filter(x => x.t && x.links.apple);
}

async function searchItunes(q) {
  const r = await fetch('https://itunes.apple.com/search?media=music&entity=song&limit=20&country=TH&term=' + encodeURIComponent(q));
  if (!r.ok) throw new Error('itunes ' + r.status);
  const j = await r.json();
  return mapItunes(j.results).map(({ _id, ...x }) => x);
}

const norm = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{N}]/gu, '');

// หาไฟล์ตัวอย่างเสียง 30 วิ จาก iTunes ให้เพลงที่มาจาก Spotify
async function pvFor(t, a) {
  try {
    const r = await fetch('https://itunes.apple.com/search?media=music&entity=song&limit=3&country=TH&term=' + encodeURIComponent(t + ' ' + a));
    if (!r.ok) return '';
    const j = await r.json();
    const n = norm(t);
    const hit = (j.results || []).find(x => x.previewUrl && (norm(x.trackName) === n || norm(x.trackName).includes(n) || n.includes(norm(x.trackName))));
    return hit ? hit.previewUrl : '';
  } catch (e) { return ''; }
}

async function spFind(q) {
  const tk = await spToken();
  if (!tk) return '';
  const r = await fetch('https://api.spotify.com/v1/search?type=track&limit=1&q=' + encodeURIComponent(q), {
    headers: { Authorization: 'Bearer ' + tk }
  });
  if (!r.ok) return '';
  const j = await r.json();
  const x = j.tracks && j.tracks.items && j.tracks.items[0];
  return x && x.id ? x.id : '';
}

const GQ = ['top hits 2026', 'year:2026', 'pop', 'hip hop', 'k-pop', 'latin', 'dance electronic', 'rock', 'r&b', 'indie', 'เพลงไทยฮิต', 'j-pop', 'afrobeats', 'country'];

function mix(lists, cap) {
  const out = [], seen = {};
  for (let i = 0; out.length < cap; i++) {
    let any = false;
    for (const l of lists) {
      if (i < l.length) {
        any = true;
        const k = l[i].links.spotify;
        if (!seen[k]) { seen[k] = 1; out.push(l[i]); }
      }
    }
    if (!any) break;
  }
  return out.slice(0, cap);
}

async function spGlobal() {
  const tk = await spToken();
  if (!tk) return null;
  const lists = await Promise.all(GQ.map(q => searchSpotify(q, 10, 0).catch(() => [])));
  return mix(lists.map(l => l || []), 80);
}

async function top() {
  try { const g = await spGlobal(); if (g && g.length) return g; } catch (e) { /* ใช้ชาร์ต Apple แทน */ }
  try {
    const r = await fetch('https://rss.applemarketingtools.com/api/v2/th/music/most-played/25/songs.json');
    if (r.ok) {
      const j = await r.json();
      const ids = ((j.feed && j.feed.results) || []).map(x => String(x.id)).filter(Boolean);
      if (ids.length) {
        const l = await fetch('https://itunes.apple.com/lookup?country=TH&id=' + ids.join(','));
        if (l.ok) {
          const k = await l.json();
          const m = mapItunes(k.results).sort((x, y) => ids.indexOf(x._id) - ids.indexOf(y._id)).map(({ _id, ...x }) => x);
          if (m.length) return m;
        }
      }
    }
  } catch (e) { /* ใช้ค้นหาแทน */ }
  try { const sp = await searchSpotify('เพลงไทยฮิต'); if (sp && sp.length) return sp; } catch (e) { /* ใช้ iTunes แทน */ }
  return searchItunes('เพลงฮิต');
}

async function ytFind(q) {
  q = q + ' official audio';
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    const r = await fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=1&q=' + encodeURIComponent(q) + '&key=' + key);
    if (r.ok) {
      const j = await r.json();
      const id = j.items && j.items[0] && j.items[0].id && j.items[0].id.videoId;
      if (id) return id;
    }
  }
  const r = await fetch('https://www.youtube.com/results?hl=en&sp=EgIQAQ%253D%253D&search_query=' + encodeURIComponent(q), {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' }
  });
  if (!r.ok) return '';
  const h = await r.text();
  const m = h.match(/"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"/);
  return m ? m[1] : '';
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  const q = String((req.query && req.query.q) || '').trim().slice(0, 100);
  const sp = String((req.query && req.query.sp) || '').trim().slice(0, 120);
  const y = String((req.query && req.query.yt) || '').trim().slice(0, 120);
  try {
    if (req.query && req.query.top) return res.status(200).json({ items: await top() });
    if (sp) { let id = ''; try { id = await spFind(sp); } catch (e) { id = ''; } return res.status(200).json({ id }); }
    if (y) return res.status(200).json({ id: await ytFind(y) });
    if (!q) return res.status(400).json({ error: 'missing q' });
    let items = null;
    try {
      const pg = await Promise.all([searchSpotify(q, 10, 0), searchSpotify(q, 10, 10).catch(() => [])]);
      items = pg[0] ? mix([pg[0], pg[1] || []].map(l => l), 20) : null;
    } catch (e) { items = null; }
    if (!items) items = await searchItunes(q);
    return res.status(200).json({ items });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e).slice(0, 100) });
  }
};
