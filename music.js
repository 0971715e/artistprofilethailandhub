// Vercel Serverless Function: /api/music
//   GET /api/music?q=ชื่อเพลง      -> ค้นหาเพลง (Spotify ถ้าตั้งค่าคีย์ไว้ ไม่งั้นใช้ iTunes)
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

async function searchSpotify(q) {
  const tk = await spToken();
  if (!tk) return null;
  const r = await fetch('https://api.spotify.com/v1/search?type=track&limit=8&q=' + encodeURIComponent(q), {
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
      links: { spotify: (x.external_urls || {}).spotify || '' }
    };
  }).filter(x => x.links.spotify);
}

async function searchItunes(q) {
  const r = await fetch('https://itunes.apple.com/search?media=music&entity=song&limit=8&country=TH&term=' + encodeURIComponent(q));
  if (!r.ok) throw new Error('itunes ' + r.status);
  const j = await r.json();
  return (j.results || []).map(x => {
    const ar = String(x.artistName || '').split(/\s*(?:,|&|feat\.?|ft\.?|x)\s+/i).filter(Boolean);
    return {
      t: x.trackName,
      a: ar[0] || '',
      f: ar.slice(1).join(', '),
      img: String(x.artworkUrl100 || '').replace('100x100', '300x300'),
      len: Math.round((x.trackTimeMillis || 0) / 1000),
      links: { apple: x.trackViewUrl || '' }
    };
  }).filter(x => x.t && x.links.apple);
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
  const y = String((req.query && req.query.yt) || '').trim().slice(0, 120);
  try {
    if (y) return res.status(200).json({ id: await ytFind(y) });
    if (!q) return res.status(400).json({ error: 'missing q' });
    let items = null;
    try { items = await searchSpotify(q); } catch (e) { items = null; }
    if (!items) items = await searchItunes(q);
    return res.status(200).json({ items });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e).slice(0, 100) });
  }
};
