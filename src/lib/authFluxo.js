/*
  Fluxos de autenticação sem React e sem rede (testáveis em Node):
  - lê o retorno do Supabase Auth na URL (fluxo implicit: tokens/erro no #hash; erros também podem vir em ?query);
  - remove da URL só os parâmetros do Auth (o app não usa #hash para rotas);
  - traduz erros do Auth para português claro, separando rede, limite, link expirado, provedor desligado etc.;
  - valida a nova senha.

  Recuperação de senha nunca revela se um e-mail está cadastrado: para quem não está autenticado,
  qualquer resposta que não seja falha de rede vira a mesma confirmação neutra.
*/

export const SENHA_MIN = 8;
// O Supabase Auth usa bcrypt: só os primeiros 72 bytes contam. Acima disso a senha seria truncada em silêncio.
export const SENHA_MAX_BYTES = 72;
export const RECUPERACAO_INTERVALO_S = 60;

export const MENSAGEM_RECUPERACAO_NEUTRA =
  "Se existir uma conta com esse e-mail, enviaremos as instruções de recuperação. O link chega em alguns minutos; confira também a caixa de spam.";

const PARAMS_AUTH = ["access_token", "refresh_token", "expires_in", "expires_at", "token_type", "provider_token", "provider_refresh_token", "type", "error", "error_code", "error_description", "sb"];

function lerUrl(href) {
  try { return new URL(String(href || "")); } catch { return null; }
}

function paramsDoHash(url) {
  const bruto = String(url?.hash || "").replace(/^#/, "");
  // Só tratamos como retorno do Auth um hash no formato chave=valor.
  return bruto.includes("=") ? new URLSearchParams(bruto) : new URLSearchParams();
}

/* Retorno do Auth na URL: tipo (recovery, signup, invite, magiclink, email_change), se trouxe tokens e o erro. */
export function lerRetornoAuth(href) {
  const url = lerUrl(href);
  const vazio = { tipo: null, temTokens: false, erro: null };
  if (!url) return vazio;
  const h = paramsDoHash(url);
  const q = url.searchParams;
  const pegar = (k) => h.get(k) || q.get(k) || "";
  const erroBruto = pegar("error");
  const codigo = pegar("error_code");
  const descricao = pegar("error_description");
  const tipo = pegar("type") || null;
  const erro = erroBruto || codigo || descricao
    ? { erro: erroBruto || "unspecified_error", codigo: codigo || "", descricao }
    : null;
  return { tipo, temTokens: Boolean(h.get("access_token")), erro };
}

/* A mesma URL sem os parâmetros do Auth. Devolve null se não havia nada para limpar. */
export function urlSemRetornoAuth(href) {
  const url = lerUrl(href);
  if (!url) return null;
  let mudou = false;
  const h = paramsDoHash(url);
  if ([...h.keys()].some((k) => PARAMS_AUTH.includes(k))) { url.hash = ""; mudou = true; }
  for (const k of ["error", "error_code", "error_description", "sb"]) {
    if (url.searchParams.has(k)) { url.searchParams.delete(k); mudou = true; }
  }
  return mudou ? `${url.pathname}${url.search}${url.hash}` : null;
}

/* Mensagem para um retorno com erro na URL (link do e-mail ou volta do Google). */
export function mensagemRetornoAuth(erro) {
  if (!erro) return null;
  const codigo = String(erro.codigo || "").toLowerCase();
  const texto = `${erro.erro || ""} ${erro.descricao || ""}`.toLowerCase();
  if (codigo === "otp_expired" || /expired|invalid or has expired|already been used/.test(texto) || erro.erro === "access_denied") {
    return "Este link expirou ou já foi usado. Peça um novo link abaixo.";
  }
  if (/provider is not enabled|unsupported provider/.test(texto)) {
    return "O login com Google ainda não está disponível. Entre com e-mail e senha.";
  }
  if (/oauth|state|external|exchange/.test(`${codigo} ${texto}`)) {
    return "Não foi possível concluir o login com o Google. Tente novamente.";
  }
  if (/email.*not.*confirmed/.test(texto)) return "Confirme seu e-mail antes de entrar.";
  return "Não foi possível concluir o acesso por este link. Tente novamente.";
}

export function ehFalhaDeRede(erro) {
  if (!erro) return false;
  const nome = String(erro.name || "");
  const texto = String(erro.message || erro || "");
  return nome === "AuthRetryableFetchError"
    || /Failed to fetch|NetworkError|Load failed|fetch failed|Network request failed/i.test(texto)
    || (erro.status === 0 && nome !== "");
}

const codigoDe = (erro) => String(erro?.code || erro?.error_code || "").toLowerCase();
const textoDe = (erro) => String(erro?.message || erro?.msg || "").toLowerCase();

export function ehLimiteDeTentativas(erro) {
  const codigo = codigoDe(erro);
  return erro?.status === 429 || codigo.startsWith("over_") || /rate limit|only request this after|too many requests/.test(textoDe(erro));
}

export function ehSessaoAusente(erro) {
  const codigo = codigoDe(erro);
  return erro?.name === "AuthSessionMissingError"
    || ["session_not_found", "session_expired", "refresh_token_not_found", "refresh_token_already_used", "bad_jwt"].includes(codigo)
    || /auth session missing|jwt expired|invalid jwt|session.*(not found|expired)/.test(textoDe(erro))
    || erro?.status === 401;
}

/*
  Erro do Auth em português. contexto:
  - "entrar" | "criar" | "google" | "nova_senha" | "recuperar"
  online: navigator.onLine (false = sem internet de fato).
*/
export function mensagemErroAuth(erro, { contexto = "entrar", online = true } = {}) {
  if (!erro) return null;
  if (ehFalhaDeRede(erro)) {
    return online === false
      ? "Você está sem internet. Verifique a conexão e tente novamente."
      : "Não foi possível falar com o servidor de login agora. Tente novamente em instantes.";
  }
  // Recuperação de senha sem login: nada além de falha de rede pode diferenciar e-mail cadastrado de não cadastrado.
  if (contexto === "recuperar") return MENSAGEM_RECUPERACAO_NEUTRA;

  const codigo = codigoDe(erro);
  const texto = textoDe(erro);
  if (ehLimiteDeTentativas(erro)) return "Muitas tentativas em pouco tempo. Aguarde um minuto e tente novamente.";
  if (codigo === "invalid_credentials" || texto.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (codigo === "email_not_confirmed" || texto.includes("email not confirmed")) {
    return "Confirme seu e-mail antes de entrar. Procure a mensagem da ZiisTec na sua caixa de entrada.";
  }
  if (codigo === "user_banned" || texto.includes("banned")) return "Este acesso está bloqueado. Fale com o responsável pela sua empresa.";
  if (/provider is not enabled|unsupported provider/.test(texto) || codigo === "provider_disabled") {
    return "O login com Google ainda não está disponível. Entre com e-mail e senha.";
  }
  if (codigo === "same_password" || texto.includes("should be different")) return "A nova senha precisa ser diferente da senha atual.";
  if (codigo === "weak_password" || texto.includes("password should")) {
    return `Escolha uma senha mais forte, com pelo menos ${SENHA_MIN} caracteres.`;
  }
  if (codigo === "signup_disabled" || texto.includes("signups not allowed")) return "Novos cadastros estão fechados no momento.";
  if (ehSessaoAusente(erro)) {
    return contexto === "nova_senha"
      ? "Seu link de recuperação expirou. Peça um novo link para criar a senha."
      : "Sua sessão expirou. Entre novamente.";
  }
  return "Não foi possível concluir agora. Tente novamente em instantes.";
}

/* Validação da nova senha (antes de enviar ao servidor). Devolve a mensagem de erro ou null. */
export function validarNovaSenha(senha, confirmacao) {
  const valor = String(senha || "");
  if (!valor.trim()) return "Digite a nova senha.";
  if (valor.length < SENHA_MIN) return `A nova senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if (new TextEncoder().encode(valor).length > SENHA_MAX_BYTES) return "A senha está longa demais. Use até 72 caracteres simples.";
  if (valor !== String(confirmacao || "")) return "As duas senhas precisam ser iguais.";
  return null;
}

/* Aviso de uso único mostrado na tela de login depois de uma troca de senha ou de um link expirado. */
export const AVISO_LOGIN_CHAVE = "ziistec_aviso_login";
export const RECUPERACAO_CHAVE = "ziistec_recuperacao_senha";
export const AVISOS_LOGIN = Object.freeze({
  senha_alterada: { tipo: "status", texto: "Senha alterada. Entre com a nova senha." },
  pedir_novo_link: { tipo: "alert", texto: "O link de recuperação expirou. Informe seu e-mail para receber um novo." },
});
