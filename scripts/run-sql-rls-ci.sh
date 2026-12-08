#!/usr/bin/env bash
set -euo pipefail

DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
BASELINE_MANIFEST="supabase/staging/production_baseline_manifest.csv"

node scripts/reassemble.mjs --sql-only

apply_sql() {
  local sql="$1"
  echo "CI_SQL_RLS migration: $sql"
  psql -X -v ON_ERROR_STOP=1 "$DB_URL" -f "$sql" >/dev/null
}

[[ -f "$BASELINE_MANIFEST" ]] || {
  echo "CI_SQL_RLS: missing baseline manifest: $BASELINE_MANIFEST" >&2
  exit 1
}

declare -A baseline_alias=(
  ["0001_ziistec_fundacao_final"]="supabase/0001_ziistec_fundacao_FINAL.sql"
  ["0002_ziistec_storage_final"]="supabase/0002_ziistec_storage_FINAL.sql"
  ["remove_non_rls_table_privileges"]="supabase/0023_table_privilege_hardening.sql"
  ["consolidate_rls_policies_and_revoke_direct_sensitive_writes"]="supabase/0029_consolidate_rls_and_sensitive_writes.sql"
  ["document_counters_explicit_no_direct_access"]="supabase/0030_document_counters_no_direct_access.sql"
  ["bound_text_inputs_and_optimize_company_lists"]="__RECONCILE_AFTER_BASELINE__"
  ["atomic_quote_and_work_order_saves"]="supabase/0035_atomic_document_saves.sql"
  ["atomic_purchase_save"]="supabase/0035_atomic_document_saves.sql"
  ["financial_guard_invoker_mode"]="supabase/0025_financial_integrity_and_payment_rpc.sql"
  ["fix_locked_document_guard_enum_branching"]="supabase/0044_lock_finalized_business_documents.sql"
  ["0049_client_google_location"]="supabase/0049_client_google_location.sql"
)

declare -A applied_baseline_files=()
bootstrap_applied=0

resolve_baseline_file() {
  local name="$1"
  if [[ -n "${baseline_alias[$name]:-}" ]]; then printf '%s\n' "${baseline_alias[$name]}"; return 0; fi
  local matches=()
  mapfile -t matches < <(find supabase -maxdepth 1 -type f -name "[0-9][0-9][0-9][0-9]_${name}.sql" | sort)
  if [[ ${#matches[@]} -ne 1 ]]; then
    echo "CI_SQL_RLS: baseline migration '$name' resolved to ${#matches[@]} canonical files" >&2
    if [[ ${#matches[@]} -gt 0 ]]; then printf '  %s\n' "${matches[@]}" >&2; fi
    return 1
  fi
  printf '%s\n' "${matches[0]}"
}

while IFS=',' read -r version name statements_md5; do
  if [[ "$version" == "version" ]]; then continue; fi
  [[ -n "$version" && -n "$name" ]] || { echo "CI_SQL_RLS: malformed baseline manifest row" >&2; exit 1; }
  sql="$(resolve_baseline_file "$name")"
  if [[ "$sql" == "__RECONCILE_AFTER_BASELINE__" ]]; then echo "CI_SQL_RLS baseline: $name -> deferred reconciliation"; continue; fi
  [[ -f "$sql" ]] || { echo "CI_SQL_RLS: resolved file does not exist for '$name': $sql" >&2; exit 1; }
  if [[ -n "${applied_baseline_files[$sql]:-}" ]]; then echo "CI_SQL_RLS baseline: $name -> consolidated in already applied $sql"; continue; fi
  apply_sql "$sql"
  applied_baseline_files[$sql]="$name"
  if [[ "$name" == "0001_ziistec_fundacao_final" ]]; then apply_sql supabase/tests/ci_local_bootstrap.sql; bootstrap_applied=1; fi
done < "$BASELINE_MANIFEST"

if [[ "$bootstrap_applied" -ne 1 ]]; then echo 'CI_SQL_RLS: local bootstrap was not applied after 0001' >&2; exit 1; fi
apply_sql supabase/staging/production_baseline_reconciliation.sql

mapfile -t v2_migrations < <(find supabase -maxdepth 1 -type f -name '[0-9][0-9][0-9][0-9]*.sql' | sort)
for sql in "${v2_migrations[@]}"; do
  base="$(basename "$sql")"; prefix="${base%%_*}"; num=$((10#$prefix))
  if (( num >= 50 )); then apply_sql "$sql"; fi
done

apply_sql supabase/tests/ci_local_seed.sql

regressions=(
  supabase/tests/v2_ci_cross_tenant_rls_canary.sql
  supabase/tests/v2_access_subscription_rollback_smoke.sql
  supabase/tests/v2_f01_quote_financial_snapshot_rollback.sql
  supabase/tests/v2_f01_quote_financial_snapshot_matrix_rollback.sql
  supabase/tests/v2_f03_quote_to_wo_flow_rollback.sql
  supabase/tests/v2_f04_assigned_to_guard_rollback.sql
  supabase/tests/v2_f05_soft_delete_reference_guard_rollback.sql
  supabase/tests/v2_f06_warranty_retry_rollback.sql
  supabase/tests/v2_f07_documents_history_after_subscription_rollback.sql
  supabase/tests/v2_f11_invite_confirmed_email_rollback.sql
  supabase/tests/v2_technician_sale_rollback_smoke.sql
  supabase/tests/v2_field_sale_rollback_smoke.sql
  supabase/tests/v2_field_sales_consistency_rollback.sql
  supabase/tests/v2_field_workflow_wave2_service_report_rollback.sql
  supabase/tests/v2_field_workflow_wave3a_installed_equipment_rollback.sql
  supabase/tests/v2_field_workflow_wave3b_checklist_return_rollback.sql
  supabase/tests/v2_field_workflow_wave4a_templates_kits_reuse_rollback.sql
  supabase/tests/v2_field_workflow_wave4a1_client_location_rollback.sql
  supabase/tests/v2_field_workflow_wave4b_global_search_post_sale_rollback.sql
  supabase/tests/v2_rc1b_attachment_upload_idempotency_rollback.sql
  supabase/tests/v2_rc1b_security_definer_audit_rollback.sql
  supabase/tests/v2_rc1c2_runtime_hotfix_rollback.sql
  supabase/tests/v2_assistant_actions_rollback.sql
  supabase/tests/v2_assistant_conversation_rollback.sql
  supabase/tests/v2_assistant_catalog_quote_rollback.sql
  supabase/tests/v2_assistant_wave2_rollback.sql
  supabase/tests/v2_assistant_owner_reads_rollback.sql
  supabase/tests/v2_assistant_owner_writes_rollback.sql
  supabase/tests/v2_platform_subscription_renewal_rollback.sql
  supabase/tests/v2_beta_invites_rollback.sql
  supabase/tests/v2_block3_service_receipts_rollback.sql
  supabase/tests/v2_block4_work_order_lifecycle_rollback.sql
  supabase/tests/v2_block4_client_service_history_rollback.sql
  supabase/tests/v2_block5_technician_exposure_rollback.sql
  supabase/tests/v2_wave2_route_preferences_rollback.sql
  supabase/tests/v2_security_audit_v1_rollback.sql
  supabase/tests/v2_security_v11_supplier_tenant_fk_rollback.sql
  supabase/tests/v2_security_v11_stock_idempotency_rollback.sql
  supabase/tests/v2_security_v11_invite_email_throttle_rollback.sql
  supabase/tests/v2_field_execution_intelligence_rollback.sql
  supabase/tests/v2_release_hardening_v12_rollback.sql
  supabase/tests/v2_first_customers_golden_path_rollback.sql
  supabase/tests/v2_central_tecnica_rls_rollback.sql
  supabase/tests/v2_central_tecnica_golden_path_rollback.sql
  supabase/tests/v2_operations_dispatch_rollback.sql
  supabase/tests/v2_operations_golden_path_rollback.sql
  supabase/tests/v2_operations_central_cross_feature_rollback.sql
  supabase/tests/v2_retroactive_service_rollback.sql
  supabase/tests/v2_platform_commercial_admin_rollback.sql
  supabase/tests/v2_subscription_business_calendar_rollback.sql
  supabase/tests/v2_subscription_admin_controls_rollback.sql
  supabase/tests/v2_subscription_member_projection_rollback.sql
)

# Falha de regressão também vira anotação do GitHub (legível sem baixar o log do job).
annotate_failure() {
  local title="$1" text="$2"
  echo "::error title=${title}::$(printf '%s' "$text" | grep -E 'ERROR|FAILED|FAIL:|DETAIL|CONTEXT|CONCURRENCY' | head -6 | tr '\n' ' ' | cut -c1-1500)"
}

for sql in "${regressions[@]}"; do
  echo "CI_SQL_RLS regression: $sql"
  if ! out="$(psql -X -v ON_ERROR_STOP=1 "$DB_URL" -f "$sql" 2>&1)"; then
    printf '%s\n' "$out"
    annotate_failure "SQL regression failed: $sql" "$out"
    exit 3
  fi
  printf '%s\n' "$out"
done

bash scripts/test-rc1b-upload-concurrency.sh
if ! out="$(bash scripts/test-beta-invite-concurrency.sh 2>&1)"; then
  printf '%s\n' "$out"
  annotate_failure "Beta invite concurrency failed" "$out"
  exit 3
fi
printf '%s\n' "$out"
if ! out="$(bash scripts/test-service-receipt-concurrency.sh 2>&1)"; then
  printf '%s\n' "$out"
  annotate_failure "Service receipt concurrency failed" "$out"
  exit 3
fi
printf '%s\n' "$out"
if ! out="$(bash scripts/test-stock-adjustment-concurrency.sh 2>&1)"; then
  printf '%s\n' "$out"
  annotate_failure "Stock adjustment concurrency failed" "$out"
  exit 3
fi
printf '%s\n' "$out"
if ! out="$(bash scripts/test-invite-email-throttle-concurrency.sh 2>&1)"; then
  printf '%s\n' "$out"
  annotate_failure "Invite email throttle concurrency failed" "$out"
  exit 3
fi
printf '%s\n' "$out"
if ! out="$(bash scripts/test-ai-report-concurrency.sh 2>&1)"; then
  printf '%s\n' "$out"
  annotate_failure "AI report concurrency failed" "$out"
  exit 3
fi
printf '%s\n' "$out"
node --test tests/blockers/f03_quote_to_wo_authority.test.mjs

# Integração real: o código do app (dataApi/runtimeApi/financeV2Api) contra a Data API
# deste Supabase descartável — corte de 1000 linhas, checklist e relato.
echo "CI_SQL_RLS integration: tests/integration"
if ! out="$(DB_URL="$DB_URL" node --test --test-concurrency=1 tests/integration/*.test.mjs 2>&1)"; then
  printf '%s\n' "$out"
  annotate_failure "App integration against local Data API failed" "$out"
  exit 3
fi
printf '%s\n' "$out"

echo 'CI_SQL_RLS: OK'
