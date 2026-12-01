// Looks for secrets that must never be in the repository (or in the published site):
//
//   node scripts/check-secrets.mjs            every file Git knows (tracked, or new and not ignored)
//   node scripts/check-secrets.mjs --dist     also the built site in dist/: only the public "anon" key may be in there
//
// It finds: login tokens / API keys (JWT, sb_secret_..., sb_publishable_...), the service_role key,
// database URLs with a password, private keys, the URL of a real Supabase project, tracked .env files,
// and any email address that is not an obvious placeholder. An address found is shown MASKED (m***@g***.com):
// this script never prints it, so it cannot end up in a log.
//
// Exit code 1 if anything is found. It runs in GitHub Actions before every build (see .github/workflows/pages.yml).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|mp4|mov|webm|pdf|zip|gz|map)$/i;
const SKIP_FILES = new Set(['package-lock.json']);
/** Addresses that are obviously placeholders: documentation, tests, bots. */
const PLACEHOLDER_EMAIL = /@([a-z0-9-]+\.)*(example\.(com|org|net)|users\.noreply\.github\.com|anthropic\.com|github\.com)$/i;

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const RULES = [
  { rule: 'chiave Supabase sb_secret_', re: /sb_secret_[A-Za-z0-9_-]{8,}/g },
  { rule: 'chiave Supabase sb_publishable_ (va nella variabile, non nel codice)', re: /sb_publishable_[A-Za-z0-9_-]{8,}/g, repoOnly: true },
  { rule: 'chiave service_role assegnata', re: /SERVICE_ROLE[A-Z_]*\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/g },
  { rule: 'indirizzo di database con password', re: /postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]+@/g },
  { rule: 'chiave privata', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { rule: 'URL di un progetto Supabase vero (va nella variabile VITE_SUPABASE_URL)', re: /https:\/\/[a-z0-9]{20}\.supabase\.co/g, repoOnly: true },
];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** m***@g***.com: enough to recognise it, never the address. */
export function mask(value) {
  const at = value.lastIndexOf('@');
  if (at < 0) return `${value.slice(0, 4)}***`;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return `${local.slice(0, 1)}***@${domain.slice(0, 1)}***${dot >= 0 ? domain.slice(dot) : ''}`;
}

function decodeJwtRole(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

/** The findings in one text. `dist: true` = a built file: the public anon key is expected there. */
export function findSecrets(text, file, { dist = false } = {}) {
  const found = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (line.length > 4000 && !dist) return; // minified or data lines in source are not worth reading
    for (const m of line.matchAll(JWT)) {
      const role = decodeJwtRole(m[0]);
      if (dist && role === 'anon') continue; // the public key, made to be in the client
      found.push({ rule: dist ? `chiave con ruolo «${role ?? 'sconosciuto'}» nel sito pubblicato (nel client può esserci solo la chiave anon)` : 'chiave o token (JWT): vanno nelle variabili d’ambiente', line: i + 1, excerpt: `${m[0].slice(0, 6)}…(${m[0].length} caratteri)` });
    }
    for (const { rule, re, repoOnly } of RULES) {
      if (dist && repoOnly) continue; // the public key and the project URL are meant to be in the built site
      for (const m of line.matchAll(re)) found.push({ rule, line: i + 1, excerpt: `${m[0].slice(0, 8)}…` });
    }
    for (const m of line.matchAll(EMAIL)) {
      if (PLACEHOLDER_EMAIL.test(m[0])) continue;
      found.push({ rule: 'indirizzo email (non scriverlo nel codice, nei commit o nei log)', line: i + 1, excerpt: mask(m[0]) });
    }
  });
  return found;
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);
  } catch {
    return null;
  }
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(path.relative(root, p));
  }
  return out;
}

export function listRepoFiles() {
  const tracked = git(['ls-files']);
  const untracked = git(['ls-files', '--others', '--exclude-standard']);
  if (!tracked) return { files: walk(root).filter((f) => !f.startsWith('dist')), tracked: [] }; // not a Git checkout (a zip)
  return { files: [...new Set([...tracked, ...(untracked ?? [])])], tracked };
}

function scanFiles(files, opts) {
  const all = [];
  for (const f of files) {
    if (SKIP_EXT.test(f) || SKIP_FILES.has(path.basename(f))) continue;
    const full = path.join(root, f);
    if (!existsSync(full) || !statSync(full).isFile() || statSync(full).size > 5 * 1024 * 1024) continue;
    const text = readFileSync(full, 'utf8');
    if (text.includes('\u0000')) continue;
    for (const hit of findSecrets(text, f, opts)) all.push({ file: f, ...hit });
  }
  return all;
}

function main() {
  const withDist = process.argv.includes('--dist');
  const { files, tracked } = listRepoFiles();
  const problems = scanFiles(files, { dist: false });
  for (const f of tracked) {
    const base = path.basename(f);
    if ((base === '.env' || base.startsWith('.env.')) && base !== '.env.example') problems.push({ file: f, rule: 'file .env nel repository: va tolto e lasciato fuori da Git', line: 1, excerpt: '' });
  }
  let scanned = files.length;
  if (withDist) {
    const dist = path.join(root, 'dist');
    if (!existsSync(dist)) {
      console.error('dist/ non c’è: fai prima npm run build.');
      process.exit(2);
    }
    const built = walk(dist).filter((f) => !/\.(js\.map|png|jpe?g|webp|ico|woff2?)$/i.test(f));
    scanned += built.length;
    problems.push(...scanFiles(built, { dist: true }));
  }
  if (problems.length === 0) {
    console.log(`Nessun segreto trovato (${scanned} file controllati${withDist ? ', sito compreso' : ''}).`);
    return;
  }
  console.error(`TROVATI ${problems.length} PROBLEMI:\n`);
  for (const p of problems) console.error(`  ${p.file}:${p.line}  ${p.rule}${p.excerpt ? `  [${p.excerpt}]` : ''}`);
  console.error('\nTogli il valore dal file, mettilo in una variabile d’ambiente (README, passo 6) e, se era già in un commit, cambia la chiave nel pannello Supabase.');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
