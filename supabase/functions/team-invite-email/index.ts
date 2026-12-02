import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const STAGING_APP = "https://ziistec-git-hardening-v2-staging-js-connect.vercel.app";
const LOCAL_APPS = new Set(["http://localhost:5173", "http://127.0.0.1:5173"]);
// Production: os mesmos domínios da main aceitos pelo app (PROD_SUPABASE_HOSTS em
// src/lib/supabaseConfig.js). Sem eles a função publicada em Production recusaria todo convite.
const PRODUCTION_APPS = [
  "https://ziistec.vercel.app",
  "https://ziistec-js-connect.vercel.app",
  "https://ziistec-git-main-js-connect.vercel.app",
  "https://ziistec.com",
  "https://www.ziistec.com",
];
// No projeto de Production só valem os domínios de Production: o mesmo código roda em Staging/local, onde os
// previews e localhost acima continuam aceitos. Assim um convite de Production nunca leva a um preview ou localhost.
const PRODUCTION_PROJECT_HOST = "diztevlpbcfqleizswxr.supabase.co";
const PRODUCTION_ORIGINS = new Set(PRODUCTION_APPS);
const isProductionProject = (url: string) => {
  try { return new URL(url).hostname === PRODUCTION_PROJECT_HOST; } catch { return false; }
};
// Chaves injetadas pelo Supabase: as modernas (JSON por nome, "default") primeiro; as legadas como alternativa.
const namedKey = (raw: string | undefined, prefix: string) => {
  try {
    const value = JSON.parse(String(raw ?? "") || "{}")?.default;
    return typeof value === "string" && value.startsWith(prefix) ? value : "";
  } catch {
    return "";
  }
};
const ALLOWED_ORIGINS = new Set([
  ...PRODUCTION_APPS,
  STAGING_APP,
  ...LOCAL_APPS,
  "https://ziistec-git-rc1d-stabilization-js-connect.vercel.app",
  "https://ziistec-git-codex-ziistec-assistant-mvp-v1-js-connect.vercel.app",
]);

const json = (status: number, body: unknown, origin = "", extraHeaders: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    ...(ALLOWED_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    ...extraHeaders,
  },
});

// SEC-06: nome da empresa e do convidado são texto livre do proprietário e entram no HTML do convite
// ({{ .Data.company_name }} em nó de texto). O Auth (Go html/template) já escapa na renderização; aqui a
// neutralização é explícita e não depende dele. Escapar para entidades (&amp;, &lt;) seria escapado de novo pelo
// Auth e o convidado veria "&amp;lt;"; por isso & < > " ' viram caracteres inertes equivalentes e o resto do Unicode
// (acentos, emoji, CJK) passa intacto. Controles, separadores de linha e sobreposições bidi também saem.
const INERT_MARKUP: Record<string, string> = {
  "&": "\u{FF06}",
  "<": "\u{FF1C}",
  ">": "\u{FF1E}",
  '"': "\u{201D}",
  "'": "\u{2019}",
};
const inertText = (value: unknown, max: number) => Array.from(
  String(value ?? "")
    .replace(/[\p{Cc}\u{2028}\u{2029}\u{202A}-\u{202E}\u{2066}-\u{2069}]+/gu, " ")
    .replace(/[&<>"']/g, (char) => INERT_MARKUP[char])
    .replace(/\s+/g, " ")
    .trim(),
).slice(0, max).join("");

// SEC-05: o banco decide o reenvio (zt_claim_team_invite_email); aqui só se converte a decisão em resposta.
const retryAfterSeconds = (value: unknown) => {
  const seconds = Math.ceil(Number(value));
  return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 1), 3600) : 60;
};

const normalizeRedirect = (value: unknown) => {
  try {
    const url = new URL(String(value || ""));
    const origin = url.origin;
    if (!ALLOWED_ORIGINS.has(origin)) return "";
    if (origin === STAGING_APP && url.protocol !== "https:") return "";
    if (url.pathname !== "/" || url.search || url.hash) return "";
    return `${origin}/`;
  } catch {
    return "";
  }
};

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") || "";
  if (req.method === "OPTIONS") {
    if (!ALLOWED_ORIGINS.has(origin)) return json(403, { error: "origin_not_allowed" }, origin);
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin",
      },
    });
  }
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json(403, { error: "origin_not_allowed" }, origin);

  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return json(401, { error: "not_authenticated" }, origin);

  let body: { invite_id?: string; redirect_to?: string } = {};
  try { body = await req.json(); } catch { return json(400, { error: "invalid_json" }, origin); }
  const inviteId = String(body.invite_id || "").trim();
  const redirectTo = normalizeRedirect(body.redirect_to);
  if (!/^[0-9a-f-]{36}$/i.test(inviteId)) return json(400, { error: "invalid_invite" }, origin);
  if (!redirectTo) return json(400, { error: "invalid_redirect" }, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = namedKey(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"), "sb_publishable_") || Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceRoleKey = namedKey(Deno.env.get("SUPABASE_SECRET_KEYS"), "sb_secret_") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(500, { error: "server_not_configured" }, origin);
  if (isProductionProject(supabaseUrl)) {
    if (origin && !PRODUCTION_ORIGINS.has(origin)) return json(403, { error: "origin_not_allowed" }, origin);
    if (!PRODUCTION_ORIGINS.has(new URL(redirectTo).origin)) return json(400, { error: "invalid_redirect" }, origin);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const user = userData?.user;
  if (userError || !user) return json(401, { error: "not_authenticated" }, origin);

  const { data: invite, error: inviteError } = await userClient
    .from("company_invites")
    .select("id,company_id,email,name,role,job_title,accepted_at,expires_at")
    .eq("id", inviteId)
    .maybeSingle();
  if (inviteError || !invite) return json(404, { error: "invite_not_found" }, origin);
  if (invite.accepted_at) return json(409, { error: "invite_already_accepted" }, origin);
  if (invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now()) {
    return json(410, { error: "invite_expired" }, origin);
  }

  // A visibilidade RLS do convite não é suficiente: o disparo de e-mail exige owner ativo.
  const { data: ownerMembership, error: membershipError } = await userClient
    .from("company_members")
    .select("id")
    .eq("company_id", invite.company_id)
    .eq("user_id", user.id)
    .eq("role", "owner")
    .eq("status", "active")
    .maybeSingle();
  if (membershipError || !ownerMembership) return json(403, { error: "owner_required" }, origin);

  const { data: company, error: companyError } = await userClient
    .from("companies")
    .select("name,trade_name")
    .eq("id", invite.company_id)
    .single();
  if (companyError || !company) return json(404, { error: "company_not_found" }, origin);

  const companyName = inertText(company.trade_name || company.name, 160) || "Sua empresa";

  // SEC-05: cooldown e limites por hora ficam no banco (empresa, convite e destinatário). Sem a decisão do banco
  // nada é enviado: a chave de serviço só é criada depois deste portão.
  const { data: claim, error: claimError } = await userClient.rpc("zt_claim_team_invite_email", { p_invite: invite.id });
  if (claimError?.code === "42501") return json(403, { error: "owner_required" }, origin);
  if (claimError || !claim || typeof claim.allowed !== "boolean") {
    return json(503, { ok: false, sent: false, reason: "throttle_unavailable" }, origin);
  }
  if (!claim.allowed) {
    const retryAfter = retryAfterSeconds(claim.retryAfterSeconds);
    return json(429, { ok: false, sent: false, reason: "rate_limited", retry_after_seconds: retryAfter }, origin, { "Retry-After": String(retryAfter) });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: deliveryError } = await admin.auth.admin.inviteUserByEmail(invite.email, {
    redirectTo,
    data: {
      ziistec_invite_id: invite.id,
      invitee_name: inertText(invite.name, 120),
      company_name: companyName,
      role_label: invite.role === "technician" ? "técnico/colaborador" : "colaborador",
    },
  });

  if (deliveryError) {
    const message = String(deliveryError.message || "").toLowerCase();
    const existing = message.includes("already") || message.includes("registered") || message.includes("exists");
    // O convite de banco permanece válido. Usuário já existente pode autenticar com o mesmo e-mail;
    // a F11 continua exigindo email_confirmed_at antes de criar/ativar membership.
    return json(existing ? 200 : 502, {
      ok: existing,
      sent: false,
      reason: existing ? "existing_user" : "delivery_failed",
    }, origin);
  }

  return json(200, { ok: true, sent: true, reason: "invite_email_sent" }, origin);
});
