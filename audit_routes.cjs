
const fs = require('fs');
const path = require('path');

function walk(dir, predicate) {
  let res = [];
  if (!fs.existsSync(dir)) return res;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      res = res.concat(walk(p, predicate));
    } else if (predicate(f, p)) {
      res.push(p);
    }
  }
  return res;
}

function joinUrl(...parts) {
  const cleaned = parts
    .map((p) => String(p || '').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
  return '/' + cleaned.join('/');
}

function normalizePattern(p) {
  return p
    .split('?')[0]
    .replace(/\[([^\]]+)\]/g, ':$1')
    .replace(/\$\{[^}]+\}/g, ':param')
    .replace(/\/+$/, '') || '/';
}

function routeMatches(pattern, actualPath) {
  const patSegs = normalizePattern(pattern).split('/').filter(Boolean);
  const actSegs = normalizePattern(actualPath).split('/').filter(Boolean);
  // Handle catch-all [...slug]
  const catchAllIdx = patSegs.findIndex((s) => s.startsWith(':...'));
  if (catchAllIdx !== -1) {
    if (actSegs.length < catchAllIdx) return false;
    for (let i = 0; i < catchAllIdx; i++) {
      if (!patSegs[i].startsWith(':') && patSegs[i] !== actSegs[i]) return false;
    }
    return true;
  }
  if (patSegs.length !== actSegs.length) return false;
  for (let i = 0; i < patSegs.length; i++) {
    if (patSegs[i].startsWith(':') || actSegs[i].startsWith(':')) continue;
    if (patSegs[i] !== actSegs[i]) return false;
  }
  return true;
}

// 1. Parse NestJS Controllers (backend/src/modules/**/*.controller.ts + backend/src/app.controller.ts)
const nestRoutes = [];
const controllerFiles = [
  ...(fs.existsSync('backend/src/app.controller.ts') ? ['backend/src/app.controller.ts'] : []),
  ...walk('backend/src/modules', (f) => f.endsWith('.controller.ts')),
];

for (const f of controllerFiles) {
  const c = fs.readFileSync(f, 'utf8');
  const isRootApp = path.basename(f) === 'app.controller.ts';
  const baseMatch = c.match(/@Controller\(\s*(?:['"]([^'"]*)['"])?\s*\)/);
  const base = baseMatch && baseMatch[1] ? baseMatch[1] : '';
  const lines = c.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/@(Get|Post|Put|Delete|Patch)\(\s*(?:['"]([^'"]*)['"])?\s*\)/);
    if (!m) continue;
    const verb = m[1].toUpperCase();
    const sub = m[2] || '';
    const fullPath = isRootApp
      ? sub
        ? joinUrl(base, sub)
        : '/'
      : joinUrl('api/v1', base, sub);

    let method = '';
    for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
      const fnMatch = lines[j].match(/(?:async\s+)?(\w+)\s*\(/);
      if (fnMatch) {
        method = fnMatch[1];
        break;
      }
    }
    nestRoutes.push({ verb, path: fullPath, file: f, handler: method });
  }
}

console.log(`=== 1. NestJS Backend Routes (${nestRoutes.length}) ===`);
for (const r of nestRoutes) {
  console.log(`  ${r.verb.padEnd(7)} ${r.path.padEnd(42)} -> ${path.basename(r.file)}#${r.handler}`);
}

// 2. Parse Next.js API Routes (frontend/src/app/api/**/route.ts)
const nextApiRoutes = [];
const apiFiles = walk('frontend/src/app/api', (f) => f === 'route.ts' || f === 'route.js');
for (const f of apiFiles) {
  const rel = path.relative('frontend/src/app', path.dirname(f)).replace(/\\/g, '/');
  const apiPath = '/' + rel;
  const content = fs.readFileSync(f, 'utf8');
  const methods = new Set();
  for (const match of content.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)) {
    methods.add(match[1]);
  }
  nextApiRoutes.push({ path: apiPath, methods: Array.from(methods), file: f });
}

console.log(`\n=== 2. Next.js API Routes (${nextApiRoutes.length}) ===`);
for (const r of nextApiRoutes) {
  console.log(`  [${r.methods.join(', ').padEnd(22)}] ${r.path}`);
}

// 3. Parse Next.js Pages & vercel.json Rewrites
const pageFiles = walk('frontend/src/app', (f) => f === 'page.tsx' || f === 'page.jsx');
const pageRoutes = pageFiles.map((f) => {
  const rel = path.relative('frontend/src/app', path.dirname(f)).replace(/\\/g, '/');
  return rel ? '/' + rel : '/';
});
console.log(`\n=== 3. Next.js App Pages (${pageRoutes.length}) & vercel.json Rewrites ===`);
console.log('  Pages:', pageRoutes.join(', '));

let vercelErrors = [];
if (!fs.existsSync('vercel.json')) {
  vercelErrors.push('vercel.json is missing');
} else {
  const vj = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const rewrites = vj.rewrites || [];
  const requiredRewrites = [
    { source: '/api/v1/(.*)', service: 'backend' },
    { source: '/health', service: 'backend' },
    { source: '/api/(.*)', service: 'frontend' },
    { source: '/(.*)', service: 'frontend' },
  ];
  for (const req of requiredRewrites) {
    const found = rewrites.find(
      (rw) => rw.source === req.source && rw.destination && rw.destination.service === req.service
    );
    if (!found) {
      vercelErrors.push(`Missing vercel.json rewrite: ${req.source} -> ${req.service}`);
    } else {
      console.log(`  vercel.json OK: ${req.source} -> ${req.service}`);
    }
  }
}

// 4. Cross-Check Frontend fetch(...) Callers against Next.js /api/* and NestJS /api/v1/*
function skipWsAndComments(str, pos) {
  let i = pos;
  while (i < str.length) {
    const ch = str[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '/' && str[i + 1] === '/') {
      i += 2;
      while (i < str.length && str[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && str[i + 1] === '*') {
      i += 2;
      while (i < str.length && !(str[i] === '*' && str[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

function scanQuotedLiteral(str, startIdx) {
  const quote = str[startIdx];
  let i = startIdx + 1;
  if (quote === '\'' || quote === '"') {
    while (i < str.length) {
      if (str[i] === '\\') {
        i += 2;
        continue;
      }
      if (str[i] === quote) {
        return { value: str.slice(startIdx + 1, i), endIdx: i + 1 };
      }
      i++;
    }
    return { value: str.slice(startIdx + 1), endIdx: str.length };
  }
  // Template literal (`...`) with balanced ${...} support
  let exprDepth = 0;
  const innerStack = [];
  while (i < str.length) {
    if (exprDepth === 0) {
      if (str[i] === '\\') {
        i += 2;
        continue;
      }
      if (str[i] === '`') {
        return { value: str.slice(startIdx + 1, i), endIdx: i + 1 };
      }
      if (str[i] === '$' && str[i + 1] === '{') {
        exprDepth = 1;
        innerStack.push('brace');
        i += 2;
        continue;
      }
      i++;
    } else {
      const top = innerStack[innerStack.length - 1];
      if (top === 'template') {
        if (str[i] === '\\') {
          i += 2;
          continue;
        }
        if (str[i] === '`') {
          innerStack.pop();
          i++;
          continue;
        }
        if (str[i] === '$' && str[i + 1] === '{') {
          exprDepth++;
          innerStack.push('brace');
          i += 2;
          continue;
        }
        i++;
      } else {
        const ch = str[i];
        if (ch === '\'' || ch === '"') {
          i = scanQuotedLiteral(str, i).endIdx;
          continue;
        }
        if (ch === '`') {
          innerStack.push('template');
          i++;
          continue;
        }
        if (ch === '{') {
          exprDepth++;
          innerStack.push('brace');
          i++;
          continue;
        }
        if (ch === '}') {
          innerStack.pop();
          exprDepth--;
          i++;
          continue;
        }
        i++;
      }
    }
  }
  return { value: str.slice(startIdx + 1), endIdx: str.length };
}

function extractBalancedBraces(str, openBraceIdx) {
  const stack = ['brace'];
  let braceDepth = 1;
  const topLevelParts = [];
  let i = openBraceIdx + 1;

  while (i < str.length && stack.length > 0) {
    const mode = stack[stack.length - 1];
    if (mode === 'template') {
      if (str[i] === '\\') {
        if (braceDepth === 1) topLevelParts.push(str.slice(i, i + 2));
        i += 2;
        continue;
      }
      if (str[i] === '`') {
        stack.pop();
        if (braceDepth === 1) topLevelParts.push('`');
        i++;
        continue;
      }
      if (str[i] === '$' && str[i + 1] === '{') {
        braceDepth++;
        stack.push('brace');
        if (braceDepth === 2) topLevelParts.push('${}');
        i += 2;
        continue;
      }
      if (braceDepth === 1) topLevelParts.push(str[i]);
      i++;
      continue;
    }

    // mode === 'brace'
    const ch = str[i];
    if (ch === '/' && str[i + 1] === '/') {
      i += 2;
      while (i < str.length && str[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && str[i + 1] === '*') {
      i += 2;
      while (i < str.length && !(str[i] === '*' && str[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const lit = scanQuotedLiteral(str, i);
      if (braceDepth === 1) topLevelParts.push(str.slice(i, lit.endIdx));
      i = lit.endIdx;
      continue;
    }
    if (ch === '`') {
      stack.push('template');
      if (braceDepth === 1) topLevelParts.push('`');
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      stack.push('brace');
      if (braceDepth === 2) topLevelParts.push('{}');
      i++;
      continue;
    }
    if (ch === '}') {
      stack.pop();
      braceDepth--;
      if (braceDepth === 0) {
        return {
          rawOpts: str.slice(openBraceIdx, i + 1),
          topLevelOpts: topLevelParts.join(''),
          endIdx: i + 1,
        };
      }
      i++;
      continue;
    }
    if (braceDepth === 1) topLevelParts.push(ch);
    i++;
  }

  return {
    rawOpts: str.slice(openBraceIdx),
    topLevelOpts: topLevelParts.join(''),
    endIdx: str.length,
  };
}

function extractDynamicArg(str, argStart) {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let i = argStart;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = scanQuotedLiteral(str, i).endIdx;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) break;
      parenDepth--;
    } else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth--;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) break;
    i++;
  }
  return str.slice(argStart, i).trim();
}

function isPrecededByLineComment(str, idx) {
  const lineStart = str.lastIndexOf('\n', idx) + 1;
  const prefix = str.slice(lineStart, idx);
  let quote = null;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
    } else {
      if (ch === '\'' || ch === '"' || ch === '`') quote = ch;
      else if (ch === '/' && prefix[i + 1] === '/') return true;
    }
  }
  return false;
}

const frontendSourceFiles = walk('frontend/src', (f) => /\.(ts|tsx|js|jsx)$/.test(f));
const apiMismatches = [];
const legacyV1Info = [];
const dynamicFetchInfo = [];
let checkedCalls = 0;

for (const f of frontendSourceFiles) {
  const content = fs.readFileSync(f, 'utf8');
  const fetchRegex = /\bfetch\s*\(/g;
  let match;
  while ((match = fetchRegex.exec(content)) !== null) {
    const before = content.slice(Math.max(0, match.index - 32), match.index);
    if (/\bfunction\s+$/.test(before)) continue;
    if (/\.\s*$/.test(before) && !/(?:window|globalThis)\s*\.\s*$/.test(before)) continue;
    if (isPrecededByLineComment(content, match.index)) continue;

    const argStart = skipWsAndComments(content, match.index + match[0].length);
    if (argStart >= content.length || content[argStart] === ')') continue;

    const firstCh = content[argStart];
    if (firstCh !== '\'' && firstCh !== '"' && firstCh !== '`') {
      const expr = extractDynamicArg(content, argStart);
      if (expr) {
        const line = content.slice(0, match.index).split(/\r?\n/).length;
        dynamicFetchInfo.push({ file: f, line, expr });
      }
      continue;
    }

    const { value: rawUrl, endIdx: strEndIdx } = scanQuotedLiteral(content, argStart);
    let topLevelOpts = '';
    const afterUrl = skipWsAndComments(content, strEndIdx);
    if (content[afterUrl] === ',') {
      const optStart = skipWsAndComments(content, afterUrl + 1);
      if (content[optStart] === '{') {
        topLevelOpts = extractBalancedBraces(content, optStart).topLevelOpts;
      }
    }

    const methodMatch = topLevelOpts.match(/\bmethod\s*:\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`]/i);
    const hasExplicitDynamicMethod = /\bmethod\s*:/.test(topLevelOpts) && !methodMatch;
    const httpMethod = methodMatch ? methodMatch[1].toUpperCase() : 'GET';

    if (rawUrl.startsWith('/api/') && !rawUrl.startsWith('/api/v1/')) {
      checkedCalls++;
      const matched = nextApiRoutes.find((r) => routeMatches(r.path, rawUrl));
      if (!matched) {
        apiMismatches.push({ file: f, method: httpMethod, url: rawUrl, reason: 'No matching Next.js API route' });
      } else if (!hasExplicitDynamicMethod && !matched.methods.includes(httpMethod)) {
        apiMismatches.push({
          file: f,
          method: httpMethod,
          url: rawUrl,
          reason: `Method ${httpMethod} not exported (available: ${matched.methods.join(', ')})`,
        });
      }
    } else if (
      rawUrl.includes('API_BASE') ||
      rawUrl.includes('getApiBaseUrl()') ||
      rawUrl.startsWith('/api/v1/')
    ) {
      checkedCalls++;
      let nestPath = rawUrl
        .replace(/^\$\{[^}]+\}/, '')
        .split('?')[0];
      if (!nestPath.startsWith('/api/v1')) {
        nestPath = joinUrl('api/v1', nestPath);
      }
      legacyV1Info.push({ file: f, method: httpMethod, url: nestPath });
      const matched = nestRoutes.find(
        (r) => routeMatches(r.path, nestPath) && (hasExplicitDynamicMethod || r.verb === httpMethod)
      );
      if (!matched) {
        apiMismatches.push({ file: f, method: httpMethod, url: nestPath, reason: 'No matching NestJS /api/v1 route/method' });
      }
    }
  }
}

console.log(`\n=== 4. Frontend API Caller Cross-Check (${checkedCalls} fetch calls checked) ===`);
if (legacyV1Info.length > 0) {
  console.log(`  [INFO] ${legacyV1Info.length} legacy /api/v1/* caller(s) noted for M4 unification:`);
  for (const info of legacyV1Info) {
    console.log(`    - ${info.method} ${info.url} (${info.file})`);
  }
}
if (dynamicFetchInfo.length > 0) {
  console.log(`  [INFO] ${dynamicFetchInfo.length} dynamic non-literal fetch(...) caller(s) skipped by static URL audit:`);
  for (const info of dynamicFetchInfo) {
    console.log(`    - fetch(${info.expr}) (${info.file}:${info.line})`);
  }
}

if (vercelErrors.length > 0 || apiMismatches.length > 0) {
  console.error('\n❌ Unresolved route/config mismatches detected:');
  for (const ve of vercelErrors) console.error('  -', ve);
  for (const m of apiMismatches) console.error(`  - [${m.method}] ${m.url} in ${m.file}: ${m.reason}`);
  process.exitCode = 1;
} else {
  console.log('✅ 0 unresolved API route/method mismatches.');
}

