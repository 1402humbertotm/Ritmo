/* Guarda os dados no Neon: login (Neon Auth), banco (Data API) e fotos (tabela ritmo_fotos).
   Não há segredo aqui. Quem protege os dados são as regras do banco (neon.sql). */
(() => {
  // O login passa por /auth (veja vercel.json), para o cookie ser do próprio site e funcionar também no iPhone
  const AUTH = '/auth';
  const DADOS = 'https://ep-aged-unit-b6ccbbsi.apirest.c-2.sa-east-1.aws.neon.tech/neondb/rest/v1';

  let eu = null, jwt = '', expira = 0;

  async function http(url, { metodo = 'GET', corpo, cabecalhos = {} } = {}) {
    let r;
    try {
      r = await fetch(url, { method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo), credentials: url.startsWith(AUTH) ? 'include' : 'omit',
        headers: { ...(corpo === undefined ? {} : { 'content-type': 'application/json' }), ...cabecalhos } });
    } catch { throw { code: 'unavailable', message: 'Sem conexão' }; }
    const texto = await r.text(); let j = null; try { j = texto ? JSON.parse(texto) : null; } catch {}
    if (!r.ok) throw { code: r.status >= 500 ? 'unavailable' : 'upstream_error', status: r.status, motivo: j?.code || '', message: j?.message || 'Falha no servidor' };
    return { j, r };
  }
  const auth = (caminho, corpo) => http(AUTH + caminho, corpo === undefined ? {} : { metodo: 'POST', corpo });

  // Lê a sessão (cookie) e pega o passe de 15 minutos usado pelo banco
  async function sessao() {
    const { j, r } = await auth('/get-session');
    if (!j?.user) { eu = null; jwt = ''; return null; }
    eu = j.user;
    jwt = r.headers.get('set-auth-jwt') || (await auth('/token')).j.token;
    expira = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000;
    return eu;
  }
  let renovando = null;
  async function passe() {
    if (expira - Date.now() > 60000) return jwt;
    renovando ??= sessao().then(u => { if (!u) { location.reload(); throw { code: 'upstream_error' }; } return jwt; }).finally(() => { renovando = null; });
    return renovando;
  }
  const api = async (caminho, op = {}) => (await http(DADOS + caminho, { ...op, cabecalhos: { ...op.cabecalhos, authorization: 'Bearer ' + await passe() } })).j;

  /* ---------- fotos ---------- */
  const fotos = new Map();
  // A tela pede a foto na hora, então elas são baixadas antes de avisar a tela
  async function carregarFotos(docs) {
    const faltam = [...new Set(docs.flatMap(d => [d?.photo, d?.img, ...Object.values(d?.accs || {}).map(a => a?.photo)]))].filter(id => /^[a-z0-9]{8,64}$/.test(id || '') && !fotos.has(id));
    for (let i = 0; i < faltam.length; i += 20) (await api(`/ritmo_fotos?select=id,dados&id=in.(${faltam.slice(i, i + 20).join(',')})`)).forEach(f => fotos.set(f.id, f.dados));
  }
  const assets = {
    async upload(arquivo) {
      const id = 'f' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      const dados = await new Promise((ok, erro) => { const l = new FileReader(); l.onload = () => ok(l.result); l.onerror = erro; l.readAsDataURL(arquivo); });
      await api('/ritmo_fotos', { metodo: 'POST', corpo: { id, dados } });
      fotos.set(id, dados);
      return { id };
    },
    async delete(id) { await api('/ritmo_fotos?id=eq.' + encodeURIComponent(id), { metodo: 'DELETE' }); fotos.delete(id); return { deleted: true }; }
  };
  window.fotoUrl = id => fotos.get(id) || '';

  /* ---------- banco ---------- */
  const colecoes = new Map();
  const colecao = nome => {
    if (!colecoes.has(nome)) colecoes.set(nome, { nome, docs: new Map(), ouvintes: new Set(), ultimo: null, versao: 0, pendentes: 0, carregada: false });
    return colecoes.get(nome);
  };
  const foto = c => ({ docs: [...c.docs].map(([id, v]) => ({ id, data: () => structuredClone(v) })), metadata: { fromCache: false } });
  // Só avisa a tela quando algo mudou de verdade
  const avisar = c => {
    const agora = JSON.stringify([...c.docs].sort(([a], [b]) => (a < b ? -1 : 1)));
    if (agora === c.ultimo) return;
    c.ultimo = agora; c.ouvintes.forEach(o => o.ok(foto(c)));
  };
  async function buscar(c) {
    if (!eu) { c.carregada = true; avisar(c); return; }
    const versao = c.versao;
    try {
      const linhas = [];
      for (;;) {
        const parte = await api(`/ritmo_docs?select=path,dados&col=eq.${encodeURIComponent(c.nome)}&order=path&limit=1000&offset=${linhas.length}`);
        linhas.push(...parte); if (parte.length < 1000) break;
      }
      await carregarFotos(linhas.map(l => l.dados));
      // Se algo foi gravado no meio da busca, esta resposta está velha
      if (versao !== c.versao || c.pendentes) { if (!c.carregada) setTimeout(() => buscar(c), 300); return; }
      c.docs = new Map(linhas.map(l => [l.path.slice(c.nome.length + 1), l.dados]));
      c.carregada = true; avisar(c);
    } catch (e) {
      if (!c.carregada) { c.ouvintes.forEach(o => o.erro?.(e)); setTimeout(() => buscar(c), 5000); }
    }
  }
  async function alterar(caminho, dados) {
    const i = caminho.lastIndexOf('/'), c = colecao(caminho.slice(0, i)), id = caminho.slice(i + 1);
    c.versao++; c.pendentes++;
    dados === null ? c.docs.delete(id) : c.docs.set(id, structuredClone(dados));
    if (c.carregada) avisar(c);
    try {
      if (dados === null) await api('/ritmo_docs?path=eq.' + encodeURIComponent(caminho), { metodo: 'DELETE' });
      else await api('/ritmo_docs?on_conflict=path', { metodo: 'POST', cabecalhos: { prefer: 'resolution=merge-duplicates,return=minimal' }, corpo: { path: caminho, col: c.nome, dados } });
    } catch (e) {
      setTimeout(() => buscar(c), 100); throw e;
    } finally { c.versao++; c.pendentes--; }
  }
  const db = {
    doc: caminho => ({ set: dados => alterar(caminho, dados), delete: () => alterar(caminho, null) }),
    collection: nome => ({
      onSnapshot(ok, erro) {
        const c = colecao(nome), o = { ok, erro };
        c.ouvintes.add(o);
        setTimeout(() => (c.carregada ? ok(foto(c)) : buscar(c)));
        return () => c.ouvintes.delete(o);
      }
    })
  };
  // Novidades dos amigos: consulta a cada 20 s com a aba aberta, e ao voltar para ela
  const atualizar = () => { if (!document.hidden && eu) colecoes.forEach(c => c.ouvintes.size && buscar(c)); };
  setInterval(atualizar, 20000);
  document.addEventListener('visibilitychange', atualizar);

  /* ---------- contas ---------- */
  const aleatorio = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  const traduzir = e => ({
    INVALID_EMAIL_OR_PASSWORD: 'E-mail ou senha incorretos.',
    INVALID_PASSWORD: 'A senha atual não confere.',
    USER_ALREADY_EXISTS: 'Já existe uma conta com esse e-mail. Toque em Entrar.',
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'Já existe uma conta com esse e-mail. Toque em Entrar.',
    PASSWORD_TOO_SHORT: 'Use pelo menos 8 caracteres na senha.',
    INVALID_TOKEN: 'Esse link venceu. Peça outro.',
    INVALID_ORIGIN: 'Este endereço ainda não foi liberado no Neon.'
  })[e.motivo] || (e.status === 429 ? 'Muitas tentativas. Espere um pouco.' : e.code === 'unavailable' ? 'Sem conexão. Tente de novo.' : 'Não deu certo. Tente de novo em instantes.');
  const tentar = async f => { try { return (await f()) || ''; } catch (e) { return traduzir(e); } };
  const aqui = () => location.origin + location.pathname;
  const semServidor = () => (location.protocol === 'file:' ? 'Para entrar, abra o site pelo endereço da internet (veja o LEIA-ME).' : '');

  // Cada função devolve '' quando dá certo, ou o texto do erro
  window.conta = {
    email: () => eu?.email || '',
    criar: (nome, email, senha) => semServidor() || tentar(async () => { await auth('/sign-up/email', { name: nome, email, password: senha }); location.reload(); }),
    entrar: (email, senha) => semServidor() || tentar(async () => { await auth('/sign-in/email', { email, password: senha }); location.reload(); }),
    recuperar: email => semServidor() || tentar(async () => { await auth('/request-password-reset', { email, redirectTo: aqui() }); }),
    trocarSenha: (atual, nova) => tentar(async () => { await auth('/change-password', { currentPassword: atual, newPassword: nova }); }),
    async sair() { try { await auth('/sign-out', {}); } catch {} location.reload(); }
  };

  // Link de "esqueci a senha"
  async function voltouDoEmail() {
    const q = new URLSearchParams(location.search), token = q.get('token');
    if (!token) return;
    history.replaceState(null, '', location.pathname + location.hash);
    const nova = prompt('Digite sua nova senha (pelo menos 8 caracteres):');
    if (!nova) return;
    try { await auth('/reset-password', { newPassword: nova, token }); alert('Senha trocada. Agora é só entrar.'); } catch (e) { alert(traduzir(e)); }
  }

  async function prepararPerfil(s) {
    const achou = await api('/ritmo_docs?select=path&path=eq.' + encodeURIComponent('profiles/' + s.id));
    if (achou.length) return;
    const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    await alterar(`data/users/${s.id}/look`, { onb: 0, k: 'look' });
    await alterar('profiles/' + s.id, { photo: '', bio: '', since: hoje, name: s.name || s.email.split('@')[0], code: aleatorio() });
  }
  const pronto = (async () => {
    if (location.protocol === 'file:') return 'visitante';
    await voltouDoEmail();
    for (let vez = 1; ; vez++) {
      try {
        if (!(await sessao())) return 'visitante';
        await prepararPerfil(eu); break;
      } catch {
        // Se o login não responder, mostra a tela de entrada em vez de carregar para sempre
        if (vez === 3) return 'visitante';
        await new Promise(r => setTimeout(r, vez * 1000));
      }
    }
    try { localStorage.setItem('ritmo-in', eu.id); } catch {}
    return eu.id;
  })();

  const partes = { db, assets, user: { id: () => pronto } };
  window.claude = { use: async n => partes[n] ?? null };
})();
