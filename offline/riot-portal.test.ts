import { expect, test } from 'bun:test'
import { openRiotPortal } from './riot-portal'

for (const [platform, command, args] of [
  ['linux', 'xdg-open', ['https://account.riotgames.com/']],
  ['darwin', 'open', ['https://account.riotgames.com/']],
  ['win32', 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Start-Process -ErrorAction Stop 'https://account.riotgames.com/'"]],
] as const) {
  test(`${platform} dispatches only the official account page`, async () => {
    const calls: string[][] = []
    await openRiotPortal(platform, async (cmd, argv) => { calls.push([cmd, ...argv]) })
    expect(calls).toEqual([[command, ...args]])
  })
}
test('failed browser dispatch offers a manual recovery without leaking command output', async () => {
  await expect(openRiotPortal('linux', async () => { throw new Error('internal detail') })).rejects.toThrow(/^Could not launch the default browser\. Open https:\/\/account\.riotgames\.com\/ yourself\.$/)
})
