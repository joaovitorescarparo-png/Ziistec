import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useSessao } from "./lib/useSessao";
import { supabase, mensagemErro, configurado, ambienteSupabase } from "./lib/supabase";
import Login from "./screens/Login";
import NovaSenha from "./screens/NovaSenha";
import Onboarding from "./screens/Onboarding";
import Carregando from "./screens/Carregando";
import AssistantPanel from "./components/AssistantPanel";
import { confirmDiscardNavigation } from "./lib/unsavedChanges";
import { setDraftScope } from "./lib/formDrafts";
import { estadosDeAberturaV2, recursoV2ExigeOwner, urlRecursoV2, voltaPeloHistorico } from "./lib/recursosV2";

const ZiisTecApp = lazy(() => import("./legacy/ZiisTecApp"));
const PlatformAdminGate = lazy(() => import("./screens/PlatformAdminGate"));
const WorkspaceV2Home = lazy(() => import("./screens/v2/WorkspaceV2Home"));
const ProductStockV2 = lazy(() => import("./screens/v2/ProductStockV2"));
const PurchasesV2 = lazy(() => import("./screens/v2/PurchasesV2"));
const QuoteAIV2 = lazy(() => import("./screens/v2/QuoteAIV2"));
const QuotesManagementV2 = lazy(() => import("./screens/v2/QuotesManagementV2"));
const WorkOrderSaleV2 = lazy(() => import("./screens/v2/WorkOrderSaleV2"));
const WorkOrderMemoryV2 = lazy(() => import("./screens/v2/WorkOrderMemoryV2"));
const ClientLocationsV2 = lazy(() => import("./screens/v2/ClientLocationsV2"));
const ManualWarrantyV2 = lazy(() => import("./screens/v2/ManualWarrantyV2"));
const MaintenanceContractsV2 = lazy(() => import("./screens/v2/MaintenanceContractsV2"));
const FinanceV2 = lazy(() => import("./screens/v2/FinanceV2"));
const SettingsV2 = lazy(() => import("./screens/v2/SettingsV2"));
const PostSaleV2 = lazy(() => import("./screens/v2/PostSaleV2"));

const PAPEL = { owner: "proprietario", technician: "tecnico" };
const STATUS_ASSINATURA = {
  trial: "trial", active: "ativa", past_due: "pendente",
  suspended: "suspensa", canceled: "cancelada",
};

function paraEmpresaApp(c) {
  return {
    id: c.id,
    nome: c.name || "",
    fantasia: c.trade_name || "",
    documento: c.tax_id || "",
    atividade: c.activity || "",
    telefone: c.phone || "",
    whatsapp: c.whatsapp || "",
    email: c.email || "",
    endereco: c.address || "",
    responsavel: c.owner_name || "",
    temEquipe: Boolean(c.has_team),
    validadePadrao: c.default_validity_days ?? 15,
    condicaoPadrao: c.default_payment_terms || "",
    observacaoPadrao: c.default_notes || "",
    logoPath: c.logo_path || null,
    criadaEm: (c.created_at || "").slice(0, 10),
  };
}

function paraEmpresaBanco(d) {
  return {
    name: d.nome, trade_name: d.fantasia || null, tax_id: d.documento || null,
    activity: d.atividade || null, phone: d.telefone || null, whatsapp: d.whatsapp || null,
    email: d.email || null, address: d.endereco || null, owner_name: d.responsavel || null,
    has_team: Boolean(d.temEquipe), default_validity_days: d.validadePadrao ?? 15,
    default_payment_terms: d.condicaoPadrao || null, default_notes: d.observacaoPadrao || null,
  };
}

function EstadoConexao() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" ? true : navigator.onLine);
  const [voltou, setVoltou] = useState(false);
  useEffect(() => {
    let timer;
    const on = () => {
      setOnline(true); setVoltou(true);
      clearTimeout(timer); timer = setTimeout(() => setVoltou(false), 3500);
    };
    const off = () => { clearTimeout(timer); setVoltou(false); setOnline(false); };
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { clearTimeout(timer); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  if (online && !voltou) return null;
  return (
    <div role="status" className={`fixed left-1/2 top-3 z-[10000] -translate-x-1/2 rounded-xl px-4 py-2.5 text-xs font-semibold shadow-lg ${online ? "bg-emerald-700 text-white" : "bg-amber-500 text-slate-950"}`}>
      {online ? "Conexão restabelecida" : "Sem internet — aguarde a conexão voltar antes de salvar"}
    </div>
  );
}

function AmbienteSemBanco({ motivo }) {
  const parcial = motivo === "invalid-env";
  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center px-5 font-sans">
      <div className="w-full max-w-lg rounded-3xl border border-slate-800 bg-slate-900/80 p-7 shadow-2xl shadow-black/30">
        <div className="inline-flex rounded-full border border-emerald-700/60 bg-emerald-950/50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-300">
          Ambiente protegido
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">ZiisTec V2 sem banco de homologação</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          Este preview está isolado e não pode usar o Supabase de produção como fallback.
          {parcial ? " A configuração de homologação está incompleta." : " O banco de homologação ainda não foi conectado."}
        </p>
        <div className="mt-5 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-300">
          <strong className="text-white">Produção protegida:</strong> nenhuma sessão ou dado real é carregado por este preview enquanto o ambiente separado não estiver configurado.
        </div>
        <p className="mt-5 text-xs leading-relaxed text-slate-500">
          Para habilitar a homologação, o preview precisa receber VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY do Supabase de staging.
        </p>
      </div>
    </div>
  );
}

function SeletorEmpresa({ sessao }) {
  if (sessao.membresias.length < 2) return null;
  return (
    <div className="fixed top-3 right-3 z-[9999] rounded-xl border border-slate-200 bg-white/95 shadow-sm backdrop-blur px-2 py-1.5">
      <select
        aria-label="Empresa ativa"
        disabled={sessao.trocandoEmpresa}
        value={sessao.empresaId || ""}
        onChange={(e) => sessao.trocarEmpresa(e.target.value)}
        className="max-w-[220px] bg-transparent text-xs font-medium text-slate-700 outline-none disabled:opacity-60"
      >
        {sessao.membresias.map((m) => (
          <option key={m.company_id} value={m.company_id}>
            {m.companies?.trade_name || m.companies?.name || "Empresa"}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ETAPA A — o ZiisTec volta a ser um só.
   O antigo atalho flutuante "Abrir ZiisTec V2" foi removido do produto final:
   a V2 deixa de ser um hub paralelo e passa a ser absorvida pelas abas da
   aplicação principal. As rotas ?v2=... continuam existindo, sem entrada
   visível, apenas para teste técnico durante a transição — e mantêm os
   mesmos owner gates de antes. */

const workspaceInicial = () => {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("v2") || null;
};
// Entrada de histórico criada quando o Assistente abre um registro: Voltar (inclusive no Android) retorna à origem.
const ASSISTANT_RECORD_STATE = "ziistecAssistantRecord";

export default function App() {
  const s = useSessao();
  const [workspaceV2, setWorkspaceV2] = useState(workspaceInicial);
  const [quoteSeed, setQuoteSeed] = useState("");
  const [assistantRevision, setAssistantRevision] = useState(0);
  const [assistantWorkOrder, setAssistantWorkOrder] = useState(null);

  const navegarV2 = (valor) => {
    setWorkspaceV2(valor || null);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (valor) url.searchParams.set("v2", valor);
    else url.searchParams.delete("v2");
    // Preserva o estado do histórico: a marca "aberta pelo app principal" não pode se perder ao trocar de tela V2.
    window.history.replaceState(window.history.state || {}, "", `${url.pathname}${url.search}${url.hash}`);
  };

  // Bloco 7: rascunho local só vale para o usuário + empresa desta sessão (outro escopo é apagado).
  const draftUserId = s.sessaoAuth?.user?.id || null;
  useEffect(() => {
    setDraftScope(draftUserId && s.empresaId ? { userId: draftUserId, companyId: s.empresaId } : null);
  }, [draftUserId, s.empresaId]);

  // Voltar do navegador sincroniza a tela com a URL (?v2= continua sendo a fonte da rota técnica).
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const sincronizar = () => setWorkspaceV2(workspaceInicial());
    window.addEventListener("popstate", sincronizar);
    return () => window.removeEventListener("popstate", sincronizar);
  }, []);

  // Tela aberta pelo Assistente fecha voltando no histórico; as demais seguem para o hub V2 como antes.
  const fecharWorkspace = (destino) => {
    if (typeof window !== "undefined" && (window.history.state?.[ASSISTANT_RECORD_STATE] || voltaPeloHistorico(window.history.state))) { window.history.back(); return; }
    navegarV2(destino);
  };

  const abrirWorkspaceV2 = (valor) => {
    if (!confirmDiscardNavigation()) return;
    if (valor === "orcamento-ia") setQuoteSeed("");
    navegarV2(valor);
  };

  // Abre uma tela V2 a partir do app principal: a aba de origem fica no histórico e Voltar/Fechar retorna a ela.
  const abrirRecursoV2 = (chave, opcoes = {}) => {
    if (typeof window === "undefined") return false;
    if (recursoV2ExigeOwner(chave) && s.membresiaAtual?.role !== "owner") return false;
    if (!confirmDiscardNavigation()) return false;
    const { origemState, telaState } = estadosDeAberturaV2(window.history.state, opcoes.origem);
    window.history.replaceState(origemState, "", window.location.href);
    window.history.pushState(telaState, "", urlRecursoV2(window.location.href, chave, opcoes.params));
    setWorkspaceV2(chave);
    return true;
  };

  const abrirOrcamentoDaGarantia = (seed) => {
    setQuoteSeed(String(seed || "").slice(0, 12000));
    navegarV2("orcamento-ia");
  };

  const contexto = useMemo(() => {
    if (!s.empresa || !s.membresiaAtual || !s.perfil) return null;
    const empresa = paraEmpresaApp(s.empresa);
    const usuarios = [{
      id: s.perfil.id, nome: s.perfil.full_name || s.perfil.email, email: s.perfil.email,
      papelPlataforma: s.perfil.is_platform_admin ? "platform_admin" : undefined,
      ultimoAcesso: (s.perfil.last_seen_at || "").slice(0, 10) || null,
    }];
    const membresias = s.membresias.map((m) => ({
      id: m.id, usuarioId: s.perfil.id, empresaId: m.company_id,
      papel: PAPEL[m.role] || "tecnico", ativo: m.status === "active",
      desde: (m.created_at || "").slice(0, 10),
    }));
    const assinatura = s.assinatura
      ? {
          id: s.assinatura.id, empresaId: s.assinatura.company_id,
          // Técnico recebe só situação e período (0122): sem plano e sem valor.
          plano: s.assinatura.plan ?? null, valor: s.assinatura.amount == null ? null : Number(s.assinatura.amount),
          status: STATUS_ASSINATURA[s.assinatura.status] || "ativa",
          inicio: s.assinatura.current_period_start,
          proximaCobranca: s.assinatura.current_period_end,
        }
      : null;

    return {
      chave: `${s.perfil.id}:${s.empresaId}:${s.membresiaAtual.role}:${s.assinatura?.status}`,
      empresa, usuarios, membresias, assinatura,
      sessao: { usuarioId: s.perfil.id, membresiaId: s.membresiaAtual.id },
      sair: s.sair,
      recarregar: s.recarregar,
      assistantRevision,
      onAssistantWorkOrder: setAssistantWorkOrder,
      /* ETAPA A — ponto de integração: as telas do shell principal podem
         abrir um recurso V2 pontual sem sair da navegação antiga. As etapas
         C a E usam isto para absorver as funções V2 aba por aba. */
      abrirRecursoV2,
      salvarEmpresa: async (dados) => {
        const { error } = await supabase.from("companies")
          .update(paraEmpresaBanco(dados)).eq("id", s.empresaId);
        return error ? mensagemErro(error) : null;
      },
    };
  }, [s.perfil, s.empresa, s.membresiaAtual, s.assinatura, s.membresias, s.empresaId, s.sair, s.recarregar, assistantRevision]);

  const assistantEnabled = configurado && s.sessaoAuth && contexto && !s.carregando && !s.erro &&
    !s.recuperandoSenha && !s.ehPlataforma && !s.precisaEmpresa && !s.trocandoEmpresa &&
    s.membresiaAtual?.status === 'active' && ['owner', 'technician'].includes(s.membresiaAtual?.role) &&
    // Em Production o servidor recusa o Assistente (api/assistant.js): o painel não aparece para
    // não levar a erro. Mesma regra de src/lib/recursosDisponiveis.js (origem do resolvedor).
    !/production/.test(String(ambienteSupabase || ''));
  const openAssistantRecord = (record) => {
    const targets = { client: ['clientes-locais', 'client'], product: ['produtos', 'product'],
      work_order: ['memoria-os', 'wo'], quote: ['orcamentos'], financial_entry: ['financeiro'] };
    const target = targets[record.entityType];
    if (!target || !record.id || (record.entityType !== 'work_order' && s.membresiaAtual?.role !== 'owner')) return;
    // Abrir o registro troca a tela inteira: formulário com alterações pergunta antes de descartar.
    if (!confirmDiscardNavigation()) return;
    const url = new URL(window.location.href);
    for (const key of ['client', 'product', 'wo']) url.searchParams.delete(key);
    url.searchParams.set('v2', target[0]);
    if (target[1]) url.searchParams.set(target[1], record.id);
    // pushState (não replaceState): o registro aberto ganha uma entrada própria e Voltar retorna à origem.
    window.history.pushState({ [ASSISTANT_RECORD_STATE]: true }, '', `${url.pathname}${url.search}${url.hash}`);
    setWorkspaceV2(target[0]);
  };
  const comConexao = (conteudo) => <><EstadoConexao />{conteudo}
    {assistantEnabled && <AssistantPanel key={contexto.chave} companyId={s.empresaId} role={s.membresiaAtual.role}
      currentWorkOrder={workspaceV2 ? null : assistantWorkOrder}
      onOpenRecord={openAssistantRecord} onChanged={() => setAssistantRevision(value => value + 1)} />}
  </>;

  if (!configurado) return comConexao(<AmbienteSemBanco motivo={ambienteSupabase} />);
  if (s.carregando) return comConexao(<Carregando texto="Abrindo o ZiisTec" />);
  if (s.recuperandoSenha && s.sessaoAuth) return comConexao(<NovaSenha aoConcluir={s.finalizarRecuperacaoSenha} aoCancelar={s.cancelarRecuperacaoSenha} />);
  if (!s.sessaoAuth) return comConexao(<Login />);

  if (s.erro) {
    return comConexao(
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 font-sans">
        <div className="max-w-md text-center">
          <p className="text-[15px] text-slate-800 font-medium">Não consegui carregar sua conta</p>
          <p className="text-[14px] text-slate-500 mt-2 leading-relaxed">{s.erro}</p>
          <div className="flex gap-3 justify-center mt-6">
            <button onClick={s.recarregar} className="rounded-xl bg-teal-700 text-white text-sm px-4 py-3 font-medium">Tentar de novo</button>
            <button onClick={s.sair} className="rounded-xl text-slate-600 text-sm px-4 py-3 hover:bg-slate-100">Sair</button>
          </div>
        </div>
      </div>
    );
  }

  if (s.ehPlataforma && s.perfil) {
    return comConexao(
      <Suspense fallback={<Carregando texto="Verificando administração" />}>
        <PlatformAdminGate perfil={s.perfil} sair={s.sair} />
      </Suspense>
    );
  }

  if (s.precisaEmpresa) {
    return comConexao(<Onboarding perfil={s.perfil} sair={s.sair} aoCriar={async () => { await s.recarregar(); }} />);
  }

  if (!contexto || s.trocandoEmpresa) return comConexao(<Carregando texto={s.trocandoEmpresa ? "Trocando de empresa" : "Carregando sua empresa"} />);

  const owner = s.membresiaAtual?.role === "owner";
  const companyName = contexto.empresa.fantasia || contexto.empresa.nome;
  const workspaceProps = { companyId:s.empresaId, companyName, userId:s.perfil.id, onClose:() => fecharWorkspace("home") };

  if (workspaceV2 === "home") return comConexao(<Suspense fallback={<Carregando texto="Abrindo o ZiisTec V2"/>}><WorkspaceV2Home companyName={companyName} owner={owner} onOpen={abrirWorkspaceV2} onClose={() => navegarV2(null)}/></Suspense>);
  if (workspaceV2 === "produtos" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo produtos e estoque"/>}><ProductStockV2 {...workspaceProps} initialProductId={new URLSearchParams(window.location.search).get("product")}/></Suspense>);
  if (workspaceV2 === "compras" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo compras"/>}><PurchasesV2 {...workspaceProps}/></Suspense>);
  if (workspaceV2 === "clientes-locais" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo clientes e locais"/>}><ClientLocationsV2 {...workspaceProps} initialClientId={new URLSearchParams(window.location.search).get("client")}/></Suspense>);
  if (workspaceV2 === "orcamentos" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo gestão de orçamentos"/>}><QuotesManagementV2 {...workspaceProps} onNew={() => { setQuoteSeed(""); navegarV2("orcamento-ia"); }}/></Suspense>);
  if (workspaceV2 === "orcamento-ia" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo orçamento com IA"/>}><QuoteAIV2 {...workspaceProps} initialText={quoteSeed} onClose={() => { setQuoteSeed(""); navegarV2("orcamentos"); }}/></Suspense>);
  if (workspaceV2 === "garantias" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo garantias"/>}><ManualWarrantyV2 {...workspaceProps} onQuoteFromWarranty={abrirOrcamentoDaGarantia}/></Suspense>);
  if (workspaceV2 === "contratos" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo preventivas e contratos"/>}><MaintenanceContractsV2 {...workspaceProps}/></Suspense>);
  if (workspaceV2 === "financeiro" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo financeiro"/>}><FinanceV2 {...workspaceProps}/></Suspense>);
  if (workspaceV2 === "configuracoes" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo configurações"/>}><SettingsV2 {...workspaceProps}/></Suspense>);
  if (workspaceV2 === "pos-venda" && owner) return comConexao(<Suspense fallback={<Carregando texto="Abrindo pós-venda"/>}><PostSaleV2 {...workspaceProps} onClose={() => fecharWorkspace(null)}/></Suspense>);
  if (workspaceV2 === "venda-os") return comConexao(<Suspense fallback={<Carregando texto="Abrindo venda na ordem de serviço"/>}><WorkOrderSaleV2 {...workspaceProps} owner={owner}/></Suspense>);
  if (workspaceV2 === "memoria-os") return comConexao(<Suspense fallback={<Carregando texto="Abrindo memória técnica"/>}><WorkOrderMemoryV2 {...workspaceProps} owner={owner} initialWorkOrderId={new URLSearchParams(window.location.search).get("wo")}/></Suspense>);

  return comConexao(
    <>
      <SeletorEmpresa sessao={s} />
      <Suspense fallback={<Carregando texto="Carregando seu ambiente" />}>
        <ZiisTecApp key={contexto.chave} contexto={contexto} />
      </Suspense>
    </>
  );
}

/* FIELD WORKFLOW V1 · wave 4b · global search + post sale */
