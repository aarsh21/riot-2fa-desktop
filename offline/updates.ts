import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { version } from './package.json'

const repo = 'aarsh21/riot-2fa-desktop'
type Asset = { name: string; digest: string; size: number; browser_download_url: string }
type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: Asset[] }
type Update = { version: string; url: string; hash: string; size: number }
export type UpdateState = { phase: 'idle' | 'checking' | 'current' | 'error' } | { phase: 'available' | 'downloading' | 'installing' | 'retry'; update: Update }

export function newerRelease(releases: Release[], current = version): Update | undefined {
  let newest: Update | undefined
  for (const release of releases) {
    const v = /^offline-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1]
    if (!v || release.draft || release.prerelease || Bun.semver.order(v, newest?.version ?? current) <= 0) continue
    const name = `Riot-2FA-Offline-${v}-Setup.exe`
    const url = `https://github.com/${repo}/releases/download/${release.tag_name}/${name}`
    const asset = release.assets.find(a => a.name === name && a.browser_download_url === url)
    if (asset && /^sha256:[a-f0-9]{64}$/.test(asset.digest) && asset.size > 0 && asset.size <= 200_000_000)
      newest = { version: v, url, hash: asset.digest.slice(7), size: asset.size }
  }
  return newest
}

export class Updates {
  state: UpdateState = { phase: 'idle' }
  constructor(private changed: () => void) {}
  private set(state: UpdateState) { this.state = state; this.changed() }
  async check() {
    if (['checking', 'downloading', 'installing'].includes(this.state.phase)) return
    this.set({ phase: 'checking' })
    try {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, { redirect: 'error', signal: AbortSignal.timeout(12000) })
      if (!response.ok) throw new Error()
      const update = newerRelease(await response.json() as Release[])
      this.set(update ? { phase: 'available', update } : { phase: 'current' })
    } catch { this.set({ phase: 'error' }) }
  }
  async install() {
    if (this.state.phase !== 'available' && this.state.phase !== 'retry') return
    const { update } = this.state
    this.set({ phase: 'downloading', update })
    let dir: string | undefined
    try {
      if (process.platform !== 'win32') throw new Error()
      const response = await fetch(update.url, { signal: AbortSignal.timeout(180000) })
      if (!response.ok || Number(response.headers.get('content-length')) !== update.size) throw new Error()
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length !== update.size || createHash('sha256').update(bytes).digest('hex') !== update.hash) throw new Error()
      dir = mkdtempSync(join(tmpdir(), 'Riot2FA-Update-'))
      const path = join(dir, 'Setup.exe'); writeFileSync(path, bytes, { flag: 'wx' })
      const child = spawn(path, [], { detached: true, stdio: 'ignore', shell: false })
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
      child.unref(); this.set({ phase: 'installing', update }); process.exit(0)
    } catch { if (dir) rmSync(dir, { recursive: true, force: true }); this.set({ phase: 'retry', update }) }
  }
}
