import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const manifest = JSON.parse(fs.readFileSync('docs/v1.9/waves.json', 'utf8'));
const fromWave = process.argv[2] || manifest.waves[0].id;
const LOG_DIR = 'docs/v1.9/logs';
fs.mkdirSync(LOG_DIR, { recursive: true });

// Cambiar a true si --mode auto se detiene pidiendo aprobacion en comandos de shell
const USE_SANDBOX_SKIP_PERMS = false;

const git = (args) => {
  const r = spawnSync('git', args, { encoding: 'utf8', shell: false });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} fallo:\n${r.stderr}`);
  return r.stdout.trim();
};

const currentBranch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
if (currentBranch === 'main' || currentBranch === 'master') {
  console.error(`ABORTADO: estas en "${currentBranch}". Cambia a ${manifest.branch}.`);
  process.exit(1);
}
if (git(['status', '--porcelain']) !== '') {
  console.error('ABORTADO: working tree sucio. Haz commit o stash antes de ejecutar.');
  process.exit(1);
}

function parseAgyEnvelope(raw) {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(`Salida no-JSON de agy:\n${trimmed.slice(0, 500)}`);
  }
}

function invokeAgy({ role, prompt, logFile, jsonSchemaPath = null, timeout = '15m', effort = 'high' }) {
  const args = [
    '-p', prompt,
    '--effort', effort,
    '--print-timeout', timeout,
    '--output-format', 'json',
    '--log-file', logFile,
  ];

  if (role === 'auditor') {
    // NO pasar --disable-slash-commands aqui: invalida --mode plan
    args.push('--mode', 'plan');
    if (jsonSchemaPath) args.push('--json-schema', jsonSchemaPath);
  } else {
    args.push('--disable-slash-commands');
    if (USE_SANDBOX_SKIP_PERMS) {
      args.push('--sandbox', '--dangerously-skip-permissions');
    } else {
      args.push('--mode', 'auto');
    }
  }

  console.log(`[Orchestrator] agy (${role}) -> log: ${logFile}`);
  const res = spawnSync('agy', args, {
    encoding: 'utf8',
    shell: false,
    maxBuffer: 20 * 1024 * 1024,
  });

  if (res.status !== 0) {
    return { ok: false, error: `Exit ${res.status}: ${res.stderr || res.stdout}` };
  }

  let envelope;
  try {
    envelope = parseAgyEnvelope(res.stdout || '');
  } catch (err) {
    return { ok: false, error: err.message };
  }

  const u = envelope.usage || {};
  console.log(
    `[Telemetry:${role}] status=${envelope.status} turns=${envelope.num_turns ?? '?'} ` +
    `time=${Number(envelope.duration_seconds ?? 0).toFixed(1)}s tokens=${u.total_tokens ?? '?'}`
  );

  if (envelope.status !== 'SUCCESS') {
    return { ok: false, error: `Status de agy no exitoso: ${envelope.status}` };
  }

  return { ok: true, envelope };
}

function buildDiffSnapshot(baseRef) {
  const trackedDiff = git(['diff', baseRef]);
  const untracked = git(['ls-files', '--others', '--exclude-standard'])
    .split(/\r?\n/)
    .filter(Boolean);

  let content = trackedDiff + '\n';
  for (const file of untracked) {
    const body = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    content += `\n=== NEW FILE: ${file} ===\n${body.slice(0, 20000)}\n`;
  }
  return content;
}

const startIdx = manifest.waves.findIndex((w) => w.id === fromWave);
if (startIdx === -1) {
  console.error(`Oleada inicial invalida: ${fromWave}`);
  process.exit(1);
}

for (const wave of manifest.waves.slice(startIdx)) {
  const checkpoint = git(['rev-parse', 'HEAD']);
  const promptPath = `docs/v1.9/prompts/${wave.id}.md`;
  if (!fs.existsSync(promptPath)) {
    console.error(`Falta el prompt: ${promptPath}`);
    process.exit(1);
  }

  let passed = false;
  let lastError = '';
  const feedbackPath = path.join(LOG_DIR, `${wave.id}-retry-feedback.md`);
  if (fs.existsSync(feedbackPath)) fs.unlinkSync(feedbackPath);

  for (let attempt = 1; attempt <= (wave.maxRetries ?? 1); attempt++) {
    console.log(`\n================ ${wave.id} (Intento ${attempt}) ================`);

    const retryClause = fs.existsSync(feedbackPath)
      ? ` ADEMAS lee y corrige obligatoriamente todos los fallos listados en ${feedbackPath}.`
      : '';

    const execRes = invokeAgy({
      role: 'executor',
      prompt: `Lee y ejecuta estrictamente ${promptPath}.${retryClause} No hagas git push ni toques rutas prohibidas.`,
      logFile: path.join(LOG_DIR, `${wave.id}-exec-try${attempt}.log`),
      timeout: '15m',
    });

    if (!execRes.ok) {
      lastError = `Ejecutor fallo:\n${execRes.error}`;
      fs.writeFileSync(feedbackPath, `# Fallo del Ejecutor (Intento ${attempt})\n\n${lastError}\n`);
      continue;
    }

    // 1. Gatekeeper determinista
    const gate = spawnSync('node', ['scripts/v1.9/gatekeeper.mjs', wave.id, checkpoint], {
      encoding: 'utf8',
      shell: false,
    });
    console.log(gate.stdout);
    if (gate.status !== 0) {
      lastError = `GATEKEEPER FAIL:\n${gate.stdout}\n${gate.stderr}`;
      fs.writeFileSync(feedbackPath, `# Fallo de Gatekeeper (Intento ${attempt})\n\n\`\`\`\n${lastError}\n\`\`\`\n`);
      continue;
    }

    // 2. Auditor de Diff en sesion limpia (--mode plan + schema JSON)
    const beforeAuditSnap = buildDiffSnapshot(checkpoint);
    const diffFile = path.join(LOG_DIR, `${wave.id}-diff-try${attempt}.patch`);
    fs.writeFileSync(diffFile, beforeAuditSnap, 'utf8');

    const auditPrompt =
      `Eres auditor adversarial en modo solo lectura. NO modifiques ningun archivo. ` +
      `Lee ${promptPath}, docs/v1.9/SPEC.md y el diff real en ${diffFile}. ` +
      `Verifica: (1) cumplimiento real sin stubs, hardcodeo ni trampas en tests, ` +
      `(2) cero regresiones en Modo Estandar o continuidad de audio, ` +
      `(3) cumplimiento legal/PI (sin marcas de terceros ni fuentes propietarias), ` +
      `(4) actualizacion veraz de STATE.md y CONTRACTS.md. ` +
      `Devuelve FAIL si existe cualquier hallazgo CRITICAL o HIGH.`;

    const auditRes = invokeAgy({
      role: 'auditor',
      prompt: auditPrompt,
      logFile: path.join(LOG_DIR, `${wave.id}-audit-try${attempt}.log`),
      jsonSchemaPath: 'docs/v1.9/auditor-schema.json',
      timeout: '5m',
    });

    const afterAuditSnap = buildDiffSnapshot(checkpoint);
    if (afterAuditSnap !== beforeAuditSnap) {
      lastError = 'VIOLACION DE SOLO LECTURA: el auditor modifico archivos del working tree.';
      break;
    }

    if (!auditRes.ok) {
      lastError = `Auditor fallo:\n${auditRes.error}`;
      fs.writeFileSync(feedbackPath, `# Fallo del Auditor\n\n${lastError}\n`);
      continue;
    }

    const report =
      auditRes.envelope.structured_output ||
      JSON.parse(auditRes.envelope.response || '{}');

    console.log(`[Auditor] Veredicto: ${report.verdict} — ${report.summary}`);
    if (report.verdict === 'PASS') {
      passed = true;
      break;
    }

    lastError = `AUDITOR FAIL:\n${JSON.stringify(report, null, 2)}`;
    fs.writeFileSync(feedbackPath, `# Rechazo del Auditor (Intento ${attempt})\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`);
  }

  if (!passed) {
    git(['reset', '--hard', checkpoint]);
    git(['clean', '-fd']);
    fs.writeFileSync(
      'docs/v1.9/BLOCKED.md',
      `# Bloqueo en ${wave.id}\n\nCheckpoint restaurado: \`${checkpoint}\`\n\n\`\`\`\n${lastError}\n\`\`\`\n`
    );
    console.error(`DISYUNTOR ACTIVADO en ${wave.id}. Ver docs/v1.9/BLOCKED.md`);
    process.exit(1);
  }

  git(['add', '-A']);
  git(['commit', '-m', `feat(classical): ${wave.id} - ${wave.name}`]);
  console.log(`[Orchestrator] Commit local creado para ${wave.id} (sin git push).`);

  if (wave.pauseAfter) {
    console.log(`\nPAUSA PROGRAMADA tras ${wave.id}. Revisa los cambios con git show --stat.`);
    break;
  }
}
