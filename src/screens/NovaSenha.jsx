import React, { useState } from "react";
import { supabase } from "../lib/supabase";
import { ZiisTecLogo } from "../components/ZiisTecBrand";
import { SENHA_MIN, ehSessaoAusente, mensagemErroAuth, validarNovaSenha } from "../lib/authFluxo";

const campo = "w-full rounded-xl bg-white ring-1 ring-slate-200 px-3.5 py-3 text-[15px] text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600";
const anel = "focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2";

/* Tela aberta pelo link de recuperação (evento PASSWORD_RECOVERY). Ao salvar, todas as sessões da conta são
   encerradas (aoConcluir) e a pessoa entra de novo com a senha nova. Link vencido no meio do caminho leva
   direto ao pedido de um link novo (aoCancelar). */
export default function NovaSenha({ aoConcluir, aoCancelar }) {
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);
  const [linkVencido, setLinkVencido] = useState(false);

  const salvar = async () => {
    setErro(null);
    const invalida = validarNovaSenha(senha, confirmacao);
    if (invalida) { setErro(invalida); return; }
    setOcupado(true);
    let error = null;
    try { ({ error } = await supabase.auth.updateUser({ password: senha })); } catch (e) { error = e; }
    if (error) {
      const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
      setErro(mensagemErroAuth(error, { contexto: "nova_senha", online }));
      setLinkVencido(ehSessaoAusente(error));
      setOcupado(false);
      return;
    }
    await aoConcluir?.();
  };

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex items-start sm:items-center justify-center px-4 py-6 sm:py-10 font-sans antialiased overflow-x-hidden">
      <div className="w-full max-w-md">
        <div className="text-center mb-6 sm:mb-8">
          <ZiisTecLogo className="h-14 sm:h-16 w-auto max-w-[230px] mx-auto mb-5" />
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Crie uma nova senha</h1>
          <p className="text-[14px] text-slate-500 mt-1.5">Escolha uma senha nova e exclusiva para sua conta ZiisTec.</p>
        </div>

        <div className="bg-white rounded-2xl ring-1 ring-slate-200/70 p-5 sm:p-6 space-y-4">
          <label className="block">
            <span className="block text-[13px] font-medium text-slate-600 mb-1.5">Nova senha</span>
            <input className={campo} type={mostrar ? "text" : "password"} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              value={senha} onChange={(e) => setSenha(e.target.value)} placeholder={`Mínimo de ${SENHA_MIN} caracteres`} />
            <span className="block text-xs text-slate-400 mt-1.5">Evite reutilizar uma senha de outro serviço.</span>
          </label>
          <label className="block">
            <span className="block text-[13px] font-medium text-slate-600 mb-1.5">Confirme a nova senha</span>
            <input className={campo} type={mostrar ? "text" : "password"} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !ocupado && salvar()} placeholder="Digite novamente" />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-[13px] text-slate-600">
            <input type="checkbox" checked={mostrar} onChange={(e) => setMostrar(e.target.checked)} className="h-4 w-4 accent-teal-700" />
            Mostrar as senhas
          </label>
          {erro && <p role="alert" className="text-[13px] text-rose-700 bg-rose-50 ring-1 ring-rose-200/70 rounded-xl px-3.5 py-3">{erro}</p>}
          {linkVencido ? (
            <button type="button" onClick={() => aoCancelar?.()}
              className={`w-full min-h-11 inline-flex items-center justify-center rounded-xl bg-teal-700 text-white font-medium text-sm px-4 py-3 hover:bg-teal-800 ${anel}`}>
              Pedir um novo link
            </button>
          ) : (
            <button type="button" disabled={ocupado || senha.length < SENHA_MIN || !confirmacao} onClick={salvar}
              className={`w-full min-h-11 inline-flex items-center justify-center rounded-xl bg-teal-700 text-white font-medium text-sm px-4 py-3 hover:bg-teal-800 disabled:opacity-40 disabled:pointer-events-none ${anel}`}>
              {ocupado ? "Salvando…" : "Salvar nova senha"}
            </button>
          )}
          {!linkVencido && (
            <button type="button" disabled={ocupado} onClick={() => aoCancelar?.("")}
              className={`w-full min-h-11 text-[13px] text-slate-500 hover:text-slate-800 disabled:opacity-40 ${anel}`}>
              Cancelar e voltar para o login
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
