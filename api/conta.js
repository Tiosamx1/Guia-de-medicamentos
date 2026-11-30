// Dados na nuvem para contas Google do EnfBase.
// Cada pedido precisa trazer o token de login do Google; o servidor confere o token com o Google
// antes de ler, gravar ou apagar. Os arquivos ficam num armazenamento privado (Vercel Blob).
const crypto = require('crypto');
const { put, get, del } = require('@vercel/blob');

const CLIENT_ID = '42357320461-66b6bd40pfaqoaolkg86r76tvfo58eq3.apps.googleusercontent.com';
const MAX_BYTES = 300 * 1024;

async function verifyGoogle(token) {
  if (!token || token.length > 4096) return null;
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token));
  if (!r.ok) return null;
  const p = await r.json();
  const issOk = p.iss === 'accounts.google.com' || p.iss === 'https://accounts.google.com';
  if (p.aud !== CLIENT_ID || !issOk || !p.sub || Number(p.exp) * 1000 < Date.now()) return null;
  return p;
}

const keyFor = sub => 'contas/' + crypto.createHash('sha256').update('enfbase:' + sub).digest('hex') + '.json';

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BYTES) throw new Error('grande'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function clean(b) {
  const prof = b && b.profile || {};
  const s = b && b.S || {};
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  return {
    v: 1,
    updated: Number(b && b.updated) || Date.now(),
    profile: { name: str(prof.name, 120), role: str(prof.role, 60), other: str(prof.other, 120) },
    S: {
      fav: Array.isArray(s.fav) ? s.fav.filter(x => typeof x === 'string').slice(0, 500) : [],
      stats: s.stats && typeof s.stats === 'object' ? s.stats : {},
      hist: Array.isArray(s.hist) ? s.hist.slice(-30) : [],
      drug: s.drug && typeof s.drug === 'object' ? s.drug : {}
    }
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const auth = req.headers.authorization || '';
    const user = await verifyGoogle(auth.startsWith('Bearer ') ? auth.slice(7) : '');
    if (!user) return res.status(401).json({ erro: 'Login do Google inválido ou expirado. Entre de novo.' });
    const key = keyFor(user.sub);

    if (req.method === 'GET') {
      const f = await get(key, { access: 'private', useCache: false });
      if (!f) return res.status(200).json({ data: null });
      const txt = await new Response(f.stream).text();
      return res.status(200).json({ data: JSON.parse(txt) });
    }
    if (req.method === 'PUT') {
      const body = await readBody(req);
      const data = JSON.stringify(clean(body));
      if (Buffer.byteLength(data) > MAX_BYTES) return res.status(413).json({ erro: 'Dados grandes demais.' });
      await put(key, data, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'DELETE') {
      await del(key).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, PUT, DELETE');
    return res.status(405).json({ erro: 'Método não permitido.' });
  } catch (e) {
    return res.status(500).json({ erro: 'Não foi possível acessar seus dados agora. Tente mais tarde.' });
  }
};
