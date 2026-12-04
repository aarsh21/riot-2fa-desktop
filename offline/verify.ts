// Smoke-test the actual installed executable with a disposable OS-keyed vault.
import { connectStdio } from '@gpuix/native/automation'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Vault } from '../desktop/src/services/vault'
const dir = mkdtempSync(join(tmpdir(), 'offline-verify-'))
const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
async function launch() {
  const child = spawn(process.argv[2] || 'bun', process.argv[2] ? [] : ['main.tsx'], { cwd: import.meta.dir, env: { ...process.env, RIOT2FA_DATA_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] })
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  child.stderr.pipe(process.stderr)
  return connectStdio({ write: chunk => child.stdin.write(chunk), feed: fn => child.stdout.on('data', c => fn(c.toString())), close: async () => { child.kill(); await exited } })
}
let app = await launch()
const capture = async (name: string) => {
  if (!process.env.REVIEW_DIR) return
  const path = join(process.env.REVIEW_DIR, `${name}.png`)
  await Bun.sleep(250)
  if (process.platform === 'linux') {
    const id = execFileSync('xdotool', ['search', '--onlyvisible', '--name', '^Riot 2FA Offline$'], { encoding: 'utf8' }).trim().split('\n').pop()!
    if (Bun.which('import')) execFileSync('import', ['-window', id, path])
    else execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'x11grab', '-window_id', id, '-i', process.env.DISPLAY!, '-frames:v', '1', '-y', path])
  } else await app.screenshot({ path })
}
try {
  await app.getByText('No accounts yet').waitFor({ timeoutMs: 30000 }); await capture('offline-empty')
  await app.getByTestId('Add account').press('enter')
  await app.getByTestId('Account name').fill('Sample account'); await capture('offline-add')
  await app.getByTestId('Secret or setup URL').fill(secret)
  await app.getByTestId('Preview first code').press('enter'); await app.getByText('Test the code for Sample account').waitFor()
  assert.deepEqual((await Vault.open(dir)).read('accounts', []), [])
  await app.getByTestId('Cancel').press('enter'); await app.getByText('No accounts yet').waitFor()
  await app.getByTestId('Add account').press('enter'); await app.getByTestId('Account name').fill('Sample account')
  await app.getByTestId('Secret or setup URL').fill(secret); await app.getByTestId('Preview first code').press('enter')
  // Simulate the user's confirmation; this does not contact Riot.
  await app.getByTestId('Riot accepted my code — save').press('enter'); await app.getByText('Sample account').waitFor()
  assert.ok(!readFileSync(join(dir, 'accounts.vault'), 'utf8').includes(secret))
  await app.close(); app = await launch()
  await app.getByText('Sample account').waitFor({ timeoutMs: 30000 }); await app.getByText('••• •••').waitFor(); await capture('offline-accounts')
  const beforePortal = readFileSync(join(dir, 'accounts.vault'))
  await app.getByTestId('Manage Riot account').press('enter'); await app.getByText('Riot account management').waitFor(); await capture('offline-manage-riot')
  // Optional integration check with a test-controlled OS browser handler.
  if (process.env.VERIFY_PORTAL_HANDOFF === '1') {
    await app.getByTestId('Open Riot sign-in').press('enter')
    await app.getByText('Continue in your browser. This app cannot see your sign-in result.').waitFor({ timeoutMs: 20000 }); await capture('offline-browser-handoff')
  }
  await app.getByTestId('Back to accounts').press('enter'); await app.getByText('Sample account').waitFor()
  assert.deepEqual(readFileSync(join(dir, 'accounts.vault')), beforePortal)
  await app.getByTestId('Show codes').press('enter'); await app.getByTestId('Hide codes').waitFor(); await capture('offline-synthetic-code')
  if (process.platform === 'win32') { await app.getByTestId('Copy').press('enter'); await app.getByText('Code copied.').waitFor() }
  await app.getByTestId('Remove').press('enter'); await app.getByTestId('Cancel').press('enter'); await app.getByText('Sample account').waitFor()
  await app.getByTestId('Remove').press('enter'); await capture('offline-confirm-removal'); await app.getByTestId('Remove from device').press('enter'); await app.getByText('No accounts yet').waitFor(); await capture('offline-removed')
  assert.deepEqual((await Vault.open(dir)).read('accounts', null), [])
  console.log('Offline account add, encrypted restart, reveal and confirmed removal passed.')
} finally { await app.close(); rmSync(dir, { recursive: true, force: true }) }
