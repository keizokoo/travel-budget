#!/usr/bin/env node
/**
 * 검사기 자체 점검 (2026-12-31) — "검사기가 정말 앱 파일을 보고 있는지"를 PR마다 확인한다.
 * 배경: 예전 워크플로는 .github/pr-check 폴더 안에서 검사기를 돌려 index.html·gas/Code.gs·sw.js를 못 찾고
 *       문법·id·버전 검사를 조용히 건너뛴 채 ✅로 끝났다(공통 저장소 셋은 2026-12-03에 고침, 여기는 남아 있었음).
 * 방법: 저장소를 임시 폴더에 복사해 일부러 고장 낸 뒤, 검사기가 막는지 본다. 실제 파일은 건드리지 않는다.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'selftest-'));
const results = [];

function run(name, breakIt, cwdRel, expect) {
  const dir = join(work, String(results.length));
  cpSync(ROOT, dir, { recursive: true, filter: (s) => !/node_modules/.test(s) });
  breakIt(dir);
  const env = { ...process.env, BASE_REF: 'HEAD' };
  delete env.GITHUB_STEP_SUMMARY; // 일부러 고장 낸 결과가 PR 요약에 섞이지 않게
  const r = spawnSync('node', [join(dir, '.github/pr-check/check.mjs')], { cwd: join(dir, cwdRel), env, encoding: 'utf8' });
  const ok = expect(r.status, r.stdout || '');
  results.push({ name, ok });
  console.log(`${ok ? '✅' : '❌'} ${name}`);
  if (!ok) console.log(`   종료코드 ${r.status}\n${(r.stdout || r.stderr || '').split('\n').slice(0, 12).join('\n')}`);
}
const edit = (f, fn) => (d) => writeFileSync(join(d, f), fn(readFileSync(join(d, f), 'utf8')));
const sawAll = (out) => ['index.html', 'gas/Code.gs'].every((f) => out.includes(`\`${f}\``) );

try {
  execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD']);
  run('정상 코드는 통과하고, 앱·서버 파일을 실제로 읽는다', () => {}, '.', (c, o) => c === 0 && sawAll(o));
  run('검사 폴더 안에서 실행해도 같은 결과(예전 고장 재발 방지)', () => {}, '.github/pr-check', (c, o) => c === 0 && sawAll(o));
  run('화면 코드 문법이 깨지면 막는다', edit('index.html', (t) => t.replace(/<script>/, '<script>\nfunction ( { ')), '.github/pr-check', (c) => c === 1);
  run('서버 코드 문법이 깨지면 막는다', edit('gas/Code.gs', (t) => t + '\nfunction ( {'), '.', (c) => c === 1);
  run('화면에 없는 id를 찾으면 경고한다', edit('index.html', (t) => t.replace(/<script>/, "<script>\nif(0) document.getElementById('no_such_id_selftest');\n")), '.', (c, o) => c === 0 && o.includes('no_such_id_selftest'));
  // 검사 대상 파일이 사라지면 검사기는 그 파일을 조용히 건너뛴다 → 여기서 "읽었다"는 줄이 없어지는 것을 확인할 수 있어야 한다.
  run('대상 파일이 사라지면 "읽음" 표시도 사라진다(이 점검이 고장을 알아챌 수 있음)', (d) => unlinkSync(join(d, 'index.html')), '.', (c, o) => !sawAll(o));
} finally { rmSync(work, { recursive: true, force: true }); }

const bad = results.filter((r) => !r.ok).length;
const line = `검사기 자체 점검: ${results.length}개 중 ${results.length - bad}개 통과`;
console.log(line);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${bad ? '⛔' : '✅'} ${line}\n`);
process.exit(bad ? 1 : 0);
