// Executa um componente/hook real com hooks determinísticos (efeitos rodam uma vez, na montagem) e
// módulos substituídos por mocks pelo nome do import. Mesma técnica de beta_access_hardening.test.mjs.
import fs from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import { transformSync } from 'esbuild';

export const read = (path) => fs.readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
export const tick = () => new Promise((resolve) => setImmediate(resolve));

export function harness(path, mocks = {}, globals = {}, { env = {} } = {}) {
  const slots = []; let cursor = 0; let effects = []; let mounted = false;
  const hookReact = { ...React,
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ||= { current: initial }; },
    useCallback(fn) { return fn; }, useMemo(fn) { return fn(); },
    useEffect(fn) { if (!mounted) effects.push(fn); }, lazy() { return () => null; },
  };
  const module = { exports: {} };
  const code = transformSync(read(path), { loader: 'jsx', format: 'cjs', logLevel: 'silent', define: { 'import.meta.env': JSON.stringify(env) } }).code;
  vm.runInNewContext(code, { module, exports: module.exports, console, URL, URLSearchParams, Date, Intl, TextEncoder, AbortSignal, ...globals,
    require(name) { if (name === 'react') return hookReact; if (name in mocks) return mocks[name]; return { __esModule: true, default: () => null }; },
  });
  return { exports: module.exports, render(fn, props) {
    cursor = 0; const out = fn(props);
    if (!mounted) { mounted = true; const pending = effects; effects = []; pending.forEach((effect) => effect()); }
    return out;
  } };
}

export function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
export function content(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (typeof tree !== 'object') return String(tree);
  if (Array.isArray(tree)) return tree.map(content).join('');
  return content(tree.props?.children);
}
export const find = (tree, type, text) => nodes(tree).find((n) => (n.type === type || (typeof n.type === 'function' && n.type.name === type)) && (text === undefined || content(n).includes(text)));

// Armazenamento de navegador em memória (localStorage/sessionStorage) com a API completa.
export function armazenamento(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, m };
}
