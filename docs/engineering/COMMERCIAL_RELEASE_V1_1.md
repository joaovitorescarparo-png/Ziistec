# Commercial Release V1.1

Continuação aprovada do PR #26. Este documento guarda o que não se deriva do código: o escopo e o estado de cada item, a
auditoria de migrations, a ordem de publicação e o rollback.

**Nada aqui foi publicado.** Production não muda e a `main` não recebe merge. Nenhuma migration vai para Production sem
aprovação explícita. O backlog geral continua em `COMMERCIAL_OPERATIONS_V1.md`.

## 1. Escopo

| Item | Estado | Onde |
|---|---|---|
| B1 vencimento no calendário de Brasília | Feito (backend + frontend) | 0120; `hojeComercialISO` em `src/lib/dates.js` |
| B4 aviso ao encurtar período | Feito (UI) | `GerenciarAssinatura` em `PlatformAdmin.jsx` |
| B5 cancelamento com motivo auditado | Feito, **mais correção CRITICAL** (abaixo) | 0121; botão "Cancelar assinatura" |
| B7 técnico sem plano/valor | Feito | 0122; `carregarAssinatura` em `useSessao.js` |
| B8 telefone e WhatsApp | Feito (UI) | lista de empresas do painel |
| B9 Beta → Convites | Feito (UI) | aba "Convites", contagem e filtro por situação |
| B10 interno × trial × pagante | Parcial: trial fica fora da receita; a empresa **interna** depende da 0119 | KPI "Receita mensal contratada" |
| Renovação ≠ pagamento | Feito | "Renovação registrada"; o texto diz que a renovação não comprova recebimento |
| Recuperação do admin | Documentada | `PLATFORM_ADMIN_RECOVERY.md` |
| Cliente Zero (0119) | **Bloqueado**: commit e branch `dot/cliente-zero-0119` inexistentes no GitHub | — |

Continuam no backlog, sem expansão: B3, B6, B11 e B12.

**Correção CRITICAL (existe em Production desde a 0007).** O proprietário saía de uma suspensão ou de um cancelamento
feito pela ZiisTec em duas chamadas:

1. `zt_cancel_subscription`, que aceitava qualquer status;
2. `zt_reactivate_subscription`, que transformava uma assinatura cancelada com período vigente em trial.

A 0121 fecha os dois caminhos. O proprietário cancela só uma assinatura em trial ou ativa, e desfaz só o cancelamento
que ele mesmo fez. Para isso a 0121 exige um registro `subscription_canceled_by_owner` com o mesmo `canceled_at` da
assinatura. O caso foi reproduzido antes da correção e negado depois.

## 2. Auditoria de migrations

- **0119 reservada** para o Cliente Zero. Nenhum arquivo usa esse número, e um teste reprova reuso ou ausência de
  reserva. A V1.1 começa na 0120.
- Cada migration da V1.1 tem uma **guarda de dependência**: se o estado esperado (o de 0118, igual em local, Staging e
  Production em 08/12/2026) mudou, ela recusa aplicar. A 0119 só bloqueia a aplicação, nunca é sobrescrita. Se a 0119
  tocar algum desses objetos, a migration correspondente é refeita sobre a 0119.

| Migration | Muda | Guarda | Dados |
|---|---|---|---|
| 0120 | `current_date` → `zt_private.zt_business_today()` em 8 funções (gate, refresh, renovação, reativação, cotas PDF/IA, criação de empresa) | impressão digital das 8 funções | nenhum |
| 0121 | cancelar e reativar do proprietário; nova `zt_platform_cancel_subscription` (admin aal2, motivo de 3 a 500 caracteres, idempotente) | impressão digital de cancelar e reativar (pós-0120) | nenhum na aplicação |
| 0122 | `p_subs_select` só para proprietário/admin; nova `zt_company_subscription` (projeção por papel) | texto exato da policy | nenhum |

- **Inventário SECURITY DEFINER:** 174 → 176 (`zt_platform_cancel_subscription`, `zt_company_subscription`). Os
  helpers da 0120 são `invoker` e não têm `execute` para `public`, `anon` ou `authenticated`.
- **Rollback de cada migration:** `supabase/rollback/012{0,1,2}_*_rollback.sql`, em transação. A volta completa
  (0122 → 0121 → 0120) foi conferida: as impressões digitais voltam exatamente às de 0118.
- **Fora do B1, no backlog:** garantia, vencimento financeiro e compras ainda usam `current_date`
  (`zt_complete_work_order`, `zt_save_manual_financial_entry` etc.).
- **Fora do B1, mantido:** a autorreativação do proprietário volta para trial quando não há assinatura no provedor.

## 3. Ordem de publicação (cada etapa com aprovação explícita)

1. **Staging.** Aplicar 0120 → 0121 → 0122 no projeto de Staging e homologar no Preview desta branch. O frontend da
   V1.1 funciona com e sem as migrations: sem a 0121, o botão de cancelar informa que ela falta; sem a 0122, cai no
   select antigo.
2. **Frontend de Production**, antes das migrations:
   - **Hostinger**, pelo pacote da seção 4;
   - **Vercel**, pela `main`, só com aprovação de release.
3. **Migrations em Production:** 0120 → 0121 → 0122, nessa ordem. A 0122 só depois do frontend: com o frontend
   antigo, o técnico deixaria de ver a tela de bloqueio. A escrita dele seguiria barrada no banco.
4. **Smoke:**
   - admin (MFA): KPIs, "Renovação registrada", cancelar com motivo, auditoria;
   - proprietário: tela de assinatura;
   - técnico: app abre e não aparece valor da mensalidade.
5. **Cliente Zero:** publicação da 0119 e ativação da isenção da JS Connect são **duas aprovações independentes**,
   depois da revisão da 0119 (checklist em `COMMERCIAL_OPERATIONS_V1.md`). Antes, rebasear a V1.1 sobre a 0119 e
   rodar de novo as guardas.

## 4. Pacote da Hostinger e `.htaccess`

- O `public_html/.htaccess` de Production tem ajustes manuais: redirecionamento do `www` e HSTS. **Nenhum deploy pode
  sobrescrevê-lo.**
- `npm run package:hostinger -- <pasta>` gera o zip, sempre de um checkout limpo e depois de `npm ci && npm run build`
  sem `VERCEL_ENV`:
  - o zip é o conteúdo do `dist/` **sem `.htaccess`**, com ordem e datas fixas, e por isso reproduzível;
  - o script confere o zip pronto;
  - junto saem `MANIFEST` (sha256 por arquivo), `.zip.sha256` e o `.htaccess` gerado, só como referência.
- **Publicar:**
  1. No hPanel → Gerenciador de Arquivos, baixar uma cópia de todo o `public_html`, `.htaccess` incluído, e anotar o
     sha256 do `.htaccess`.
  2. Enviar e extrair o zip em `public_html`, sobrescrevendo. Não apagar nada antes: os assets antigos têm nomes com
     hash e continuam servindo quem estiver com o app aberto.
  3. Conferir que o sha256 do `.htaccess` não mudou.
- Se um dia a CSP gerada mudar, comparar com a referência e editar à mão só o cabeçalho CSP do `.htaccess` do servidor.
  Mesmo sem isso, a `<meta>` do `index.html` mantém a CSP.
- Não usar o deploy por Git da Hostinger para esta versão. Ele publica o `dist/` inteiro, inclusive o `.htaccess`.

## 5. Rollback

**Técnico, do mais provável para o menos provável:**

1. **Só frontend.** Reenviar o `index.html` e os `assets/` da cópia do `public_html` guardada na seção 4, sem tocar
   no `.htaccess`. Se a 0122 já
   estiver aplicada, aplicar antes o rollback da 0122: o frontend antigo depende do select do técnico.
2. **0122.** `supabase/rollback/0122_subscription_member_projection_rollback.sql`. O técnico volta a ler a linha
   inteira, o mesmo estado de hoje.
3. **0121.** O rollback **reabre o contorno CRITICAL**. Prefira corrigir para a frente.
   - O que fica: assinaturas canceladas e os registros de auditoria.
   - Ordem: aplicar a 0121 de rollback depois do rollback da 0122.
4. **0120.** O banco volta ao dia UTC. A única consequência: das 21h à meia-noite, empresa com vencimento no dia é
   bloqueada 3 horas antes, como hoje em Production.

**Dados:**

- **Nenhuma das migrations altera dado ao ser aplicada.**
- **Cancelamento admin por engano:** reativar pelo painel ("Reativar", `zt_platform_set_subscription_status`). O
  período e todo o histórico continuam lá; a reativação fica auditada.
- **Encurtamento por engano:** registrar uma nova renovação com o fim correto. As duas ficam na auditoria.
- Não existe exclusão física em nenhum fluxo desta versão.

## 6. Evidências (07–08/12/2026, Supabase isolado local; nada saiu para Staging ou Production)

| Gate | Resultado |
|---|---|
| `npm run verify:v2` | 904/904 |
| Cadeia SQL/RLS completa (`run-sql-rls-ci.sh`) | OK: 52 regressões, concorrência e integração com a Data API |
| Testes SQL/RLS da V1.1 | 0120 19/19, 0121 23/23, 0122 13/13 |
| Rollback 0122 → 0121 → 0120 | impressões digitais voltam às de 0118 |
| Homologação por API: PostgREST + GoTrue, MFA real (TOTP) | 83/83: regressão comercial 62 + V1.1 21 |
| Virada da meia-noite de Brasília, ao vivo | 23:59:23 grava, gate aberto, `active`; 00:00:23 dá 42501, gate fechado, `past_due` |
| UI E2E: desktop 1366 px + iPhone 13, Playwright | 24/24, sem erro de página e sem requisição externa |
| `npm run security:audit` | sem HIGH/CRITICAL |
| `npm run verify:reproducible-build` | PASS; o zip sai idêntico em dois builds |

Na homologação por API, o B1 rodou às 23:15 de Brasília, quando o dia UTC já era o seguinte. Nesse horário:

- renovação com fim no próprio dia aceita;
- último dia de validade com escrita liberada;
- trial no último dia ativo e suspenso no dia seguinte.

Leitura feita em Staging e Production em 08/12/2026, só consulta:

- as 8 impressões digitais e o texto de `p_subs_select` batem com o esperado pelas guardas;
- portanto a 0120, a 0121 e a 0122 aplicariam sem conflito.

O `.htaccess` gerado e a CSP da `<meta>` são idênticos aos do pacote em Production (`258c970`). O `.htaccess` manual
do servidor continua compatível sem edição.

**Não homologado:** o Cliente Zero sem vencimento, porque a 0119 não está disponível.
