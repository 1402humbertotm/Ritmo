// Repassa o login para o Neon. Assim o cookie é do próprio site e funciona também no iPhone.
const NEON = 'https://ep-aged-unit-b6ccbbsi.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';

module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const caminho = url.searchParams.get('__p') || '';
  url.searchParams.delete('__p');
  url.searchParams.delete('caminho');
  if (!/^[a-z0-9\/_-]+$/i.test(caminho)) { res.statusCode = 404; return res.end(); }

  // Só estes cabeçalhos seguem adiante; o nome do servidor da Vercel não pode ir junto
  const cabecalhos = {};
  for (const h of ['content-type', 'cookie', 'origin', 'referer', 'user-agent']) if (req.headers[h]) cabecalhos[h] = req.headers[h];
  const comCorpo = req.method !== 'GET' && req.method !== 'HEAD';

  try {
    const r = await fetch(`${NEON}/${caminho}${url.search}`, {
      method: req.method, headers: cabecalhos, redirect: 'manual',
      body: comCorpo ? JSON.stringify(req.body || {}) : undefined,
    });
    res.statusCode = r.status;
    for (const h of ['content-type', 'location', 'set-auth-jwt']) if (r.headers.get(h)) res.setHeader(h, r.headers.get(h));
    const cookies = r.headers.getSetCookie().map(c => c.replace(/;\s*(Domain=[^;]*|Partitioned)/gi, ''));
    if (cookies.length) res.setHeader('set-cookie', cookies);
    res.setHeader('cache-control', 'no-store');
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch {
    res.statusCode = 502;
    res.end();
  }
};
