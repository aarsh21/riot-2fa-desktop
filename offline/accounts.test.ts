import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Accounts } from './accounts'
import { Vault } from '../desktop/src/services/vault'
import { accountId } from '../desktop/src/services/totp'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'offline-accounts-')); dirs.push(dir)
  const vault = new Vault(dir, Buffer.alloc(32, 1))
  const linked = { name: 'Existing', seed: 'MFRGGZDFMZTWQ2LK', puuid: 'test-only', verification: 'verified' as const }
  vault.write('accounts', [linked])
  return { vault, accounts: new Accounts(vault), linked, path: join(dir, 'accounts.vault') }
}
const other = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
test('import and removal preserve the other account and its desktop metadata', () => {
  const { vault, accounts, linked } = fixture()
  accounts.add('Second', other)
  const reopened = new Accounts(vault)
  expect(reopened.rows[0]).toEqual(linked)
  reopened.remove(accountId(reopened.rows[1]!))
  expect(new Accounts(vault).rows).toEqual([linked])
})
test('failed writes and duplicate imports leave both the vault and visible accounts unchanged', () => {
  const { vault, accounts, linked, path } = fixture(), bytes = readFileSync(path)
  const write = spyOn(vault, 'write').mockImplementation(() => { throw new Error('disk full') })
  expect(() => accounts.add('Duplicate', linked.seed.toLowerCase())).toThrow('already saved')
  expect(write).not.toHaveBeenCalled()
  expect(() => accounts.add('New', other)).toThrow('unchanged')
  expect(() => accounts.remove(accountId(accounts.rows[0]!))).toThrow('unchanged')
  expect(accounts.rows).toEqual([linked])
  expect(readFileSync(path)).toEqual(bytes)
})
