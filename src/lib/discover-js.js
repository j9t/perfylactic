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

// Browsers reject the whole map if it, its `imports`, its `scopes`, or any scope isn’t an object
export function isValidImportMap(map) {
  return isObject(map)
    && (map.imports === undefined || isObject(map.imports))
    && (map.scopes === undefined || (isObject(map.scopes) && Object.values(map.scopes).every(isObject)));
}

const SPECIAL_SCHEMES = /^(ftp|file|https?|wss?):/;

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
function normalizeMap(map = {}, urlBase) {
  const entries = Object.entries(map).map(([key, value]) => {
    let address = typeof value === 'string' ? parseURLLike(value, urlBase) : null;
    if (key.endsWith('/') && !address?.endsWith('/')) address = null;
    return [parseURLLike(key, urlBase) ?? key, address];
  });
  return new Map(entries.filter(([key]) => key));
}

const normalized = new WeakMap();

const byPrefixDescending = ([a], [b]) => (a < b ? 1 : -1);

function normalizeImportMap(importMap) {
  if (!normalized.has(importMap)) {
    const { imports, scopes, urlBase } = importMap;
    normalized.set(importMap, {
      imports: normalizeMap(imports, urlBase),
      // By normalized URL, so a later scope replaces an earlier one for the same URL
      scopes: [...new Map(Object.entries(scopes ?? {})
        .map(([prefix, map]) => [parseURL(prefix, urlBase), normalizeMap(map, urlBase)])
        .filter(([prefix]) => prefix))]
        .sort(byPrefixDescending),
    });
  }
  return normalized.get(importMap);
}

// One import map from several, as browsers merge them: a specifier an earlier
// map (or the same scope of it) defines keeps its rule; unlike browsers, which
// also drop rules for modules resolved before a map was parsed, this assumes
// every map comes before the modules using it
export function mergeImportMaps(maps, urlBase) {
  const imports = new Map();
  const scopes = new Map();
  const addNew = (target, source) => {
    for (const [key, address] of source) if (!target.has(key)) target.set(key, address);
  };
  for (const map of maps) {
    const normalizedMap = normalizeImportMap({ ...map, urlBase });
    addNew(imports, normalizedMap.imports);
    for (const [prefix, scope] of normalizedMap.scopes) {
      if (!scopes.has(prefix)) scopes.set(prefix, new Map());
      addNew(scopes.get(prefix), scope);
    }
  }
  const merged = {
    imports: Object.fromEntries(imports),
    scopes: Object.fromEntries([...scopes].map(([prefix, scope]) => [prefix, Object.fromEntries(scope)])),
    urlBase,
  };
  // Stored as normalized, so resolving doesn’t parse the merged entries again
  normalized.set(merged, { imports, scopes: [...scopes].sort(byPrefixDescending) });
  return merged;
}

// A URL, `null` for a blocked or invalid mapping, `undefined` if the map doesn’t cover the specifier
function matchMap(specifier, map, asURL) {
  if (map.has(specifier)) return map.get(specifier);
  // Only bare specifiers and special URLs (HTTP, file, …) match by prefix
  if (asURL && !SPECIAL_SCHEMES.test(asURL)) return undefined;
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

  if (isValidImportMap(importMap)) {
    const { imports, scopes } = normalizeImportMap(importMap);
    for (const [prefix, map] of scopes) {
      if (prefix !== urlReferrer && !(prefix.endsWith('/') && urlReferrer.startsWith(prefix))) continue;
      const result = matchMap(key, map, asURL);
      if (result !== undefined) return result;
    }
    const result = matchMap(key, imports, asURL);
    if (result !== undefined) return result;
  }
  return asURL;
}