import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export const accountPortal = 'https://account.riotgames.com/'
const run = promisify(execFile)

// Ask the OS to open a fixed HTTPS destination. No account data is passed to
// the launcher, and successful dispatch says nothing about the sign-in result.
export async function openRiotPortal(platform = process.platform, launch = async (command: string, args: string[]) => {
  await run(command, args, { timeout: 15000, windowsHide: true })
}) {
  try {
    if (platform === 'win32') await launch('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -ErrorAction Stop '${accountPortal}'`])
    else if (platform === 'darwin') await launch('open', [accountPortal])
    else await launch('xdg-open', [accountPortal])
  } catch {
    throw new Error(`Could not launch the default browser. Open ${accountPortal} yourself.`)
  }
}
