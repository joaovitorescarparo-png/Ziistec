import React from "react";
import { linksSuporte } from "../lib/supportContact";

/* Botões do canal de suporte configurado no build. Sem configuração não renderiza nada. */
export default function SupportContactLinks({ empresa = "", motivo, className = "" }) {
  const links = linksSuporte({ empresa, motivo });
  if (!links.length) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {links.map((l) => (
        <a key={l.tipo} href={l.href} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2">
          {l.rotulo}
        </a>
      ))}
    </div>
  );
}
