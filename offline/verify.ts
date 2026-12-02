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
    execFileSync('import', ['-window', id, path])
  } else await app.screenshot({ path })
}
try {
  await app.getByText('No accounts yet').waitFor({ timeoutMs: 30000 }); await capture('offline-empty')
  await app.getByTestId('Add account').press('enter')
  await app.getByTestId('Account name').fill('Sample account'); await capture('offline-add')
  await app.getByTestId('Secret or setup URL').fill(secret)
  await app.getByTestId('Save account').press('enter'); await app.getByText('Sample account').waitFor()
  assert.ok(!readFileSync(join(dir, 'accounts.vault'), 'utf8').includes(secret))
  await app.close(); app = await launch()
  await app.getByText('Sample account').waitFor({ timeoutMs: 30000 }); await app.getByText('••• •••').waitFor(); await capture('offline-accounts')
  await app.getByTestId('Show codes').press('enter'); await app.getByTestId('Hide codes').waitFor()
  if (process.platform === 'win32') { await app.getByTestId('Copy').press('enter'); await app.getByText('Code copied.').waitFor() }
  await app.getByTestId('Remove').press('enter'); await app.getByTestId('Cancel').press('enter'); await app.getByText('Sample account').waitFor()
  await app.getByTestId('Remove').press('enter'); await app.getByTestId('Remove from device').press('enter'); await app.getByText('No accounts yet').waitFor()
  assert.deepEqual((await Vault.open(dir)).read('accounts', null), [])
  console.log('Offline account add, encrypted restart, reveal and confirmed removal passed.')
} finally { await app.close(); rmSync(dir, { recursive: true, force: true }) }
