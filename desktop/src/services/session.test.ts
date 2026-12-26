import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AccountService } from '../service'
import { Vault } from './vault'
import { BrowserLogin } from './browser'
import * as platform from './platform'
import { mintToken } from './riot'
import { accountId, extractSecret, totp } from './totp'
import type { SavedAccount } from './storage'

const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA===='
const dirs: string[] = [], services: AccountService[] = []
const spies: { mockRestore(): void }[] = []
const jwt = (seconds = 3600) => `e30.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + seconds })).toString('base64url')}.synthetic`
const json = (body: unknown, status = 200, headers: Headers | Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers })
function setup(accounts: SavedAccount[] = [{ name: 'primary#TEST', seed, puuid: 'primary', sso: { ssid: 'original' } }]) {
  const dir = mkdtempSync(join(tmpdir(), 'riot2fa-session-')); dirs.push(dir)
  const vault = new Vault(dir, Buffer.alloc(32, 9)); vault.write('accounts', accounts)
  const service = new AccountService(false, dir, false, vault); services.push(service)
  return { service, vault, dir, id: accounts[0] ? accountId(accounts[0]) : '', reopen() { const reopened = new AccountService(false, dir, false, vault); services.push(reopened); return reopened } }
}
function network(handler: (url: URL, options: RequestInit) => Response | Promise<Response>) {
  const calls: { url: URL; options: RequestInit }[] = []
  spies.push(spyOn(globalThis, 'fetch').mockImplementation((async (input: any, options: RequestInit = {}) => {
    const url = new URL(String(input)); calls.push({ url, options }); return handler(url, options)
  }) as typeof fetch))
  return calls
}
function browser(puuid = 'primary') {
  spies.push(spyOn(BrowserLogin.prototype, 'login').mockResolvedValue({ cookies: { account: 'synthetic' }, sso: { ssid: 'reconnected' }, csrf: 'synthetic-csrf' }))
  return (url: URL) => url.pathname.endsWith('/user') ? json({ puuid, alias: { game_name: 'primary', tag_line: 'TEST' } }) : undefined
}
const qr = { url: 'https://authenticate.riotgames.com/?suuid=12345678-test&cluster=eu1' }
afterEach(() => { for (const s of services.splice(0)) s.close(); for (const s of spies.splice(0)) s.mockRestore(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

test('display tracks code rollover, clock changes and independent session expiry', async () => {
  let now = 1800000000000
  spies.push(spyOn(Date, 'now').mockImplementation(() => now))
  const { service, id } = setup([{ name: 'first', seed, access_token: jwt(16) }, { name: 'broken', seed: '!' }])
  expect(service.state.accounts[0]!.session).toBe('connected')
  now += 29000
  service['emit']()
  expect(service.state.accounts[0]).toMatchObject({ id, code: '249947', session: 'saved' })
  expect(service.state.accounts[1]!.code).toBeNull()
  expect(service.state.remaining).toBe(1)
  now += 1000
  service['emit']()
  expect(service.state.accounts[0]!.code).toBe('323407')
  expect(service.state.remaining).toBe(30)
  now -= 30000
  service['emit']()
  expect(service.state.accounts[0]!.code).toBe('249947')
  await service.call('remove', { accountId: id })
  expect(service.state.accounts.map(a => a.code)).toEqual([null])
})

test('stale push deliveries never prompt and a request that ages out cannot submit a response', async () => {
  let now = 1800000000000
  spies.push(spyOn(Date, 'now').mockImplementation(() => now))
  const notify = spyOn(platform, 'notifySignIn').mockResolvedValue(); spies.push(notify)
  const { service } = setup(), calls = network(() => { throw new Error('Unexpected network call') })
  const raw = { puuid: 'primary', suuid: 'synthetic', cluster: 'test' }
  service['onPush']({ ...raw, attempted_at: String(now - 180001) })
  expect(service.state.requests).toHaveLength(0); expect(notify).not.toHaveBeenCalled()
  service['onPush']({ ...raw, attempted_at: String(now - 179999) })
  expect(service.state.requests).toHaveLength(1)
  expect(service.state.requests[0]).not.toHaveProperty('raw')
  expect(service.state.requests[0]).not.toHaveProperty('expires')
  now += 2
  await expect(service.call('respond', { requestId: raw.suuid, approve: true })).rejects.toThrow('expired')
  expect(service.state.requests).toHaveLength(0); expect(calls).toHaveLength(0)
})

test('missing and future push timestamps cannot leave a prompt open indefinitely', async () => {
  let now = 1800000000000
  spies.push(spyOn(Date, 'now').mockImplementation(() => now), spyOn(platform, 'notifySignIn').mockResolvedValue())
  const { service } = setup(), calls = network(() => { throw new Error('Unexpected network call') })
  for (const [i, attempted_at] of [undefined, 'invalid', now + 3600000].entries()) {
    service['onPush']({ puuid: 'primary', suuid: String(i), cluster: 'test', attempted_at })
  }
  expect(service.state.requests).toHaveLength(3)
  now += 180001
  for (const pending of service.state.requests) await expect(service.call('respond', { requestId: pending.id, approve: false })).rejects.toThrow('expired')
  expect(service.state.requests).toHaveLength(0); expect(calls).toHaveLength(0)
})

test('RSO cookie rotation is retained, deleted cookies removed and unrelated cookies excluded', async () => {
  const token = jwt()
  network(() => json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${token}` } } }, 200, new Headers([['set-cookie', 'ssid=renewed; Secure; HttpOnly; Path=/'], ['set-cookie', 'clid=; Max-Age=0'], ['set-cookie', 'unrelated=not-stored'] ])))
  expect(await mintToken({ ssid: 'old', clid: 'old', tdid: 'device' })).toEqual({ token, cookies: { ssid: 'renewed', tdid: 'device' } })
})

test('cached bearer is used first; expiry after three days renews and survives encrypted restart', async () => {
  let now = 1800000000000
  spies.push(spyOn(Date, 'now').mockImplementation(() => now))
  const s = setup([{ name: 'primary#TEST', seed, puuid: 'primary', sso: { ssid: 'original' }, access_token: jwt() }])
  const calls = network(url => url.hostname === 'auth.riotgames.com' ? json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }, 200, { 'set-cookie': 'ssid=rotated; Secure; Path=/' }) : json({}))
  await s.service.call('qr_prepare', { accountId: s.id, ...qr })
  expect(calls.filter(c => c.url.hostname === 'auth.riotgames.com')).toHaveLength(0)
  now += 3 * 24 * 3600 * 1000
  await s.service.call('qr_prepare', { accountId: s.id, ...qr })
  expect(calls.filter(c => c.url.hostname === 'auth.riotgames.com')).toHaveLength(1)
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.sso?.ssid).toBe('rotated')
  const reopened = s.reopen()
  await reopened.call('qr_prepare', { accountId: s.id, ...qr })
  expect(calls.filter(c => c.url.hostname === 'auth.riotgames.com')).toHaveLength(1)
  expect(reopened.state.accounts[0]!.session).toBe('connected')
  expect(reopened.state.accounts[0]!.code).toBe(totp(seed, now))
})

test('expired online session preserves offline codes, identity and secrets across a month and restart', async () => {
  let now = 1800000000000
  spies.push(spyOn(Date, 'now').mockImplementation(() => now))
  const s = setup()
  const calls = network(() => json({ type: 'auth' }))
  await expect(s.service.call('qr_prepare', { accountId: s.id, ...qr })).rejects.toThrow('Reconnect')
  expect(s.service.state.accounts[0]!.session).toBe('expired')
  now += 30 * 24 * 3600 * 1000
  const reopened = s.reopen()
  await expect(reopened.call('qr_prepare', { accountId: s.id, ...qr })).rejects.toThrow('Reconnect')
  await expect(reopened.call('verify', { accountId: s.id })).rejects.toThrow('Reconnect')
  expect(calls).toHaveLength(1)
  expect(reopened.state.accounts[0]!.code).toBe(totp(seed, now))
  expect(reopened.state.accounts[0]!.id).toBe(s.id)
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.seed).toBe(seed)
})

test('network outage and access refusal do not falsely mark the session expired', async () => {
  const s = setup()
  let status = 503
  network(() => json({}, status))
  await expect(s.service.call('qr_prepare', { accountId: s.id, ...qr })).rejects.toThrow('503')
  expect(s.service.state.accounts[0]!.session).toBe('saved')
  status = 403
  await expect(s.service.call('qr_prepare', { accountId: s.id, ...qr })).rejects.toThrow('refused')
  expect(s.service.state.accounts[0]!.session).toBe('saved')
})

test('QR 401 refreshes once; approval refreshes again if the bearer expires during review', async () => {
  let now = 1800000000000, infoCalls = 0, approvals = 0, mints = 0
  spies.push(spyOn(Date, 'now').mockImplementation(() => now))
  const s = setup([{ name: 'primary#TEST', seed, puuid: 'primary', sso: { ssid: 'original' }, access_token: jwt() }])
  network(url => {
    if (url.hostname === 'auth.riotgames.com') { mints++; return json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt(45)}` } } }) }
    if (url.pathname.endsWith('/info')) return ++infoCalls === 1 ? json({}, 401) : json({})
    approvals++; return json({ success: true })
  })
  const result = await s.service.call('qr_prepare', { accountId: s.id, ...qr })
  expect(infoCalls).toBe(2); expect(mints).toBe(1); expect(approvals).toBe(0)
  now += 50000
  await s.service.call('qr_approve', { confirmation: result.confirmation })
  expect(mints).toBe(2); expect(approvals).toBe(1)
  await expect(s.service.call('qr_approve', { confirmation: result.confirmation })).rejects.toThrow('expired')
  expect(approvals).toBe(1)
})

for (const scenario of ['deadline', 'refresh', 'shutdown', 'reconnect']) {
  test(`QR confirmation cannot be used after ${scenario}`, async () => {
    let now = 1800000000000, approvals = 0
    spies.push(spyOn(Date, 'now').mockImplementation(() => now))
    const { service, id } = setup([{ name: 'primary#TEST', seed, puuid: 'primary', sso: { ssid: 'old' }, access_token: jwt() }])
    const user = browser()
    network(url => {
      if (url.pathname.endsWith('/authentication')) return json({}, ++approvals === 1 && scenario === 'refresh' ? 401 : 200)
      if (url.hostname === 'auth.riotgames.com') {
        if (scenario === 'refresh') now += 2
        return json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } })
      }
      return user(url) || json({})
    })
    const { confirmation } = await service.call('qr_prepare', { accountId: id, ...qr })
    if (scenario === 'reconnect') await service.call('reconnect', { accountId: id })
    if (scenario === 'shutdown') service.close()
    now += scenario === 'deadline' ? 90000 : 89999
    await expect(service.call('qr_approve', { confirmation })).rejects.toThrow(/expired|closing/)
    expect(approvals).toBe(scenario === 'refresh' ? 1 : 0)
  })
}

test('failed QR approval is not retried on network errors', async () => {
  const s = setup([{ name: 'primary#TEST', seed, puuid: 'primary', access_token: jwt() }])
  let approvals = 0
  network(url => { if (url.pathname.endsWith('/info')) return json({}); approvals++; return json({}, 503) })
  const result = await s.service.call('qr_prepare', { accountId: s.id, ...qr })
  await expect(s.service.call('qr_approve', { confirmation: result.confirmation })).rejects.toThrow('503')
  expect(approvals).toBe(1)
})

test('reconnect verifies the existing seed without enrolling again or changing other accounts', async () => {
  const other = { name: 'secondary#TEST', seed: 'JBSWY3DPEHPK3PXP', puuid: 'secondary', sso: { ssid: 'other' } }
  const s = setup([{ name: 'primary#TEST', seed, puuid: 'primary', sso: { ssid: 'old' }, sessionExpired: true }, other])
  const user = browser()
  const calls = network((url, options) => {
    const u = user(url); if (u) return u
    if (url.hostname === 'auth.riotgames.com') return json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }, 200, { 'set-cookie': 'ssid=fresh; Path=/' })
    expect(url.pathname).toEndWith('/verify')
    expect(JSON.parse(String(options.body)).otp).toBe(totp(seed)); return json({})
  })
  await s.service.call('reconnect', { accountId: s.id })
  const saved = s.vault.read<SavedAccount[]>('accounts', [])
  expect(saved[0]!.seed).toBe(seed); expect(saved[0]!.verification).toBe('verified'); expect(saved[0]!.sso?.ssid).toBe('fresh')
  expect(saved[1]).toEqual(other)
  expect(s.service.state.accounts[0]!.id).toBe(s.id)
  expect(calls.some(c => c.url.pathname.endsWith('/enable'))).toBe(false)
})

test('reconnect rejects the wrong Riot identity without altering any saved account', async () => {
  const s = setup(), before = s.vault.read('accounts', [])
  const user = browser('wrong-account'); const calls = network(url => user(url) || json({}, 500))
  await expect(s.service.call('reconnect', { accountId: s.id })).rejects.toThrow('different account')
  expect(s.vault.read('accounts', [])).toEqual(before); expect(calls).toHaveLength(1)
})

test('adding an existing identity reconnects without calling enrollment', async () => {
  const s = setup(), user = browser()
  const calls = network(url => user(url) || (url.hostname === 'auth.riotgames.com' ? json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }) : json({})))
  await s.service.call('login')
  expect(s.service.state.accounts).toHaveLength(1)
  expect(calls.some(c => c.url.pathname.endsWith('/enable'))).toBe(false)
})

test('new enrollment preserves unverified secret on failure and completes on retry', async () => {
  const s = setup([]), user = browser(); let verifyStatus = 503
  network(url => user(url) || (url.pathname.endsWith('/factors') ? json([{ factor: 'email', status: 'enabled' }]) : url.pathname.endsWith('/enable') ? json({ secret: seed }) : url.hostname === 'auth.riotgames.com' ? json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }) : json({}, verifyStatus)))
  await expect(s.service.call('login')).rejects.toThrow('not verified')
  expect(s.service.state.accounts[0]!.verification).toBe('pending')
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.seed).toBe(seed)
  verifyStatus = 200
  await s.service.call('verify', { accountId: s.service.state.accounts[0]!.id })
  expect(s.service.state.accounts[0]!.verification).toBe('verified')
})

test('already enabled MFA with no saved secret is not reset or re-enrolled', async () => {
  const s = setup([]), user = browser()
  const calls = network(url => user(url) || json([{ factor: 'email', status: 'enabled' }, { factor: 'riotmobile', status: 'enabled' }]))
  await expect(s.service.call('login')).rejects.toThrow('Import its existing secret')
  expect(s.service.state.accounts).toHaveLength(0)
  expect(calls.some(c => c.url.pathname.endsWith('/enable'))).toBe(false)
})

test('authorization failure before verification preserves the last accepted result', async () => {
  const s = setup([{ name: 'primary', seed, sso: { ssid: 'original' }, verification: 'verified', verifiedAt: 123 }])
  const calls = network(() => json({}, 400))
  await expect(s.service.call('verify', { accountId: s.id })).rejects.toThrow()
  expect(calls.map(c => c.url.pathname)).toEqual(['/api/v1/authorization'])
  expect(s.reopen().state.accounts[0]).toMatchObject({ verification: 'verified', verifiedAt: 123 })
})

test('Riot rejection labels the code and never destroys the saved secret', async () => {
  const s = setup([{ name: 'primary#TEST', seed, puuid: 'primary', access_token: jwt() }])
  network(() => json({}, 400))
  await expect(s.service.call('verify', { accountId: s.id })).rejects.toThrow('Riot rejected this code')
  expect(s.service.state.accounts[0]!.verification).toBe('rejected')
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.seed).toBe(seed)
})

test('manual secret is bound to a Riot identity only after Riot accepts its code', async () => {
  const s = setup([{ name: 'manual', seed }]), user = browser(); let status = 400
  network(url => user(url) || (url.hostname === 'auth.riotgames.com' ? json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }) : json({}, status)))
  await expect(s.service.call('reconnect', { accountId: s.id })).rejects.toThrow()
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.puuid).toBeUndefined()
  status = 200
  await s.service.call('reconnect', { accountId: s.id })
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.puuid).toBe('primary')
  expect(s.service.state.accounts[0]!.id).toBe(s.id)
})

test('non-Riot authenticator settings are rejected instead of generating silently wrong codes', () => {
  expect(() => extractSecret(`otpauth://totp/test?secret=${seed}&algorithm=SHA1`)).toThrow('different settings')
  expect(() => extractSecret(`otpauth://hotp/test?secret=${seed}`)).toThrow('different settings')
  expect(() => extractSecret(`otpauth://totp/test?secret=${seed}&digits=8`)).toThrow('different settings')
})

// Independently generated by the original Python implementation linked by the user.
test('codes match the original Python implementation at rollover, three days, thirty days and a year', () => {
  for (const [timestamp, code] of [[1800000000000, '249947'], [1800000029000, '249947'], [1800000030000, '323407'], [1800259200000, '366281'], [1802592000000, '820869'], [1831536000000, '056770']] as const) expect(totp(seed, timestamp)).toBe(code)
})

test('a revoked cookie retains the account in QR recovery and keeps its offline code', async () => {
  const s = setup()
  network(() => json({ type: 'auth' }, 200, { 'set-cookie': 'ssid=; Max-Age=0; Path=/' }))
  await expect(s.service.call('qr_prepare', { accountId: s.id, ...qr })).rejects.toThrow('Reconnect')
  expect(s.service.state.accounts[0]!.session).toBe('expired')
  expect(s.service.state.accounts[0]!.qrEnabled).toBe(true)
  expect(s.service.state.accounts[0]!.code).toBe(totp(seed))
  expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.sso).toEqual({})
})

test('a stale scheduled renewal cannot overwrite a browser reconnection', async () => {
  const s = setup(), user = browser()
  let release!: () => void, started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const ready = new Promise<void>(resolve => { started = resolve })
  network(async (url, options) => {
    const u = user(url); if (u) { release(); return u }
    if (url.hostname === 'auth.riotgames.com') {
      if (new Headers(options.headers).get('cookie') === 'ssid=original') { started(); await gate; return json({ type: 'auth' }) }
      return json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }, 200, { 'set-cookie': 'ssid=latest; Path=/' })
    }
    return json({})
  })
  const renewal = (s.service as any).renewSessions()
  await ready
  await s.service.call('reconnect', { accountId: s.id })
  await renewal
  const saved = s.vault.read<SavedAccount[]>('accounts', [])[0]!
  expect(saved.sso?.ssid).toBe('latest')
  expect(saved.sessionExpired).toBe(false)
  expect(saved.verification).toBe('verified')
})

test('a failed old renewal does not fail a newly completed browser reconnection', async () => {
  const s = setup(), user = browser()
  let release!: () => void, started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), ready = new Promise<void>(resolve => { started = resolve })
  const unsubscribe = s.service.subscribe(() => { if (s.vault.read<SavedAccount[]>('accounts', [])[0]!.sso?.ssid === 'reconnected') release() })
  network(async (url, options) => {
    const u = user(url); if (u) return u
    if (url.hostname === 'auth.riotgames.com') {
      if (new Headers(options.headers).get('cookie') === 'ssid=original') { started(); await gate; throw new Error('Old request lost its connection') }
      return json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }, 200, { 'set-cookie': 'ssid=newest; Path=/' })
    }
    return json({})
  })
  try {
    const renewal = (s.service as any).renewSessions()
    await ready
    await s.service.call('reconnect', { accountId: s.id })
    await renewal
    expect(s.vault.read<SavedAccount[]>('accounts', [])[0]!.sso?.ssid).toBe('newest')
    expect(s.service.state.accounts[0]!.verification).toBe('verified')
  } finally { unsubscribe() }
})

test('a transient account push registration failure is retried for the same delivery token', async () => {
  const s = setup([{ name: 'primary#TEST', seed, puuid: 'primary', sso: { ssid: 'original' }, access_token: jwt() }])
  let status = 503
  const calls = network(() => json({}, status))
  await (s.service as any).registerExisting('same-delivery-token')
  expect(s.service.state.pushStatus).toContain('will retry')
  status = 200
  await (s.service as any).registerExisting('same-delivery-token')
  expect(calls).toHaveLength(2)
  expect(s.service.state.pushStatus).toBe('Listening')
  await (s.service as any).registerExisting('same-delivery-token')
  expect(calls).toHaveLength(2)
})

test('overlapping registration rounds share work and only failed accounts retry until token rotation', async () => {
  const { service } = setup([seed, 'JBSWY3DPEHPK3PXP'].map((seed, i) => ({ name: String(i), seed, sso: { ssid: 'fake' }, access_token: jwt(3600 + i) })))
  let count = 0
  const calls = network(() => json({}, ++count === 2 ? 503 : 200))
  await Promise.all([service['registerExisting']('first'), service['registerExisting']('first')])
  expect(calls).toHaveLength(2)
  expect(service.state.pushStatus).toContain('will retry')
  await service['registerExisting']('first')
  expect(calls).toHaveLength(3)
  expect(calls[2]!.options.headers).toEqual(calls[1]!.options.headers)
  expect(service.state.pushStatus).toBe('Listening')
  await service['registerExisting']('second')
  expect(calls).toHaveLength(5)
})

test('explicit verification registers even after success and its failure requires another background attempt', async () => {
  const { service, id } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: jwt() }])
  service['push'] = { token: 'same', close() {} } as NonNullable<AccountService['push']>
  let registrations = 0
  network(url => json({}, url.pathname.endsWith('/device') && ++registrations === 2 ? 503 : 200))
  await service['registerExisting']('same')
  expect((await service.call('verify', { accountId: id })).message).toContain('retry')
  await service['registerExisting']('same')
  await service['registerExisting']('same')
  expect(registrations).toBe(3)
})

for (const status of [200, 503, 401, 'shutdown', 'background failure', 'already registered']) test(`delivery rotation during explicit bearer refresh follows the new registration (${status})`, async () => {
  const old = jwt(), fresh = jwt(7200)
  const { service, id } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: old }])
  service['push'] = { token: 'A', close() {} } as NonNullable<AccountService['push']>
  const started = Promise.withResolvers<void>(), gate = Promise.withResolvers<Response>()
  const puts: string[] = []
  const calls = network((url, options) => {
    if (url.hostname === 'auth.riotgames.com') { started.resolve(); return gate.promise }
    if (url.pathname.endsWith('/verify')) return json({})
    const header = new Headers(options.headers).get('authorization')
    const bearer = header === `Bearer ${old}` ? 'old' : header === `Bearer ${fresh}` ? 'fresh' : 'unexpected'
    const token = JSON.parse(String(options.body)).device_token
    puts.push(`${options.method} ${token} ${bearer}`)
    if (token === 'B' && status === 'background failure') return json({}, 503)
    if (token === 'B' && status === 'already registered') return json({})
    return json({}, bearer === 'old' || typeof status !== 'number' ? 401 : status)
  })
  const verification = service.call('verify', { accountId: id })
  await started.promise
  service['push'].token = 'B'
  await service['registerExisting']('B')
  if (status === 'shutdown') service.close()
  if (typeof status === 'number') expect(service.state.pushStatus).toContain('reconnection')
  gate.resolve(json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${fresh}` } } }))
  const result = await verification
  if (typeof status !== 'number') {
    expect(puts).toEqual(['PUT A old', 'PUT B old'])
    expect(calls).toHaveLength(4)
    if (status === 'background failure') expect(result.message).toContain('retry')
    if (status === 'already registered') expect(result.message).not.toContain('retry')
    return
  }
  expect(puts).toEqual(['PUT A old', 'PUT B old', 'PUT B fresh'])
  expect(service.state.accounts[0]!.verification).toBe('verified')
  expect(service.state.accounts[0]!.session).toBe(status === 401 ? 'expired' : 'connected')
  if (status === 200) {
    expect(result.message).not.toContain('retry')
    expect(service.state.pushStatus).toBe('Listening')
    await service['registerExisting']('B')
  } else {
    expect(result.message).toContain('retry')
    expect(service.state.pushStatus).toContain(status === 401 ? 'reconnection' : 'will retry')
  }
  expect(calls).toHaveLength(5)
})

test('delivery rotation cannot report success for an obsolete explicit PUT when the replacement failed', async () => {
  const { service, id } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: jwt() }])
  service['push'] = { token: 'A', close() {} } as NonNullable<AccountService['push']>
  const started = Promise.withResolvers<void>(), gate = Promise.withResolvers<Response>()
  const calls = network((url, options) => {
    if (url.pathname.endsWith('/verify')) return json({})
    if (JSON.parse(String(options.body)).device_token === 'A') { started.resolve(); return gate.promise }
    return json({}, 503)
  })
  const verification = service.call('verify', { accountId: id })
  await started.promise
  service['push'].token = 'B'
  await service['registerExisting']('B')
  gate.resolve(json({}))
  expect((await verification).message).toContain('retry')
  expect(calls).toHaveLength(3)
})

test('repeated delivery rotation follows C failure even when B succeeds last', async () => {
  const { service, id } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: jwt() }])
  service['push'] = { token: 'A', close() {} } as NonNullable<AccountService['push']>
  const startedA = Promise.withResolvers<void>(), startedB = Promise.withResolvers<void>()
  const a = Promise.withResolvers<Response>(), b = Promise.withResolvers<Response>()
  const puts: string[] = []
  network((url, options) => {
    if (url.pathname.endsWith('/verify')) return json({})
    const token = JSON.parse(String(options.body)).device_token
    puts.push(token)
    if (token === 'A') { startedA.resolve(); return a.promise }
    if (token === 'B') { startedB.resolve(); return b.promise }
    return json({}, 503)
  })
  const verification = service.call('verify', { accountId: id })
  await startedA.promise
  const first = service['registrations'].get(id)!.attempt
  service['push'].token = 'B'
  const second = service['registerExisting']('B')
  await startedB.promise
  a.resolve(json({}))
  await first // Explicit verification has joined B, which is still gated.
  service['push'].token = 'C'
  await service['registerExisting']('C')
  b.resolve(json({}))
  await second
  expect((await verification).message).toContain('retry')
  expect(service.state.pushStatus).toContain('will retry')
  expect(puts).toEqual(['A', 'B', 'C'])
})

test('reconnection and removal invalidate registration even if the same identity returns', async () => {
  const account = { name: 'primary', seed, puuid: 'primary', sso: { ssid: 'fake' }, access_token: jwt() }
  const { service, id } = setup([account]), user = browser()
  const calls = network(url => user(url) || (url.hostname === 'auth.riotgames.com' ? json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${jwt()}` } } }) : json({})))
  await service['registerExisting']('same')
  await service.call('reconnect', { accountId: id })
  await service['registerExisting']('same')
  await service.call('remove', { accountId: id })
  service['store'](account)
  await service['registerExisting']('same')
  expect(calls.filter(c => c.url.pathname.endsWith('/device'))).toHaveLength(3)
})

test('late failure from an old delivery token cannot invalidate a newer success', async () => {
  const { service } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: jwt() }])
  const ready = Promise.withResolvers<void>(), gate = Promise.withResolvers<Response>()
  const calls = network((_, options) => {
    if (JSON.parse(String(options.body)).device_token === 'old') { ready.resolve(); return gate.promise }
    return json({})
  })
  const old = service['registerExisting']('old')
  await ready.promise
  await service['registerExisting']('new')
  gate.resolve(json({}, 503)); await old
  await service['registerExisting']('new')
  expect(calls).toHaveLength(2)
  expect(service.state.pushStatus).not.toContain('will retry')
})

test('background registration retries a late 401 with the bearer already renewed at startup', async () => {
  const old = jwt(), fresh = jwt(7200)
  const { service } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: old }])
  const started = Promise.withResolvers<void>(), gate = Promise.withResolvers<Response>()
  // Release the pending PUT only as renewal starts its registration round.
  service['push'] = { get token() { gate.resolve(json({}, 401)); return 'same' }, close() {} } as NonNullable<AccountService['push']>
  const bearers: string[] = []
  const calls = network((url, options) => {
    if (url.hostname === 'auth.riotgames.com') return json({ type: 'response', response: { parameters: { uri: `http://localhost/redirect#access_token=${fresh}` } } })
    const header = new Headers(options.headers).get('authorization')
    bearers.push(header === `Bearer ${old}` ? 'old' : header === `Bearer ${fresh}` ? 'fresh' : 'unexpected')
    if (bearers.length === 1) { started.resolve(); return gate.promise }
    return json({})
  })
  const first = service['registerExisting']('same')
  await started.promise
  await Promise.all([first, service['renewSessions']()])
  expect(bearers).toEqual(['old', 'fresh'])
  expect(service.state.pushStatus).not.toContain('reconnection')
  await service['registerExisting']('same')
  expect(calls).toHaveLength(3)
})

test('background registration never mints on 401 or retries an unchanged bearer', async () => {
  const { service } = setup([{ name: 'primary', seed, sso: { ssid: 'fake' }, access_token: jwt() }])
  const calls = network(() => json({}, 401))
  await service['registerExisting']('same')
  expect(calls).toHaveLength(1)
  expect(service.state.pushStatus).toContain('reconnection')
})
