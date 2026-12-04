import { useEffect, useState } from 'react'
import { Button, useGpuixRequired, type StyleDesc } from '@gpuix/react'
import { accountId, totp } from '../desktop/src/services/totp'
import type { Accounts } from './accounts'
import { Updates } from './updates'
import { version } from './package.json'

const ink = '#171717', muted = '#555555', line = '#dedede', white = '#ffffff'
const col: StyleDesc = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }
const row: StyleDesc = { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 12 }
function Text({ children, size = 14, color = ink, bold = false }: { children: string; size?: number; color?: string; bold?: boolean }) {
  return <text style={{ fontFamily: 'Geist', fontSize: size, fontWeight: bold ? 600 : 400, color }}>{children}</text>
}
function Action({ label, click, primary, disabled }: { label: string; click: () => void; primary?: boolean; disabled?: boolean }) {
  const [focused, focus] = useState(false)
  return <Button aria-label={label} testId={label} disabled={disabled} onClick={click} onFocus={() => focus(true)} onBlur={() => focus(false)} style={{ ...row, flexShrink: 0, paddingLeft: 14, paddingRight: 14, height: 38, borderRadius: 6, borderWidth: 1, borderColor: focused ? '#0068d7' : primary ? ink : line, backgroundColor: primary ? ink : white, opacity: disabled ? .5 : 1, hover: { backgroundColor: primary ? '#333333' : '#f3f3f3' } }}><Text color={primary ? white : ink}>{label}</Text></Button>
}
function Field({ label, value, change }: { label: string; value: string; change: (v: string) => void }) {
  return <div style={col}><Text bold>{label}</Text><input testId={label} aria-label={label} value={value} onChange={e => change(e.value ?? '')} theme={{ bg: white, text: ink, caret: ink, accent: '#0068d7' }} style={{ width: '100%', height: 42, paddingLeft: 10, borderWidth: 1, borderColor: line, borderRadius: 6, color: ink, fontSize: 16 }} /></div>
}
export function OfflineApp({ accounts, startupError, onActivate, openPortal }: { accounts?: Accounts; startupError: string; onActivate: (fn: () => void) => void; openPortal: () => Promise<void> }) {
  const renderer = useGpuixRequired()
  useEffect(() => { onActivate(() => renderer.activateWindow?.()) }, [renderer, onActivate])
  const [now, tick] = useState(Date.now), [, redraw] = useState(0)
  const [updates] = useState(() => new Updates(() => redraw(n => n + 1)))
  const [view, setView] = useState<'accounts' | 'add' | 'remove' | 'riot'>('accounts')
  const [opening, setOpening] = useState(false)
  const [name, setName] = useState(''), [secret, setSecret] = useState(''), [removeId, setRemove] = useState('')
  const [visible, reveal] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  useEffect(() => {
    const clock = setInterval(() => tick(Date.now()), 500)
    void updates.check(); const timer = setInterval(() => void updates.check(), 6 * 3600000)
    return () => { clearInterval(clock); clearInterval(timer) }
  }, [updates])
  const [draft, setDraft] = useState<ReturnType<Accounts['prepare']> | null>(null)
  async function launchPortal() {
    setOpening(true); setMessage(''); setError('')
    try { await openPortal(); setMessage('Continue in your browser. This app cannot see your sign-in result.') }
    catch (e) { setError((e as Error).message) } finally { setOpening(false) }
  }
  function previewCode() {
    try { setDraft(accounts!.prepare(name, secret)); setMessage(''); setError('') }
    catch (e) { setError((e as Error).message) }
  }
  const reset = () => { setDraft(null); setView('accounts'); setName(''); setSecret(''); setRemove(''); setError(''); setMessage('') }
  const rows = accounts?.rows || [], u = updates.state
  function save() { try { accounts!.add(name, secret); reset(); setMessage('Account saved.') } catch (e) { setError((e as Error).message) } }
  const updateText = 'update' in u ? (u.phase === 'retry' ? 'The installer could not be verified or started. Your current version is unchanged.' : u.phase === 'available' ? `Version ${u.update.version} is available. Your accounts stay on this device.` : 'Preparing the verified Windows installer…') : u.phase === 'checking' ? 'Checking GitHub…' : u.phase === 'error' ? 'Update check unavailable. Your codes still work offline.' : u.phase === 'current' ? 'You have the latest offline release.' : 'Checks GitHub for new offline releases.'
  return <div style={{ ...col, width: '100%', height: '100%', backgroundColor: white, gap: 0 }}>
    <div style={{ ...row, height: 60, paddingLeft: 28, paddingRight: 28, flexShrink: 0, justifyContent: 'space-between', borderBottomWidth: 1, borderColor: line }}><Text size={18} bold>Riot 2FA Offline</Text><Text color={muted}>{`Version ${version}`}</Text></div>
    <div style={{ ...col, flexGrow: 1, overflowY: 'scroll', padding: 28, gap: 22 }}>
      <div style={{ ...row, justifyContent: 'space-between' }}><Text size={32} bold>{view === 'add' ? 'Add account' : view === 'remove' ? 'Remove account?' : view === 'riot' ? 'Riot account management' : 'Accounts'}</Text>{view === 'accounts' && <Action label="Add account" primary disabled={!accounts} click={() => { reset(); setView('add') }} />}</div>
      {!!startupError && <Text color="#a12418">{startupError}</Text>}
      {!!error && <Text color="#a12418">{error}</Text>}
      {view === 'riot' ? <div style={col}>
        <Text>Sign in at account.riotgames.com in your default browser to manage your Riot account.</Text>
        <Text color={muted}>Enter codes on Riot’s page. Review push and QR requests in Riot Mobile.</Text>
        <Text color={muted}>Signing in there does not connect this app or change any saved secrets.</Text>
        <div style={row}><Action label="Open Riot sign-in" primary disabled={opening} click={launchPortal} /><Action label="Back to accounts" disabled={opening} click={reset} /></div>
        {!!message && <Text color={muted}>{message}</Text>}
      </div> : view === 'add' ? <div style={col}>
        {draft ? <>
          <Text bold>{`Test the code for ${draft.name}`}</Text>
          <Text>Enter this code on Riot’s page. Save the key after Riot accepts the code.</Text>
          <Text size={28}>{totp(draft.seed, now)}</Text>
          <Text color={muted}>{`Refreshes in ${30 - Math.floor(now / 1000) % 30}s. Nothing has been saved yet.`}</Text>
          <Action label="Riot accepted my code — save" primary click={save} />
          <div style={row}><Action label="Edit setup key" click={() => { setDraft(null); setError('') }} /><Action label="Cancel" click={reset} /></div>
        </> : <>
          <Text bold>1. Open your Riot account settings</Text>
          <Text>If Riot offers a compatible setup key, keep its verification page open.</Text>
          <Action label="Open Riot sign-in" disabled={opening} click={launchPortal} />
          {!!message && <Text color={muted}>{message}</Text>}
          <Text bold>2. Enter a SHA-256 setup key</Text>
          <Text color={muted}>Key entry is visible. Never paste your Riot password or a recovery code.</Text>
          <Field label="Account name" value={name} change={setName} />
          <Field label="Secret or setup URL" value={secret} change={setSecret} />
          <Action label="Preview first code" primary disabled={opening || !name.trim() || !secret.trim()} click={previewCode} />
          <div style={row}><Action label="Import without checking" disabled={opening || !name.trim() || !secret.trim()} click={save} /><Action label="Cancel" disabled={opening} click={reset} /></div>
        </>}
      </div> : view === 'remove' ? <div style={col}><Text bold>{rows.find(a => accountId(a) === removeId)?.name || ''}</Text><Text>This deletes the saved account from this device. Keep another way to sign in.</Text><div style={row}><Action label="Cancel" click={reset} /><Action label="Remove from device" click={() => { try { accounts!.remove(removeId); reset() } catch (e) { setError((e as Error).message) } }} /></div></div> : <>
        <div style={row}><Action label="Manage Riot account" click={() => { reset(); setView('riot') }} /></div>
        {!rows.length && !startupError && <div style={{ ...col, paddingTop: 24, paddingBottom: 24 }}><Text size={22} bold>No accounts yet</Text><Text color={muted}>Add a setup secret to generate six-digit codes on this device.</Text></div>}
        {!!rows.length && <><div style={{ ...row, justifyContent: 'space-between' }}><Text color={muted}>{`Codes refresh in ${30 - Math.floor(now / 1000) % 30}s`}</Text><Action label={visible ? 'Hide codes' : 'Show codes'} click={() => reveal(!visible)} /></div>{rows.map(a => {
          let code = ''; try { code = totp(a.seed, now) } catch {}
          return <div key={accountId(a)} style={{ ...row, justifyContent: 'space-between', paddingTop: 12, paddingBottom: 12, borderTopWidth: 1, borderColor: line }}><div style={col}><Text bold>{a.name}</Text><Text size={24}>{!code ? 'Invalid secret' : !visible ? '••• •••' : `${code.slice(0, 3)} ${code.slice(3)}`}</Text></div><div style={row}><Action label="Copy" disabled={!code} click={async () => {
            try { const text = totp(a.seed); const p = Bun.spawn(['powershell.exe','-NoProfile','-NonInteractive','-Command','Set-Clipboard -Value ([Console]::In.ReadToEnd())'], { stdin: Buffer.from(text), windowsHide: true, stdout: 'ignore', stderr: 'ignore' }); if (await p.exited !== 0) throw new Error(); setMessage('Code copied.') } catch { setError('Clipboard unavailable. Use Show codes instead.') }
          }} /><Action label="Remove" click={() => { reset(); setRemove(accountId(a)); setView('remove') }} /></div></div>
        })}</>}
        {!!message && <Text color={muted}>{message}</Text>}
      </>}
    </div>
    <div style={{ ...row, flexShrink: 0, justifyContent: 'space-between', padding: 20, gap: 18, borderTopWidth: 1, borderColor: line, backgroundColor: '#fafafa' }}><div style={{ ...col, flexGrow: 1, gap: 4 }}><Text bold>Software updates</Text><Text size={13} color={muted}>{updateText}</Text></div>{'update' in u ? <Action label={u.phase === 'retry' ? 'Retry update' : 'Install update'} primary disabled={u.phase !== 'available' && u.phase !== 'retry' || view !== 'accounts'} click={() => void updates.install()} /> : <Action label="Check now" disabled={u.phase === 'checking'} click={() => void updates.check()} />}</div>
  </div>
}
