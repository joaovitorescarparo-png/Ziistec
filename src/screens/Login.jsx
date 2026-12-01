import React, { useEffect, useRef, useState } from "react";
import { supabase, mensagemErro, configurado, retornoAuthInicial, verificarProvedorAuth } from "../lib/supabase";
import { redirectAuthAtual } from "../lib/authRedirect";
import { ZiisTecAppMark } from "../components/ZiisTecBrand";
import { googleAuthHabilitado } from "../lib/betaFlags";
import {
  AVISOS_LOGIN, AVISO_LOGIN_CHAVE, MENSAGEM_RECUPERACAO_NEUTRA, RECUPERACAO_INTERVALO_S,
  ehFalhaDeRede, mensagemErroAuth, mensagemRetornoAuth,
} from "../lib/authFluxo";

const anel = "focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-50";
const campo = "w-full rounded-xl bg-white ring-1 ring-slate-200 px-3.5 py-3 text-[15px] text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600";
const MENSAGEM_CADASTRO_NEUTRA = "Se o cadastro puder ser concluído, enviaremos as instruções para este e-mail. Se você já possui uma conta, entre normalmente ou use a recuperação de senha.";

function Botao({ children, onClick, variante = "primary", className = "", disabled, tipo = "button" }) {
  const estilos = {
    primary: "bg-teal-700 text-white hover:bg-teal-800",
    soft: "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50",
    ghost: "text-slate-600 hover:bg-slate-100",
  };
  return (
    <button type={tipo} onClick={onClick} disabled={disabled}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl font-medium text-sm px-4 py-3 transition-colors disabled:opacity-40 disabled:pointer-events-none ${estilos[variante]} ${anel} ${className}`}>
      {children}
    </button>
  );
}

const Campo = ({ label, children, dica }) => (
  <label className="block">
    <span className="block text-[13px] font-medium text-slate-600 mb-1.5">{label}</span>
    {children}
    {dica && <span className="block text-xs text-slate-400 mt-1.5">{dica}</span>}
  </label>
);

const online = () => (typeof navigator === "undefined" ? true : navigator.onLine !== false);

/* O erro do link (URL) e o aviso pós-troca de senha aparecem uma vez só por carregamento da página. */
let retornoDaUrlMostrado = false;
function estadoInicial() {
  const erroLink = !retornoDaUrlMostrado ? mensagemRetornoAuth(retornoAuthInicial?.erro) : null;
  if (erroLink) {
    const linkDeEmail = retornoAuthInicial?.erro?.codigo === "otp_expired" || retornoAuthInicial?.erro?.erro === "access_denied";
    return { modo: linkDeEmail ? "recuperar" : "entrar", erro: erroLink, aviso: null };
  }
  let chave = null;
  try { chave = typeof window !== "undefined" ? window.sessionStorage.getItem(AVISO_LOGIN_CHAVE) : null; } catch { chave = null; }
  const aviso = chave ? AVISOS_LOGIN[chave] : null;
  if (aviso?.tipo === "alert") return { modo: "recuperar", erro: aviso.texto, aviso: null };
  return { modo: "entrar", erro: null, aviso: aviso?.texto || null };
}

export default function Login() {
  const [inicial] = useState(estadoInicial);
  const [modo, setModo] = useState(inicial.modo);
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nome, setNome] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(inicial.erro);
  const [aviso, setAviso] = useState(inicial.aviso);
  const ultimoPedido = useRef(0);

  useEffect(() => {
    retornoDaUrlMostrado = true;
    try { if (typeof window !== "undefined") window.sessionStorage.removeItem(AVISO_LOGIN_CHAVE); } catch { /* armazenamento indisponível */ }
  }, []);

  const trocarModo = (novo) => { setModo(novo); setErro(null); setAviso(null); };

  const redirectSeguro = () => {
    const redirectTo = redirectAuthAtual();
    if (!redirectTo) setErro("Este endereço não está autorizado para autenticação da ZiisTec.");
    return redirectTo;
  };

  const entrar = async () => {
    if (!email.trim() || !senha) return;
    setOcupado(true); setErro(null); setAviso(null);
    let error = null;
    try { ({ error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })); } catch (e) { error = e; }
    if (error) setErro(mensagemErroAuth(error, { contexto: "entrar", online: online() }));
    setOcupado(false);
  };

  const criarConta = async () => {
    if (senha.length < 8) { setErro("Use uma senha com pelo menos 8 caracteres."); return; }
    setOcupado(true); setErro(null); setAviso(null);
    const emailRedirectTo = redirectSeguro();
    if (!emailRedirectTo) { setOcupado(false); return; }
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(), password: senha,
      options: {
        emailRedirectTo,
        data: { full_name: nome.trim(), ziistec_account_flow: "owner_signup" },
      },
    });
    if (error) setErro(mensagemErro(error));
    else if (!data.session) setAviso(MENSAGEM_CADASTRO_NEUTRA);
    setOcupado(false);
  };

  const google = async () => {
    setOcupado(true); setErro(null); setAviso(null);
    const redirectTo = redirectSeguro();
    if (!redirectTo) { setOcupado(false); return; }
    // Com o Google desligado no Supabase o navegador cairia numa página de erro em JSON: confere antes.
    const provedor = await verificarProvedorAuth("google");
    if (provedor !== "ativo") {
      setErro(provedor === "inativo"
        ? "O login com Google ainda não está disponível. Entre com e-mail e senha."
        : mensagemErroAuth({ name: "AuthRetryableFetchError" }, { contexto: "google", online: online() }));
      setOcupado(false);
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google", options: { redirectTo },
    });
    // Sem erro o navegador já está indo para o Google: o botão continua em "Aguarde…".
    if (error) { setErro(mensagemErroAuth(error, { contexto: "google", online: online() })); setOcupado(false); }
  };

  /* Recuperação: a resposta é sempre a mesma confirmação neutra (não revela se o e-mail tem conta).
     Só falha de rede aparece como erro, porque aí o pedido nem chegou ao servidor. */
  const recuperar = async () => {
    const alvo = email.trim();
    if (!alvo) { setErro("Informe o e-mail da sua conta."); return; }
    const restante = Math.ceil((ultimoPedido.current + RECUPERACAO_INTERVALO_S * 1000 - Date.now()) / 1000);
    if (ultimoPedido.current && restante > 0) {
      setErro(null);
      setAviso(`${MENSAGEM_RECUPERACAO_NEUTRA} Você pode pedir outro link em ${restante} s.`);
      return;
    }
    setErro(null); setAviso(null);
    const redirectTo = redirectSeguro();
    if (!redirectTo) return;
    setOcupado(true);
    let error = null;
    try { ({ error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo })); } catch (e) { error = e; }
    setOcupado(false);
    if (error && ehFalhaDeRede(error)) { setErro(mensagemErroAuth(error, { contexto: "recuperar", online: online() })); return; }
    ultimoPedido.current = Date.now();
    setAviso(MENSAGEM_RECUPERACAO_NEUTRA);
  };

  if (!configurado) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-start sm:items-center justify-center px-4 py-6 sm:py-10 font-sans overflow-x-hidden">
        <div className="w-full max-w-md text-center">
          <ZiisTecAppMark
            className="mx-auto mb-6"
            iconClassName="h-10 w-10"
            textClassName="text-2xl font-semibold tracking-tight text-slate-900"
          />
          <h1 className="text-xl font-semibold text-slate-900">Configuração pendente</h1>
          <p className="text-[15px] text-slate-600 mt-3 leading-relaxed">
            Este ambiente da ZiisTec não recebeu uma configuração Supabase válida. Por segurança, o acesso foi bloqueado.
          </p>
        </div>
      </div>
    );
  }

  const criando = modo === "criar";
  const recuperando = modo === "recuperar";
  /* BETA ACCESS · Google fica oculto até o provedor ser habilitado (VITE_ENABLE_GOOGLE_AUTH=true). */
  const googleAtivo = googleAuthHabilitado();
  const pronto = email.trim() && (criando ? senha.length >= 8 && nome.trim() : Boolean(senha));
  const campoEmail = (
    <Campo label="E-mail">
      <input className={campo} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" maxLength={320}
        onKeyDown={(e) => e.key === "Enter" && recuperando && email.trim() && !ocupado && recuperar()} />
    </Campo>
  );
  const mensagens = (
    <>
      {erro && <p role="alert" className="text-[13px] text-rose-700 bg-rose-50 ring-1 ring-rose-200/70 rounded-xl px-3.5 py-3">{erro}</p>}
      {aviso && <p role="status" className="text-[13px] text-teal-900 bg-teal-50 ring-1 ring-teal-200/70 rounded-xl px-3.5 py-3">{aviso}</p>}
    </>
  );

  if (recuperando) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-start sm:items-center justify-center px-4 py-6 sm:py-10 font-sans antialiased overflow-x-hidden">
        <div className="w-full max-w-md">
          <div className="text-center mb-6 sm:mb-8">
            <ZiisTecAppMark className="mx-auto mb-5" />
            <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Recuperar acesso</h1>
            <p className="text-[14px] text-slate-500 mt-1.5">Informe o e-mail da sua conta. Vamos enviar um link para você criar uma nova senha.</p>
          </div>
          <div className="bg-white rounded-2xl ring-1 ring-slate-200/70 p-5 sm:p-6 space-y-4">
            {campoEmail}
            {mensagens}
            <Botao className="w-full" disabled={!email.trim() || ocupado} onClick={recuperar}>
              {ocupado ? "Enviando…" : aviso ? "Enviar novo link" : "Enviar link de recuperação"}
            </Botao>
            <p className="text-[12.5px] text-slate-500 leading-relaxed">
              O link vale por tempo limitado e só pode ser usado uma vez. Se pedir mais de um, use sempre o mais recente.
            </p>
            <button onClick={() => trocarModo("entrar")} className={`min-h-11 w-full text-[13px] font-medium text-teal-800 hover:underline ${anel}`}>
              Voltar para entrar
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex items-start sm:items-center justify-center px-4 py-6 sm:py-10 font-sans antialiased overflow-x-hidden">
      <div className="w-full max-w-md">
        <div className="text-center mb-6 sm:mb-8">
          <ZiisTecAppMark className="mx-auto mb-5" />
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            {criando ? "Criar conta na ZiisTec" : "Entre na sua conta"}
          </h1>
          <p className="text-[14px] text-slate-500 mt-1.5">Gestão de serviços para quem trabalha em campo.</p>
          <p className="mt-3 inline-flex rounded-full bg-teal-50 px-3 py-1 text-[12px] font-semibold text-teal-800 ring-1 ring-teal-200/70">Acesso beta por convite</p>
        </div>

        <div className="bg-white rounded-2xl ring-1 ring-slate-200/70 p-5 sm:p-6 space-y-4">
          {criando && (
            <Campo label="Seu nome">
              <input className={campo} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome completo" maxLength={200} />
            </Campo>
          )}
          {campoEmail}
          <Campo label="Senha" dica={criando ? "Use pelo menos 8 caracteres. Uma senha única e longa é mais segura." : undefined}>
            <input className={campo} type="password" value={senha}
              autoComplete={criando ? "new-password" : "current-password"}
              onChange={(e) => setSenha(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && pronto && (criando ? criarConta() : entrar())}
              placeholder="Sua senha" />
          </Campo>

          {mensagens}

          <Botao className="w-full" disabled={!pronto || ocupado} onClick={criando ? criarConta : entrar}>
            {ocupado ? "Aguarde…" : criando ? "Criar conta" : "Entrar"}
          </Botao>

          {googleAtivo && (
            <>
              <div className="flex items-center gap-3">
                <span className="h-px bg-slate-200 flex-1" /><span className="text-[12px] text-slate-400">ou</span><span className="h-px bg-slate-200 flex-1" />
              </div>
              <Botao variante="soft" className="w-full" disabled={ocupado} onClick={google}>Entrar com Google</Botao>
            </>
          )}

          {criando && (
            <p className="text-[12.5px] text-slate-500 leading-relaxed">
              Durante o beta, só e-mails convidados criam uma empresa. Use o mesmo e-mail do convite.
            </p>
          )}

          <div className="flex justify-between gap-2 text-[13px] pt-1">
            {!criando
              ? <button onClick={() => trocarModo("recuperar")} className={`min-h-11 px-2 -ml-2 text-left text-slate-500 hover:text-slate-800 ${anel}`}>Esqueci minha senha</button>
              : <span />}
            <button onClick={() => trocarModo(criando ? "entrar" : "criar")}
              className={`min-h-11 px-2 -mr-2 text-right font-medium text-teal-800 hover:underline ${anel}`}>
              {criando ? "Já tenho conta" : "Criar conta"}
            </button>
          </div>
        </div>

        <p className="text-[12px] text-slate-400 text-center mt-5 leading-relaxed">
          Foi convidado por uma empresa? Use o e-mail do convite. A confirmação do seu próprio e-mail acontece antes de qualquer acesso à equipe.
        </p>
      </div>
    </div>
  );
}
