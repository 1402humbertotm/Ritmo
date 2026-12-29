/* Guarda os dados neste navegador (localStorage), no lugar do banco do Claude.
   Para usar um banco online, troque estas funcoes por chamadas ao seu servico. */
(() => {
  const PRE = 'ritmo:', FOTO = 'ritmo-foto:';
  const ouvintes = new Set();
  const avisar = () => ouvintes.forEach(f => f());
  const ler = c => { try { return JSON.parse(localStorage.getItem(PRE + c)); } catch { return null; } };
  const gravar = (k, v) => {
    try { localStorage.setItem(k, v); } catch { throw { code: 'quota_exceeded', message: 'Sem espaço no navegador' }; }
  };
  const db = {
    doc: caminho => ({
      async set(dados) { gravar(PRE + caminho, JSON.stringify(dados)); avisar(); },
      async delete() { localStorage.removeItem(PRE + caminho); avisar(); }
    }),
    collection: col => ({
      onSnapshot(cb) {
        const f = () => {
          const docs = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i), ini = PRE + col + '/';
            if (!k.startsWith(ini) || k.slice(ini.length).includes('/')) continue;
            const v = ler(k.slice(PRE.length));
            if (v) docs.push({ id: k.slice(ini.length), data: () => v });
          }
          cb({ docs, metadata: { fromCache: false } });
        };
        ouvintes.add(f);
        setTimeout(f);
        return () => ouvintes.delete(f);
      }
    })
  };
  const assets = {
    async upload(arquivo) {
      const url = await new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(arquivo); });
      const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      gravar(FOTO + id, url);
      return { id };
    },
    async delete(id) { localStorage.removeItem(FOTO + id); return { deleted: true }; }
  };
  window.fotoUrl = id => localStorage.getItem(FOTO + id) || '';
  addEventListener('storage', e => { if (!e.key || e.key.startsWith(PRE)) avisar(); });
  const partes = { db, assets, user: { id: async () => 'local' } };
  window.claude = { use: async n => partes[n] ?? null };
})();
