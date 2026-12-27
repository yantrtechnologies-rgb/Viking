// Secret scan (spec §10: no secrets in the repository). Checks every tracked file and the whole
// git history for credentials. Exit code 1 if anything is found. Run: node scripts/scan-secrets.mjs
import { execFileSync } from 'node:child_process';

const RULES = [
  ['AWS access key id', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['AWS secret access key', /aws_secret_access_key\s*[=:]\s*['"]?[A-Za-z0-9/+=]{40}/i],
  ['Private key', /-----BEGIN (RSA |EC |OPENSSH |DSA |)PRIVATE KEY-----/],
  ['GitHub token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ['Slack token', /\bxox[abpors]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Stripe or Razorpay live key', /\b(sk_live_[0-9a-zA-Z]{20,}|rzp_live_[0-9a-zA-Z]{10,})/],
  ['Database URL with password', /\b(postgres|postgresql|mysql):\/\/[^:\s/]+:[^@\s]{6,}@/],
  ['Password assignment', /\b(password|passwd|secret)\s*[:=]\s*['"][^'"\s]{12,}['"]/i],
];
// Test fixtures use obviously fake values; they are listed here so a real one still stands out.
const ALLOW = [/super-secret-key-123/, /demo-key-not-real/, /first-key-1111/, /second-key-2222/, /evidence\.test/, /example/, /\.test['"]/, /process\.env/];
const ALLOW_PATHS = [/package-lock\.json$/, /^docs\/security\/secret-scan\.md$/];

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
const findings = [];
const check = (where, line) => {
  for (const [name, re] of RULES) if (re.test(line) && !ALLOW.some((a) => a.test(line))) findings.push(`${where}: ${name}`);
};

for (const file of git(['ls-files']).split('\n').filter(Boolean)) {
  if (ALLOW_PATHS.some((p) => p.test(file))) continue;
  let text;
  try {
    text = git(['show', `HEAD:${file}`]);
  } catch {
    continue; // not committed yet
  }
  text.split('\n').forEach((l, i) => check(`${file}:${i + 1}`, l));
}
let commit = '';
for (const l of git(['log', '-p', '--all', '--no-color', '--format=@@commit %h']).split('\n')) {
  if (l.startsWith('@@commit ')) commit = l.slice(9);
  else if (l.startsWith('+') && !l.startsWith('+++')) check(`history ${commit}`, l);
}
const unique = [...new Set(findings)];
if (unique.length) {
  console.log(`Possible secrets found (${unique.length}):\n${unique.join('\n')}`);
  process.exit(1);
}
console.log('Secret scan: nothing found in tracked files or git history.');
