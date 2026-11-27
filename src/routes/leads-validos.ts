// Leads que NÃO contam como lead (26/11/2026, pedido do Jean): lead descartado no kanban com um motivo de
// perda marcado `conta_como_lead = FALSE` — hoje "Teste (concorrência)" e "Número errado". Não é lead
// perdido, é lixo: sai da contagem de leads, do CPL, do funil e dos gráficos.
//
// Dois lugares contam lead:
//   • crm_comercial_leads (Métricas, Pré-vendas, Metas, gerentes de IA) → filtro direto pelo motivo;
//   • formulario (Marketing, Funil) → a linha do formulário não tem id do lead; liga ao lead do CRM pelos
//     8 últimos dígitos do telefone ou pelo e-mail (medido em 26/11: 204 de 263 formulários desde set/26).
import type { Pool } from 'pg';

const MOTIVOS_FORA = `(SELECT id FROM crm_comercial_loss_reasons WHERE conta_como_lead = FALSE)`;

/** Condição SQL: o lead do CRM conta. `a` = alias da tabela crm_comercial_leads ('' sem alias). */
export const sqlLeadConta = (a = '') => {
  const p = a ? `${a}.` : '';
  return `NOT (COALESCE(${p}is_lost, FALSE) AND ${p}loss_reason_id IN ${MOTIVOS_FORA})`;
};

const tel8 = (col: string) => `RIGHT(regexp_replace(COALESCE(${col}, ''), '[^0-9]', '', 'g'), 8)`;

/** Condição SQL: a linha do formulário conta. `a` = alias da tabela formulario ('' sem alias). */
export const sqlFormConta = (a = '') => {
  const p = a ? `${a}.` : '';
  return `NOT EXISTS (
    SELECT 1 FROM crm_comercial_leads lx
     WHERE lx.is_lost AND lx.loss_reason_id IN ${MOTIVOS_FORA}
       AND ((length(${tel8(`${p}"TELEFONE"`)}) = 8 AND ${tel8('lx.telefone')} = ${tel8(`${p}"TELEFONE"`)})
         OR (COALESCE(TRIM(${p}"EMAIL"), '') <> '' AND LOWER(TRIM(lx.email)) = LOWER(TRIM(${p}"EMAIL")))))`;
};

/** Coluna nova no motivo de perda. O valor inicial (Teste e Número errado = FALSE) foi gravado à mão em 26/11. */
export async function migrarLeadsValidos(pool: Pool) {
  await pool.query(`ALTER TABLE crm_comercial_loss_reasons ADD COLUMN IF NOT EXISTS conta_como_lead BOOLEAN NOT NULL DEFAULT TRUE`)
    .catch((e: any) => console.error('[leads-validos] migração:', e?.message || e));
}
