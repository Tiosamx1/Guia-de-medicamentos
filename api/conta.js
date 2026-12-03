// Contas e dados na nuvem do EnfBase.
// - Contas Google: o token de login do Google é conferido com o Google e trocado por uma sessão
//   assinada do EnfBase (HMAC), válida por 90 dias.
// - Contas com nome de usuário: o servidor confere a senha (guardada só como hash scrypt com salt)
//   e devolve um token de sessão assinado (HMAC), válido por 90 dias.
// Tudo fica num armazenamento privado (Vercel Blob).
const crypto = require('crypto');
const { put, get, del } = require('@vercel/blob');

const CLIENT_ID = '42357320461-66b6bd40pfaqoaolkg86r76tvfo58eq3.apps.googleusercontent.com';
const MAX_BYTES = 300 * 1024;
const TOKEN_DAYS = 90;
const MAX_FAILS = 5, LOCK_MIN = 10;
const USER_RE = /^[a-z0-9._]{3,20}$/;

// chave de assinatura derivada do token do Blob (segredo que já existe no projeto)
const signKey = () => crypto.createHash('sha256').update('enfbase-sessao:' + (process.env.BLOB_READ_WRITE_TOKEN || '')).digest();
const b64u = b => Buffer.from(b).toString('base64url');

function makeToken(user, ver) {
  const p = b64u(JSON.stringify({ u: user, v: ver, exp: Date.now() + TOKEN_DAYS * 864e5 }));
  const s = crypto.createHmac('sha256', signKey()).update(p).digest('base64url');
  return 'u1.' + p + '.' + s;
}
function makeGToken(sub) {
  const p = b64u(JSON.stringify({ g: sub, exp: Date.now() + TOKEN_DAYS * 864e5 }));
  return 'g1.' + p + '.' + crypto.createHmac('sha256', signKey()).update('g:' + p).digest('base64url');
}
function checkGToken(t) {
  const m = /^g1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(t || '');
  if (!m) return null;
  const s = crypto.createHmac('sha256', signKey()).update('g:' + m[1]).digest();
  const got = Buffer.from(m[2], 'base64url');
  if (got.length !== s.length || !crypto.timingSafeEqual(got, s)) return null;
  try { const p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); return p.exp > Date.now() && typeof p.g === 'string' && p.g ? p : null; } catch (e) { return null; }
}
function checkToken(t) {
  const m = /^u1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(t || '');
  if (!m) return null;
  const s = crypto.createHmac('sha256', signKey()).update(m[1]).digest();
  const got = Buffer.from(m[2], 'base64url');
  if (got.length !== s.length || !crypto.timingSafeEqual(got, s)) return null;
  try { const p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); return p.exp > Date.now() && USER_RE.test(p.u) ? p : null; } catch (e) { return null; }
}

async function verifyGoogle(token) {
  if (!token || token.length > 4096) return null;
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token));
  if (!r.ok) return null;
  const p = await r.json();
  const issOk = p.iss === 'accounts.google.com' || p.iss === 'https://accounts.google.com';
  if (p.aud !== CLIENT_ID || !issOk || !p.sub || Number(p.exp) * 1000 < Date.now()) return null;
  return p;
}

const h = s => crypto.createHash('sha256').update(s).digest('hex');
const dataKey = id => 'contas/' + h('enfbase:' + id) + '.json';        // id = sub do Google ou 'u:' + usuário
const authKey = user => 'usuarios/' + h('enfbase-usuario:' + user) + '.json';

async function readJson(key) {
  const f = await get(key, { access: 'private', useCache: false });
  if (!f) return null;
  return JSON.parse(await new Response(f.stream).text());
}
const writeJson = (key, obj, overwrite = true) => put(key, JSON.stringify(obj), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: overwrite });

const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? no(e) : ok(k.toString('hex'))));

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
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

async function cadastro(req, res) {
  const b = await readBody(req);
  const user = String(b.user || '').trim().toLowerCase(), pass = String(b.pass || '');
  if (!USER_RE.test(user)) return res.status(400).json({ erro: 'Nome de usuário inválido: use de 3 a 20 caracteres, só letras, números, ponto ou _.' });
  if (pass.length < 4 || pass.length > 200) return res.status(400).json({ erro: 'Senha inválida.' });
  const salt = crypto.randomBytes(16).toString('hex');
  const rec = { user, salt, hash: await scrypt(pass, salt), ver: 1, created: Date.now(), fails: 0, lock: 0 };
  try { await writeJson(authKey(user), rec, false); }
  catch (e) { return res.status(409).json({ erro: 'Esse nome de usuário já está em uso. Escolha outro.' }); }
  const data = clean(b);
  await writeJson(dataKey('u:' + user), data);
  return res.status(201).json({ token: makeToken(user, rec.ver) });
}

async function entrar(req, res) {
  const b = await readBody(req);
  const user = String(b.user || '').trim().toLowerCase(), pass = String(b.pass || '');
  if (!USER_RE.test(user) || !pass) return res.status(400).json({ erro: 'Preencha o nome de usuário e a senha.' });
  const rec = await readJson(authKey(user));
  if (!rec) return res.status(404).json({ erro: 'Não existe conta com esse nome de usuário.' });
  if (rec.lock && rec.lock > Date.now()) return res.status(429).json({ erro: 'Muitas tentativas erradas. Espere alguns minutos e tente de novo.' });
  const calc = await scrypt(pass, rec.salt);
  const ok = crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(rec.hash, 'hex'));
  if (!ok) {
    rec.fails = (rec.fails || 0) + 1;
    if (rec.fails >= MAX_FAILS) { rec.fails = 0; rec.lock = Date.now() + LOCK_MIN * 60e3; }
    await writeJson(authKey(user), rec);
    return res.status(401).json({ erro: 'Senha incorreta. Confira e tente de novo.' });
  }
  if (rec.fails || rec.lock) { rec.fails = 0; rec.lock = 0; await writeJson(authKey(user), rec); }
  return res.status(200).json({ token: makeToken(user, rec.ver || 1), data: await readJson(dataKey('u:' + user)) });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const acao = (req.query && req.query.acao) || new URL(req.url, 'http://x').searchParams.get('acao');
    if (req.method === 'POST' && acao === 'cadastro') return await cadastro(req, res);
    if (req.method === 'POST' && acao === 'entrar') return await entrar(req, res);

    const auth = req.headers.authorization || '';
    const tok = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    // login com Google: troca o token do Google (válido por 1 h) por uma sessão do EnfBase de 90 dias
    if (req.method === 'POST' && acao === 'google') {
      const g = await verifyGoogle(tok);
      if (!g) return res.status(401).json({ erro: 'Login do Google inválido ou expirado. Entre de novo.' });
      return res.status(200).json({ token: makeGToken(g.sub) });
    }
    let id = null, local = null;
    if (tok.startsWith('g1.')) {
      const p = checkGToken(tok);
      if (!p) return res.status(401).json({ erro: 'Sessão expirada. Entre de novo com o Google.' });
      id = p.g;
    } else if (tok.startsWith('u1.')) {
      const p = checkToken(tok);
      if (p) { const rec = await readJson(authKey(p.u)); if (rec && (rec.ver || 1) === p.v) { id = 'u:' + p.u; local = p.u; } }
      if (!id) return res.status(401).json({ erro: 'Sessão expirada. Entre de novo com seu nome de usuário e senha.' });
    } else {
      const g = await verifyGoogle(tok);
      if (!g) return res.status(401).json({ erro: 'Login do Google inválido ou expirado. Entre de novo.' });
      id = g.sub;
    }
    const key = dataKey(id);

    if (req.method === 'GET') return res.status(200).json({ data: await readJson(key) });
    if (req.method === 'PUT') {
      const data = JSON.stringify(clean(await readBody(req)));
      if (Buffer.byteLength(data) > MAX_BYTES) return res.status(413).json({ erro: 'Dados grandes demais.' });
      await put(key, data, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'DELETE') {
      await del(key).catch(() => {});
      if (local) await del(authKey(local)).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, PUT, DELETE, POST');
    return res.status(405).json({ erro: 'Método não permitido.' });
  } catch (e) {
    return res.status(500).json({ erro: 'Não foi possível acessar seus dados agora. Tente mais tarde.' });
  }
};
