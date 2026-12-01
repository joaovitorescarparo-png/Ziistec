import { createClient } from "@supabase/supabase-js";
import { reportarErro } from "./observabilidade";
import { resolverConfigSupabase } from "./supabaseConfig";
import { lerRetornoAuth, urlSemRetornoAuth } from "./authFluxo";

/*
  Separação de ambientes:
  - Produção usa somente o Supabase principal nos hosts oficiais da main.
  - Previews de homologação allowlisted usam somente o Supabase de staging.
  - Development aceita staging apenas quando configurado explicitamente.
  - Par parcial, project ref/key incompatível ou preview desconhecido falha fechado.

  As chaves abaixo são publishable e podem existir no bundle. Service role/secret key
  jamais entra no frontend. A autorização real continua sendo feita pela RLS.
*/
const PROD_URL = "https://diztevlpbcfqleizswxr.supabase.co";
const PROD_PUBLISHABLE_KEY = "sb_publishable_SGA5FVYLYicO1piUDRb-Rw_wNSxgqyw";
const STAGING_URL = "https://xadoktssibuuebzzjrhv.supabase.co";
const STAGING_PUBLISHABLE_KEY = "sb_publishable_AIJvagsmB3vknIW9ykFERQ_T7aCkl5e";

const runtimeConfig = resolverConfigSupabase({
  deploymentEnv: import.meta.env.VITE_VERCEL_ENV,
  host: typeof window !== "undefined" ? window.location.hostname : "",
  envUrl: import.meta.env.VITE_SUPABASE_URL,
  envKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
  prodUrl: PROD_URL,
  prodKey: PROD_PUBLISHABLE_KEY,
  stagingUrl: STAGING_URL,
  stagingKey: STAGING_PUBLISHABLE_KEY,
});

export const ambienteSupabase = runtimeConfig.origem;
export const configurado = runtimeConfig.configurado;

/* Retorno do Auth na URL (link do e-mail ou volta do Google), lido ANTES de criar o cliente: o cliente
   consome os tokens do #hash de forma assíncrona e, quando o link vem com erro (expirado, já usado),
   não limpa a URL nem avisa a tela. Aqui o erro é guardado para a tela de login e a URL é limpa na hora. */
export const retornoAuthInicial = typeof window !== "undefined"
  ? lerRetornoAuth(window.location.href)
  : { tipo: null, temTokens: false, erro: null };
if (retornoAuthInicial.erro && typeof window !== "undefined") {
  const limpa = urlSemRetornoAuth(window.location.href);
  if (limpa) window.history.replaceState(window.history.state, "", limpa);
}

/*
  Sessão persistente por aparelho: o Supabase guarda a sessão no localStorage deste navegador e renova o
  token sozinho (autoRefreshToken). Fechar a aba ou o navegador não desloga; sair, revogar ou desativar sim.
  flowType "implicit" (o padrão desta versão, aqui explícito): o link de recuperação e o de convite podem ser
  abertos em outro aparelho ou navegador (pedido no notebook, aberto no celular). No PKCE o link só funciona
  no mesmo navegador que pediu, porque o code_verifier fica guardado nele.
*/
export const supabase = configurado
  ? createClient(runtimeConfig.url, runtimeConfig.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
    })
  : null;

/* Consulta pública do Auth (/auth/v1/settings) para saber se um provedor está ligado ANTES de sair do app:
   com o Google desligado no Supabase o navegador iria para uma página de erro em JSON.
   Devolve "ativo", "inativo" ou "sem_resposta". */
export async function verificarProvedorAuth(provedor) {
  if (!configurado) return "sem_resposta";
  try {
    const r = await fetch(`${runtimeConfig.url}/auth/v1/settings`, {
      headers: { apikey: runtimeConfig.anonKey },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return "sem_resposta";
    const dados = await r.json();
    return dados?.external?.[provedor] === true ? "ativo" : "inativo";
  } catch {
    return "sem_resposta";
  }
}

/* Traduz erro do Postgres/PostgREST em algo que o prestador entenda.
   Nunca devolvemos "erro desconhecido" nem escondemos falha. */
export function mensagemErro(erro) {
  if (!erro) return null;
  const codigo = erro.code || "";
  const texto = String(erro.message || "");

  if (codigo === "42501" || texto.includes("row-level security")) {
    return "Você não tem permissão para esta ação nesta empresa.";
  }
  if (codigo === "23505") return "Esse registro já existe.";
  if (codigo === "23503") return "Há um vínculo pendente que impede esta operação.";
  if (codigo === "PGRST301" || texto.includes("JWT")) {
    return "Sua sessão expirou. Entre novamente.";
  }
  if (texto.includes("Invalid login credentials")) return "E-mail ou senha incorretos.";
  if (texto.includes("Email not confirmed")) return "Confirme seu e-mail antes de entrar.";
  if (texto.includes("User already registered")) return "Já existe uma conta com esse e-mail.";
  if (texto.includes("Password should be")) return "A senha precisa ter ao menos 6 caracteres.";
  if (erro.name === "AuthRetryableFetchError" || /Failed to fetch|NetworkError|Load failed/.test(texto)) {
    // "Sem internet" só quando o aparelho está de fato offline; online, a falha é do servidor/configuração.
    const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
    return online
      ? "Não foi possível falar com o servidor agora. Tente novamente em instantes."
      : "Você está sem internet. Verifique a conexão e tente novamente.";
  }

  /* Erros estruturais do PostgREST/Postgres não devem chegar ao prestador com
     texto técnico. Traduzimos os conhecidos e registramos o original só no
     console, para diagnóstico. */
  if (codigo === "PGRST201" || /more than one relationship|could not embed/i.test(texto)) {
    registrarTecnico(erro);
    return "Não foi possível recarregar os dados. Se você acabou de salvar, atualize a tela antes de tentar novamente.";
  }
  if (codigo === "PGRST200" || /schema cache/i.test(texto)) {
    registrarTecnico(erro);
    return "Não foi possível carregar os dados agora. Tente novamente.";
  }
  if (codigo === "PGRST116") return "Registro não encontrado ou já removido.";
  if (codigo === "PGRST204") { registrarTecnico(erro); return "Não foi possível salvar: um campo esperado não existe mais. Recarregue a página."; }
  if (codigo === "23502") return "Preencha os campos obrigatórios antes de salvar.";
  if (codigo === "22P02" || codigo === "22007") return "Há um valor ou data em formato inválido.";
  if (codigo === "40001" || codigo === "55P03") return "Outra operação está usando este registro. Tente de novo em instantes.";
  if (codigo === "57014" || /timeout/i.test(texto)) return "A operação demorou demais. Tente novamente.";
  if (codigo === "42P01" || codigo === "42703" || /relation .* does not exist|column .* does not exist/i.test(texto)) {
    registrarTecnico(erro);
    return "Este recurso ainda não está disponível na sua conta.";
  }
  if (/^PGRST/.test(codigo) || /^[0-9A-Z]{5}$/.test(codigo)) {
    registrarTecnico(erro);
    return "Não foi possível concluir a operação agora. Tente novamente.";
  }

  return texto || "Não foi possível concluir a operação.";
}

/* Detalhe técnico fica no console para diagnóstico; nunca na tela do usuário. */
function registrarTecnico(erro) {
  // Erro estrutural/inesperado de banco ou RPC: além do console, vai para o log do servidor.
  reportarErro("rpc", { code: erro?.code, message: erro?.message });
  if (typeof console === "undefined") return;
  console.warn("[ZiisTec] erro técnico:", erro?.code || "sem código", erro?.message || erro);
}

export function sessaoExpirou(erro) {
  const texto = String(erro?.message || "");
  return erro?.code === "PGRST301" || texto.includes("JWT") || erro?.status === 401;
}
