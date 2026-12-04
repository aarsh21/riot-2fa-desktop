import { dirname, join } from 'node:path'
import { claimInstance } from '../desktop/src/services/instance'
import { dataDirectory } from '../desktop/src/services/storage'
import { Vault } from '../desktop/src/services/vault'
import { Accounts } from './accounts'
import { openRiotPortal } from './riot-portal'
import { prepareFonts } from '../desktop/src/fonts'

if (process.env.OFFLINE_PACKAGED === 'yes') process.env.NAPI_RS_NATIVE_LIBRARY_PATH = join(dirname(process.execPath), 'gpuix.node')
const { render } = await import('@gpuix/react')
const { OfflineApp } = await import('./screen')
const dir = dataDirectory()
let accounts: Accounts | undefined, error = '', activate = () => {}
try {
  const owner = await claimInstance(dir, () => activate())
  if (!owner) process.exit(0)
  process.once('exit', () => owner.close())
  accounts = new Accounts(await Vault.open(dir))
} catch (e) { error = e instanceof Error ? e.message : 'Could not open encrypted storage.' }
await prepareFonts().catch(() => {})
render(<OfflineApp openPortal={openRiotPortal} accounts={accounts} startupError={error} onActivate={fn => { activate = fn }} />, { title: 'Riot 2FA Offline', appName: 'Riot 2FA Offline', width: 780, height: 640, minWidth: 580, minHeight: 460 })
