/* Canal de suporte da ZiisTec nas telas de assinatura (bloqueio, Minha conta e Configurações).
   Vem do build, por duas variáveis PÚBLICAS (toda VITE_* vai para o bundle):
     VITE_SUPPORT_WHATSAPP  número com DDI e DDD (ex.: 55 11 9xxxx-xxxx); só os dígitos são usados
     VITE_SUPPORT_EMAIL     e-mail de atendimento
   Nada é inventado: sem valor válido o canal não aparece e o texto atual ("Entre em contato com a ZiisTec…")
   continua igual. Os builds da Vercel e da Hostinger precisam receber os mesmos valores. */

const texto = (v) => String(v ?? "").trim();
const ambiente = () => {
  try { return import.meta.env || {}; } catch { return {}; }
};

export function canalSuporte(env = ambiente()) {
  const digitos = texto(env.VITE_SUPPORT_WHATSAPP).replace(/[\s()+.-]/g, "");
  const whatsapp = /^[1-9]\d{9,14}$/.test(digitos) ? digitos : "";
  const bruto = texto(env.VITE_SUPPORT_EMAIL).toLowerCase();
  const email = bruto.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(bruto) ? bruto : "";
  return { whatsapp, email, configurado: Boolean(whatsapp || email) };
}

/* Links prontos para a tela: mensagem já preenchida com o nome da empresa (a pessoa pode editar antes de enviar). */
export function linksSuporte({ empresa = "", motivo = "renovar a assinatura" } = {}, canal = canalSuporte()) {
  const nome = texto(empresa).slice(0, 120);
  const mensagem = `Olá! Sou da empresa ${nome || "(nome da empresa)"} e quero ${motivo} da ZiisTec.`;
  const links = [];
  if (canal.whatsapp) {
    links.push({ tipo: "whatsapp", rotulo: "Falar no WhatsApp", href: `https://wa.me/${canal.whatsapp}?text=${encodeURIComponent(mensagem)}` });
  }
  if (canal.email) {
    links.push({
      tipo: "email",
      rotulo: `Enviar e-mail (${canal.email})`,
      href: `mailto:${canal.email}?subject=${encodeURIComponent("Assinatura ZiisTec")}&body=${encodeURIComponent(mensagem)}`,
    });
  }
  return links;
}
