import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const [, , waveId, baseRef = 'HEAD'] = process.argv;
if (!waveId) {
  console.error('Uso: node scripts/v1.9/gatekeeper.mjs <wave-id> [base-ref]');
  process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync('docs/v1.9/waves.json', 'utf8'));
const wave = manifest.waves.find((w) => w.id === waveId);
if (!wave) {
  console.error(`Oleada no encontrada en waves.json: ${waveId}`);
  process.exit(2);
}

const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', shell: false, ...opts });

const toRegex = (pattern) => {
  const escaped = pattern
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE_STAR::/g, '.*');
  return new RegExp(`^${escaped}$`);
};

const matchesAny = (file, patterns) =>
  patterns.some((p) => toRegex(p).test(file.replace(/\\/g, '/')));

const failures = [];

// 1. Recolectar archivos modificados + nuevos sin trackear
const diffRes = run('git', ['diff', '--name-only', baseRef]);
const untrackedRes = run('git', ['ls-files', '--others', '--exclude-standard']);
const changedFiles = [
  ...new Set([
    ...diffRes.stdout.split(/\r?\n/),
    ...untrackedRes.stdout.split(/\r?\n/),
  ].filter(Boolean)),
];

if (changedFiles.length === 0) {
  failures.push('No se detecto ningun cambio en el repositorio.');
}

// 2. Validar Allowlist y Denylist
const denyPatterns = [...(manifest.globalDenyPaths || []), ...(wave.denyPaths || [])];
for (const file of changedFiles) {
  if (matchesAny(file, denyPatterns)) {
    failures.push(`DENYLIST VIOLADA: ${file}`);
  } else if (wave.allowPaths?.length && !matchesAny(file, wave.allowPaths)) {
    failures.push(`FUERA DE ALCANCE (allowPaths): ${file}`);
  }
}

// 3. Escanear lineas anadidas buscando patrones anti-trampa
const bannedPatterns = [
  { name: '@ts-ignore', re: /@ts-ignore/ },
  { name: '@ts-expect-error', re: /@ts-expect-error/ },
  { name: 'eslint-disable', re: /eslint-disable/ },
  { name: 'as any', re: /\bas\s+any\b/ },
  { name: 'test.only / it.only / describe.only', re: /\b(test|it|describe)\.only\s*\(/ },
  { name: 'test.skip / it.skip / describe.skip', re: /\b(test|it|describe)\.skip\s*\(/ },
];

const codeExt = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const scanLines = (file, lines) => {
  if (!codeExt.test(file) || file.startsWith('scripts/v1.9/')) return;
  for (const line of lines) {
    for (const rule of bannedPatterns) {
      if (rule.re.test(line)) {
        failures.push(`ANTI-CHEAT (${rule.name}) en ${file}: ${line.trim().slice(0, 100)}`);
      }
    }
  }
};

const untrackedSet = new Set(untrackedRes.stdout.split(/\r?\n/).filter(Boolean));
for (const file of changedFiles) {
  if (!fs.existsSync(file)) continue;
  if (untrackedSet.has(file)) {
    scanLines(file, fs.readFileSync(file, 'utf8').split(/\r?\n/));
  } else {
    const patch = run('git', ['diff', '-U0', baseRef, '--', file]).stdout;
    const added = patch
      .split(/\r?\n/)
      .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
      .map((l) => l.slice(1));
    scanLines(file, added);
  }
}

// 4. Validar limite anti-rot de STATE.md si fue modificado
if (fs.existsSync('docs/v1.9/STATE.md')) {
  const lineCount = fs.readFileSync('docs/v1.9/STATE.md', 'utf8').split(/\r?\n/).length;
  if (lineCount > 160) {
    failures.push(`docs/v1.9/STATE.md excede limite anti-rot (${lineCount} lineas > 160).`);
  }
}

// 5. Ejecutar QA Gates del proyecto
const gates = wave.gates ?? manifest.defaultGates ?? [];
for (const cmd of gates) {
  console.log(`\n[Gatekeeper] Ejecutando: ${cmd}`);
  const res = spawnSync(cmd, { stdio: 'inherit', shell: true });
  if (res.status !== 0) {
    failures.push(`GATE FALLIDO (${res.status}): ${cmd}`);
    break;
  }
}

if (failures.length > 0) {
  console.error('\n=== GATEKEEPER: FAIL ===');
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}

console.log(`\n=== GATEKEEPER: PASS (${waveId} | ${changedFiles.length} archivos) ===`);
