// References in JavaScript modules: static imports, which browsers fetch
// before the module runs (unlike `import()`, which may never run)

import { parse } from 'acorn';

const STATIC_IMPORTS = new Set(['ImportDeclaration', 'ExportAllDeclaration', 'ExportNamedDeclaration']);

export function discoverModuleImports(text) {
  let program;
  try {
    program = parse(text, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return [];
  }
  return program.body
    .filter(node => STATIC_IMPORTS.has(node.type) && typeof node.source?.value === 'string')
    .map(node => node.source.value);
}

// Resolves a module specifier against an import map’s `imports`; `null` for
// a bare specifier the map doesn’t cover (browsers fail on those, too)
export function resolveSpecifier(specifier, urlBase, importMap) {
  const imports = importMap?.imports ?? {};
  if (Object.hasOwn(imports, specifier)) return new URL(imports[specifier], importMap.urlBase).href;

  const prefix = Object.keys(imports)
    .filter(key => key.endsWith('/') && specifier.startsWith(key))
    .sort((a, b) => b.length - a.length)[0];
  if (prefix) return new URL(imports[prefix] + specifier.slice(prefix.length), importMap.urlBase).href;

  if (/^(\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(specifier)) {
    try {
      return new URL(specifier, urlBase).href;
    } catch {
      return null;
    }
  }
  return null;
}