// Organizador do catálogo de ações (25/11/2026) — botão "Organizar ações" da aba Ações e Nichos
// do Dashboard Operacional (`src/components/OrganizarAcoes.tsx`).
//
// O produto do cliente (`products.name`) é texto e se liga à ação do catálogo (`product_catalog`)
// pelo NOME (LOWER(TRIM)); a ação aponta para o nicho (`product_catalog_folders`). Por isso:
//   • renomear uma ação renomeia também os produtos que usam aquele nome (numa transação);
//   • juntar A em B troca o nome dos produtos de A para B e apaga A do catálogo;
//   • produto com nome fora do catálogo aparece como "fora do catálogo" — é o "Sem nicho definido"
//     do dashboard, junto das ações do catálogo sem pasta.
// Tudo o que mexe em produto fica em `catalogo_acoes_log`.
// Quem pode alterar: superadmin, admin, diretor-* e gerente-* (os heads). Ver é livre.
import type { Express } from 'express';
import type { Pool, PoolClient } from 'pg';

const chave = (s: string) => String(s || '').trim().toLowerCase();

export async function setupCatalogoAcoesRoutes(app: Express, pool: Pool) {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS catalogo_acoes_log (
      id SERIAL PRIMARY KEY, acao TEXT NOT NULL, de TEXT, para TEXT, produtos_afetados INTEGER NOT NULL DEFAULT 0,
      autor TEXT, criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  } catch (e: any) {
    console.error('[catalogo-acoes] migração:', e?.message || e);
  }

  const quemE = async (req: any) => {
    const email = String(req.user?.email || '').toLowerCase();
    if (!email) return null;
    const u = (await pool.query('SELECT role FROM users WHERE LOWER(email) = $1', [email])).rows[0];
    const papel = String(u?.role || '');
    return { email, papel, pode: ['superadmin', 'admin'].includes(papel) || papel.startsWith('diretor') || papel.startsWith('gerente') };
  };
  const exigir = async (req: any, res: any) => {
    const q = await quemE(req);
    if (!q) { res.status(401).json({ error: 'Sem usuário' }); return null; }
    if (!q.pode) { res.status(403).json({ error: 'Só heads, diretores e admins organizam o catálogo' }); return null; }
    return q;
  };
  const log = (c: Pool | PoolClient, acao: string, de: string | null, para: string | null, n: number, autor: string) =>
    c.query(`INSERT INTO catalogo_acoes_log (acao, de, para, produtos_afetados, autor) VALUES ($1, $2, $3, $4, $5)`,
      [acao, de, para, n, autor]);

  // Tudo de uma vez: nichos com as ações, ações sem nicho e nomes de produto fora do catálogo
  app.get('/api/catalogo-acoes', async (req, res) => {
    try {
      const q = await quemE(req);
      const usos = (await pool.query(
        `SELECT LOWER(TRIM(name)) AS k, MIN(TRIM(name)) AS nome,
                COUNT(*) FILTER (WHERE COALESCE(status, '') <> 'Inativo')::int AS ativos, COUNT(*)::int AS total
           FROM products WHERE COALESCE(TRIM(name), '') <> '' GROUP BY 1`)).rows;
      const porChave = new Map(usos.map((u: any) => [u.k, u]));
      const pastas = (await pool.query(`SELECT id, name, order_index FROM product_catalog_folders ORDER BY order_index, name`)).rows;
      const acoes = (await pool.query(`SELECT id, name, folder_id FROM product_catalog ORDER BY name`)).rows
        .map((a: any) => ({ ...a, ativos: porChave.get(chave(a.name))?.ativos || 0, total: porChave.get(chave(a.name))?.total || 0 }));
      const noCatalogo = new Set(acoes.map((a: any) => chave(a.name)));
      const orfaos = usos.filter((u: any) => !noCatalogo.has(u.k))
        .map((u: any) => ({ nome: u.nome, ativos: u.ativos, total: u.total }))
        .sort((a: any, b: any) => b.ativos - a.ativos || a.nome.localeCompare(b.nome));
      res.json({
        pode_editar: !!q?.pode,
        nichos: pastas.map((p: any) => ({ ...p, acoes: acoes.filter((a: any) => a.folder_id === p.id) })),
        sem_nicho: acoes.filter((a: any) => a.folder_id == null),
        fora_do_catalogo: orfaos,
      });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Erro ao carregar o catálogo' });
    }
  });

  // ── Nichos ──
  app.post('/api/catalogo-acoes/nichos', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    try {
      const nome = String(req.body?.name || '').trim();
      if (!nome) return res.status(400).json({ error: 'Dê um nome ao nicho' });
      const existe = (await pool.query(`SELECT id FROM product_catalog_folders WHERE LOWER(TRIM(name)) = $1`, [chave(nome)])).rows[0];
      if (existe) return res.status(409).json({ error: 'Já existe um nicho com esse nome' });
      const r = (await pool.query(
        `INSERT INTO product_catalog_folders (name, color, order_index)
         VALUES ($1, '#7c3aed', (SELECT COALESCE(MAX(order_index), -1) + 1 FROM product_catalog_folders))
         RETURNING id, name, order_index`, [nome])).rows[0];
      await log(pool, 'nicho-criado', null, nome, 0, q.email);
      res.json(r);
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao criar o nicho' }); }
  });

  app.patch('/api/catalogo-acoes/nichos/:id', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    try {
      const nome = String(req.body?.name || '').trim();
      if (!nome) return res.status(400).json({ error: 'O nome não pode ficar vazio' });
      const antes = (await pool.query(`SELECT name FROM product_catalog_folders WHERE id = $1`, [Number(req.params.id)])).rows[0];
      if (!antes) return res.status(404).json({ error: 'Nicho não encontrado' });
      const outro = (await pool.query(`SELECT id FROM product_catalog_folders WHERE LOWER(TRIM(name)) = $1 AND id <> $2`,
        [chave(nome), Number(req.params.id)])).rows[0];
      if (outro) return res.status(409).json({ error: 'Já existe outro nicho com esse nome' });
      await pool.query(`UPDATE product_catalog_folders SET name = $1 WHERE id = $2`, [nome, Number(req.params.id)]);
      await log(pool, 'nicho-renomeado', antes.name, nome, 0, q.email);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao renomear' }); }
  });

  // Apagar nicho: as ações dele ficam sem nicho (ON DELETE SET NULL)
  app.delete('/api/catalogo-acoes/nichos/:id', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    try {
      const antes = (await pool.query(`SELECT name FROM product_catalog_folders WHERE id = $1`, [Number(req.params.id)])).rows[0];
      if (!antes) return res.status(404).json({ error: 'Nicho não encontrado' });
      await pool.query(`UPDATE product_catalog SET folder_id = NULL WHERE folder_id = $1`, [Number(req.params.id)]);
      await pool.query(`DELETE FROM product_catalog_folders WHERE id = $1`, [Number(req.params.id)]);
      await log(pool, 'nicho-apagado', antes.name, null, 0, q.email);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao apagar o nicho' }); }
  });

  app.post('/api/catalogo-acoes/nichos/ordem', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isFinite) : [];
    if (!ids.length) return res.status(400).json({ error: 'Lista vazia' });
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      for (let i = 0; i < ids.length; i++) await c.query(`UPDATE product_catalog_folders SET order_index = $1 WHERE id = $2`, [i, ids[i]]);
      await c.query('COMMIT');
      res.json({ ok: true });
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      res.status(500).json({ error: e?.message || 'Erro ao reordenar' });
    } finally { c.release(); }
  });

  // ── Ações ──
  // Criar (também serve para pôr no catálogo um nome que só existia nos produtos)
  app.post('/api/catalogo-acoes', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    try {
      const nome = String(req.body?.name || '').trim();
      const pasta = req.body?.folder_id == null || req.body.folder_id === '' ? null : Number(req.body.folder_id);
      if (!nome) return res.status(400).json({ error: 'Dê um nome à ação' });
      const existe = (await pool.query(`SELECT id FROM product_catalog WHERE LOWER(TRIM(name)) = $1`, [chave(nome)])).rows[0];
      if (existe) return res.status(409).json({ error: 'Essa ação já está no catálogo', id: existe.id });
      const r = (await pool.query(`INSERT INTO product_catalog (name, icon, folder_id) VALUES ($1, 'Layout', $2) RETURNING id, name, folder_id`,
        [nome, pasta])).rows[0];
      await log(pool, 'acao-criada', null, nome, 0, q.email);
      res.json(r);
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao criar a ação' }); }
  });

  // Mover de nicho e/ou renomear (renomear leva os produtos junto)
  app.patch('/api/catalogo-acoes/:id', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    const id = Number(req.params.id);
    const c = await pool.connect();
    try {
      const antes = (await c.query(`SELECT id, name, folder_id FROM product_catalog WHERE id = $1`, [id])).rows[0];
      if (!antes) return res.status(404).json({ error: 'Ação não encontrada' });
      await c.query('BEGIN');
      let afetados = 0;
      if ('folder_id' in (req.body || {})) {
        const pasta = req.body.folder_id == null || req.body.folder_id === '' ? null : Number(req.body.folder_id);
        if (pasta !== antes.folder_id) {
          await c.query(`UPDATE product_catalog SET folder_id = $1 WHERE id = $2`, [pasta, id]);
          const nomePasta = pasta == null ? 'Sem nicho'
            : (await c.query(`SELECT name FROM product_catalog_folders WHERE id = $1`, [pasta])).rows[0]?.name || String(pasta);
          await log(c, 'acao-movida', antes.name, nomePasta, 0, q.email);
        }
      }
      if (typeof req.body?.name === 'string') {
        const nome = req.body.name.trim();
        if (!nome) { await c.query('ROLLBACK'); return res.status(400).json({ error: 'O nome não pode ficar vazio' }); }
        if (nome !== antes.name) {
          const outra = (await c.query(`SELECT id, name FROM product_catalog WHERE LOWER(TRIM(name)) = $1 AND id <> $2`, [chave(nome), id])).rows[0];
          if (outra) {
            await c.query('ROLLBACK');
            return res.status(409).json({ error: `Já existe a ação "${outra.name}". Use "Juntar" para unir as duas.`, juntar_com: outra.id });
          }
          await c.query(`UPDATE product_catalog SET name = $1 WHERE id = $2`, [nome, id]);
          afetados = (await c.query(`UPDATE products SET name = $1 WHERE LOWER(TRIM(name)) = $2`, [nome, chave(antes.name)])).rowCount || 0;
          await log(c, 'acao-renomeada', antes.name, nome, afetados, q.email);
        }
      }
      await c.query('COMMIT');
      res.json({ ok: true, produtos_afetados: afetados });
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      res.status(500).json({ error: e?.message || 'Erro ao salvar a ação' });
    } finally { c.release(); }
  });

  // Juntar: os produtos da origem passam a usar o nome do destino; a origem sai do catálogo.
  // Origem pode ser uma ação do catálogo ({de: id}) ou um nome que só existe nos produtos ({de_nome}).
  app.post('/api/catalogo-acoes/juntar', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    const c = await pool.connect();
    try {
      const destino = (await c.query(`SELECT id, name FROM product_catalog WHERE id = $1`, [Number(req.body?.para)])).rows[0];
      if (!destino) return res.status(404).json({ error: 'Ação de destino não encontrada' });
      let origemNome: string | null = null;
      let origemId: number | null = null;
      if (req.body?.de != null) {
        const o = (await c.query(`SELECT id, name FROM product_catalog WHERE id = $1`, [Number(req.body.de)])).rows[0];
        if (!o) return res.status(404).json({ error: 'Ação de origem não encontrada' });
        origemNome = o.name; origemId = o.id;
      } else if (typeof req.body?.de_nome === 'string' && req.body.de_nome.trim()) {
        origemNome = req.body.de_nome.trim();
      }
      if (!origemNome) return res.status(400).json({ error: 'Diga qual ação juntar' });
      if (origemId === destino.id || chave(origemNome) === chave(destino.name)) return res.status(400).json({ error: 'Escolha uma ação diferente' });
      await c.query('BEGIN');
      const afetados = (await c.query(`UPDATE products SET name = $1 WHERE LOWER(TRIM(name)) = $2`, [destino.name, chave(origemNome)])).rowCount || 0;
      if (origemId != null) await c.query(`DELETE FROM product_catalog WHERE id = $1`, [origemId]);
      await log(c, 'acao-juntada', origemNome, destino.name, afetados, q.email);
      await c.query('COMMIT');
      res.json({ ok: true, produtos_afetados: afetados });
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      res.status(500).json({ error: e?.message || 'Erro ao juntar' });
    } finally { c.release(); }
  });

  // Apagar só ação que nenhum produto usa (nem inativo) — com uso, o caminho é juntar
  app.delete('/api/catalogo-acoes/:id', async (req, res) => {
    const q = await exigir(req, res); if (!q) return;
    try {
      const a = (await pool.query(`SELECT name FROM product_catalog WHERE id = $1`, [Number(req.params.id)])).rows[0];
      if (!a) return res.status(404).json({ error: 'Ação não encontrada' });
      const usos = (await pool.query(`SELECT COUNT(*)::int AS n FROM products WHERE LOWER(TRIM(name)) = $1`, [chave(a.name)])).rows[0].n;
      if (usos > 0) return res.status(409).json({ error: `${usos} produto(s) usam essa ação. Junte com outra em vez de apagar.` });
      await pool.query(`DELETE FROM product_catalog WHERE id = $1`, [Number(req.params.id)]);
      await log(pool, 'acao-apagada', a.name, null, 0, q.email);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'Erro ao apagar' }); }
  });
}
