import { Vault } from '../desktop/src/services/vault'
import { validateAccounts, type SavedAccount } from '../desktop/src/services/storage'
import { accountId, extractSecret } from '../desktop/src/services/totp'

export class Accounts {
  rows: SavedAccount[]
  constructor(private vault: Vault) { this.rows = validateAccounts(vault.read('accounts', [])) }
  private save(rows: SavedAccount[]) {
    try { this.vault.write('accounts', rows) }
    catch { throw new Error('Could not save the change. Check disk space and vault permissions, then try again. Your saved accounts are unchanged.') }
    this.rows = rows
  }
  prepare(name: string, secret: string) {
    name = name.trim()
    if (!name || name.length > 120) throw new Error('Use an account name between 1 and 120 characters.')
    const seed = extractSecret(secret)
    if (this.rows.some(a => a.seed.toUpperCase().replace(/=+$/, '') === seed.replace(/=+$/, ''))) throw new Error('This secret is already saved.')
    return { name, seed }
  }
  add(name: string, secret: string) {
    this.save([...this.rows, this.prepare(name, secret)])
  }
  remove(id: string) { this.save(this.rows.filter(a => accountId(a) !== id)) }
}
