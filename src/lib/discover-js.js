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

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function parseURL(value, base) {
  try {
    return new URL(value, base).href;
  } catch {
    return null;
  }
}

// A URL for an absolute specifier or one starting with `/`, `./`, or `../`; `null` for a bare one
function parseURLLike(specifier, base) {
  return parseURL(specifier, /^\.{0,2}\//.test(specifier) ? base : undefined);
}

// A specifier map with keys normalized and invalid values as `null`, as browsers read it
function normalizeMap(map, urlBase) {
  const entries = Object.entries(isObject(map) ? map : {}).map(([key, value]) => {
    let address = typeof value === 'string' ? parseURLLike(value, urlBase) : null;
    if (key.endsWith('/') && !address?.endsWith('/')) address = null;
    return [parseURLLike(key, urlBase) ?? key, address];
  });
  return new Map(entries.filter(([key]) => key));
}

const normalized = new WeakMap();

function normalizeImportMap(importMap) {
  if (!normalized.has(importMap)) {
    const { imports, scopes, urlBase } = importMap;
    normalized.set(importMap, {
      imports: normalizeMap(imports, urlBase),
      scopes: Object.entries(isObject(scopes) ? scopes : {})
        .map(([prefix, map]) => [parseURL(prefix, urlBase), normalizeMap(map, urlBase)])
        .filter(([prefix]) => prefix)
        .sort(([a], [b]) => (a < b ? 1 : -1)),
    });
  }
  return normalized.get(importMap);
}

// A URL, `null` for a blocked or invalid mapping, `undefined` if the map doesn’t cover the specifier
function matchMap(specifier, map) {
  if (map.has(specifier)) return map.get(specifier);
  const prefix = [...map.keys()]
    .filter(key => key.endsWith('/') && specifier.startsWith(key))
    .sort((a, b) => b.length - a.length)[0];
  if (prefix === undefined) return undefined;
  const address = map.get(prefix);
  if (!address) return null;
  try {
    const url = new URL(specifier.slice(prefix.length), address).href;
    // `pkg/../x.js` mustn’t escape the mapped directory
    return url.startsWith(address) ? url : null;
  } catch {
    return null;
  }
}

// Resolves a module specifier imported by `urlReferrer` through an import map
// (scopes first, the most specific one first); `null` for one browsers can’t
// resolve—a bare specifier no mapping covers, or a blocked or invalid mapping
export function resolveSpecifier(specifier, urlReferrer, importMap) {
  const asURL = parseURLLike(specifier, urlReferrer);
  const key = asURL ?? specifier;

  if (isObject(importMap)) {
    const { imports, scopes } = normalizeImportMap(importMap);
    for (const [prefix, map] of scopes) {
      if (prefix !== urlReferrer && !(prefix.endsWith('/') && urlReferrer.startsWith(prefix))) continue;
      const result = matchMap(key, map);
      if (result !== undefined) return result;
    }
    const result = matchMap(key, imports);
    if (result !== undefined) return result;
  }
  return asURL;
}