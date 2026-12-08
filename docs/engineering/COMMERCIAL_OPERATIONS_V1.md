# Commercial Operations V1 — primeiros 10 clientes

Base: `258c970` (Production com 0118). Cobrança manual via Pix, mensalidade R$ 79,90, trial de 14 dias.
Este documento guarda o que não se deriva do código: regras do Cliente Zero, backlog aprovado/pendente e o plano de publicação.

## 1. Cliente Zero (JS Connect)

- JS Connect é empresa **interna**: não entra no MRR nem na contagem de clientes pagantes externos.
- A isenção permanente (sem vencimento financeiro, mantendo permissões, cotas, isolamento e auditoria) é escopo do
  commit `09499946ee2b` + migration 0119. **Até 08/12/2026 esse commit não está em nenhuma branch do GitHub**: a revisão
  independente fica bloqueada até ele ser publicado. Não reimplementar aqui.
- Duas aprovações independentes, nesta ordem: (1) publicação do código/migration (Staging → Production);
  (2) ativação da isenção da JS Connect em Production (mudança de dado, com auditoria).

Registros de assinatura da JS Connect em Production que **não são receita comercial**. Todos foram feitos pelo admin
de plataforma, e o valor de cada um é R$ 0,00 de receita externa.

| Data (BRT) | Ação auditada | Mudança | Motivo gravado |
|---|---|---|---|
| 04/12/2026 20:20:08 | `subscription_renewed` | trial → active; fim 31/01/2027 → 12/12/2026 | "pix recebido 04/12/2026" |
| 04/12/2026 20:20:27 | `subscription_plan_changed` | 69,90 → 79,90 | "propreatrio" |
| 07/12/2026 20:48:55 | `subscription_renewed` | fim 12/12/2026 → 12/01/2027 | "Pox" |

A renovação de 04/12 **encurtou** o período (31/01 → 12/12), e os motivos "pix…"/"Pox" pareceriam pagamento num
relatório por texto. Qualquer indicador de receita deve excluir a empresa interna (item B10) e não inferir receita do
campo livre `reason`.

### Checklist da revisão independente da 0119 (quando o commit existir no GitHub)

1. A migration usa o próximo número livre e não altera migrations aplicadas; aplica e reverte em Staging.
2. A isenção é um atributo da assinatura/empresa existente: nenhuma tabela ou regra de assinatura nova.
3. O gate de escrita (`assert_operational_write_allowed`, `subscription_can_write`) e o refresh tratam a isenção
   sem vencimento, sem liberar empresas suspensas/canceladas e sem afetar outras empresas.
4. Só o admin com MFA (aal2) liga ou desliga a isenção. A RPC grava em `platform_audit_logs` com motivo, e
   owner, técnico e anon recebem 42501.
5. Cotas de PDF/IA, RLS por `company_id` e o papel `technician` ficam inalterados (testes SQL/RLS existentes passam).
6. O painel tira a empresa interna do MRR e da contagem de pagantes, e a identifica como "Interna".
7. Nenhum dado de Production muda na publicação. A ativação é um passo separado, com a segunda aprovação.

## 2. Homologação comercial (Supabase isolado, 08/12/2026)

Stack local `ziistec-homolog` (migrations 0001–0118, Mailpit), app em modo dev com o host de Staging reescrito para o
stack local. Nenhuma requisição saiu para Staging ou Production.

Fluxo coberto pela API (62/62):

- admin com TOTP: aal1 é negado, código errado é recusado;
- convite de proprietário (idempotente, revogação, expiração);
- cadastro com confirmação de e-mail em PT e empresa com trial 14 dias / R$ 79,90;
- registro de Pix, renovação e retry idempotente;
- vencimento (escrita bloqueada, leitura preservada) e trial vencido;
- suspensão, reativação e cancelamento sem exclusão física;
- convite de equipe revogado;
- isolamento entre empresas, owner/técnico/anon negados nas RPCs admin;
- auditoria completa.

A mesma jornada passou pela UI (17/17) em desktop 1366 px e iPhone 13, sem rolagem horizontal.

Bug corrigido nesta entrega: com o refresh preguiçoso, uma assinatura vencida aparecia "Ativa" no painel, contava no
MRR e não aparecia em "Pagamento pendente". O painel agora usa a situação efetiva (`statusEfetivoAssinatura`).

## 3. Backlog do painel administrativo

Impacto/esforço/risco: A = alto, M = médio, B = baixo. "Mig." indica migration nova (Staging primeiro).
Aprovados e implementados na Commercial Release V1.1 (não publicados): B1, B4, B5, B7, B8, B9 e a parte de B10
que não depende da 0119. Estado, migrations e publicação em `COMMERCIAL_RELEASE_V1_1.md`. B3, B6, B11 e B12
continuam no backlog, sem expansão.

| # | Item | Hoje | Proposta (reaproveitando estruturas) | Imp. | Esf. | Risco | Mig. | Prioridade |
|---|---|---|---|---|---|---|---|---|
| B1 ✅ V1.1 (0120) | Fuso do vencimento | Gate, refresh, renovação e trial usam `current_date` (UTC): cliente bloqueado às 21h BRT do último dia; renovação "até hoje" recusada após 21h | Usar `(now() at time zone 'America/Sao_Paulo')::date`, como 0092/0093 | A | B | M | sim | P0 |
| B2 | Cliente interno fora do MRR | JS Connect conta como Ativa/MRR | Revisar e publicar 0119 (seção 1) | A | B | M | 0119 | P0 |
| B3 | Histórico de pagamentos | Só auditoria global (15 últimas), motivo livre ("Pox" aceito) | Histórico por empresa lendo `platform_audit_logs`; forma, valor e data do Pix em `after_data` (parâmetros opcionais na RPC de renovação) | A | M | B | sim | P1 |
| B4 ✅ V1.1 | Renovação que encurta período | Aceita sem aviso | Confirmação na UI quando o novo fim é menor que o atual | M | B | B | não | P1 |
| B5 ✅ V1.1 (0121) | Cancelamento | Backend pronto (`canceled_at`, dados preservados); sem botão | Botão com confirmação e motivo; sem exclusão física | M | B | B | não | P1 |
| B6 | Bloqueio/reativação com motivo | Suspender/reativar não pede motivo | `p_reason` opcional em `zt_platform_set_subscription_status` | M | B | B | sim | P1 |
| B7 ✅ V1.1 (0122) | Técnico lê plano/valor da assinatura | `useSessao` faz `select *`; RLS libera a membro | Técnico recebe só status/período (RPC ou colunas) | M | M | M | sim | P1 |
| B8 ✅ V1.1 | Responsável, telefone, WhatsApp, e-mail | `companies` tem `owner_name/phone/whatsapp/email`; o painel mostra só nome e e-mail | Exibir telefone/WhatsApp (link `wa.me`) | M | B | B | não | P2 |
| B9 ✅ V1.1 | Convites: renomear e acompanhar | Aba "Beta"; estados pendente/usado/expirado/revogado já existem | Renomear para "Convites", contadores e filtro por estado | B | B | B | não | P2 |
| B10 parcial V1.1 (interno aguarda 0119) | Interno × trial × pagante | Só status | Selo "Interna" (0119), "Trial", "Pagante"; MRR e pagantes só de externas ativas | A | B | B | 0119 | P2 |
| B11 | Identificação comercial antes do cadastro | Convite só tem e-mail | Colunas opcionais em `beta_invites` (empresa, responsável, telefone, WhatsApp), aproveitadas no onboarding | M | M | B | sim | P2 |
| B12 | Consulta de usuários e vínculos | Painel carrega todos os perfis no navegador | Busca por e-mail via RPC admin: empresas, papel, status e último acesso, sem dado de negócio (minimização LGPD) | M | M | B | sim | P3 |
| B13 ✅ V1.1 | Recuperação do admin | Um admin, um fator TOTP | Procedimento seguro em `PLATFORM_ADMIN_RECOVERY.md`: backup do autenticador e troca de senha, sem criar outro administrador nem remover fator MFA | M | B | B | não | P3 |

Exclusão física de empresa/usuário: **fora de escopo**. Exige mapear as 57 tabelas com `company_id`, Storage,
auditoria e retenção fiscal antes de qualquer anonimização sob a LGPD. O cancelamento (B5) preserva o histórico.

## 4. Publicação e rollback (somente com aprovação explícita)

1. PR em rascunho com CI verde (verify, SQL/RLS, CodeQL). Revisão humana.
2. Merge na base de integração pela política de branches; `main` só com aprovação de release.
3. Build Hostinger a partir do commit aprovado (`npm ci && npm run build`, sem `VERCEL_ENV`), seguindo
   `HOSTINGER_STATIC_PRODUCTION.md`. Antes de subir, guardar cópia do `public_html` atual (build de `258c970`).
4. Smoke em Production com o admin (MFA): KPIs, filtro "Pagamento pendente", auditoria.
5. **Rollback:** reenviar o `public_html` guardado. Esta entrega não tem migration nem mudança de dado: o banco não
   participa do rollback.
