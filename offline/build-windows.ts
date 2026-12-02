import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { version } from './package.json'

process.chdir(import.meta.dir)
const stage = 'dist/app'
rmSync(stage, { recursive: true, force: true }); mkdirSync(stage, { recursive: true })
const result = Bun.spawnSync(['bun', 'build', '--compile', '--target=bun-windows-x64', '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig', ...(process.platform === 'win32' ? ['--windows-hide-console', '--windows-title=Riot 2FA Offline'] : []), '--define', 'process.env.OFFLINE_PACKAGED="yes"', 'main.tsx', '--outfile', `${stage}/Riot 2FA Offline.exe`], { stdout: 'inherit', stderr: 'inherit' })
if (result.exitCode) process.exit(result.exitCode)
cpSync('node_modules/@gpuix/native-win32-x64-msvc/gpuix-native.win32-x64-msvc.node', `${stage}/gpuix.node`)
if (process.platform === 'win32') {
  const vswhere = join(process.env['ProgramFiles(x86)']!, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  const dll = Bun.spawnSync([vswhere, '-latest', '-products', '*', '-find', 'VC\\Redist\\MSVC\\**\\x64\\Microsoft.VC*.CRT\\vcruntime140.dll']).stdout.toString().trim().split(/\r?\n/)[0]
  if (!dll) throw new Error('Install the Visual C++ x64 redistributable build files.')
  cpSync(dll, `${stage}/vcruntime140.dll`)
}
cpSync('../desktop/assets', `${stage}/assets`, { recursive: true })
cpSync('../LICENSE', `${stage}/LICENSE.txt`)
for (const pkg of ['@gpuix/native', '@gpuix/react', 'react', 'react-reconciler', 'scheduler', 'eventsource-parser', 'zod']) {
  const file = readdirSync(`node_modules/${pkg}`).find(f => /^license/i.test(f))
  if (file) cpSync(`node_modules/${pkg}/${file}`, `${stage}/licenses/${pkg.replace('/', '-')}.txt`)
}
const makensis = Bun.which('makensis') ?? join(process.env['ProgramFiles(x86)'] ?? '', 'NSIS', 'makensis.exe')
if (!existsSync(makensis)) throw new Error('Install NSIS 3 before building the Windows installer.')
const prefix = process.platform === 'win32' ? '/' : '-'
process.exit(Bun.spawnSync([makensis, `${prefix}DVERSION=${version}`, 'setup.nsi'], { stdout: 'inherit', stderr: 'inherit' }).exitCode)
