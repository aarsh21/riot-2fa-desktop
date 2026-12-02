import { expect, spyOn, test } from 'bun:test'
import { newerRelease, Updates } from './updates'
const release = (v: string) => {
  const name = `Riot-2FA-Offline-${v}-Setup.exe`, tag_name = `offline-v${v}`
  return { tag_name, draft: false, prerelease: false, assets: [{ name, digest: `sha256:${'a'.repeat(64)}`, size: 20, browser_download_url: `https://github.com/aarsh21/riot-2fa-desktop/releases/download/${tag_name}/${name}` }] }
}
test('only a newer stable offline installer from this repo with a digest is offered', () => {
  const other = release('2.0.0'); other.assets[0].browser_download_url = 'https://example.org/fake.exe'
  const missing = release('3.0.0'); missing.assets[0].digest = ''
  const releases = [release('0.9.0'), release('0.10.0'), other, missing, { ...release('1.0.0'), draft: true }, { ...release('4.0.0'), prerelease: true }, { ...release('5.0.0'), tag_name: 'desktop-v5.0.0' }]
  expect(newerRelease(releases, '0.8.0')?.version).toBe('0.10.0')
  expect(newerRelease(releases, '0.10.0')).toBeUndefined()
})
test('offline check failure can retry; overlapping checks share one request', async () => {
  const net = spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Response.json([release('1.0.1')]))
  try {
    const updater = new Updates(() => {})
    await Promise.all([updater.check(), updater.check()]); expect(updater.state.phase).toBe('error'); expect(net).toHaveBeenCalledTimes(1)
    await updater.check(); expect(updater.state.phase).toBe('available')
    net.mockResolvedValueOnce(Response.json([]))
    await updater.check(); expect(updater.state.phase).toBe('current') // A withdrawn release stops being offered.
  } finally { net.mockRestore() }
})
