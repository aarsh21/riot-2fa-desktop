# Riot 2FA Offline for Windows x64

Install `Riot-2FA-Offline-<version>-Setup.exe` from this repository’s `offline-v` releases. It installs for your Windows user and adds a Start menu shortcut. Builds are unsigned. Windows may ask you to verify the publisher.

Quit the original desktop app (including its tray icon) first. Both editions use the same encrypted account vault and single-instance lock. Existing codes stay available without a browser or network. Manual setup accepts SHA-256, six-digit secrets with a 30-second period. Removing an account affects the shared local vault, not the server; keep another sign-in method available. Uninstalling the app leaves the vault and Windows Credential Manager key in place.

The offline executable does not contain Riot sign-in, enrollment, QR approval or push registration. Its only network feature is the GitHub update check on launch, every six hours while open, or when you choose **Check now**. A newer stable offline release appears in the window. **Install update** downloads only that edition’s Windows installer, checks its size and SHA-256 against GitHub’s release asset metadata, and opens Setup. An unavailable network or failed download does not affect the vault or code generation. GitHub’s checksum is not a publisher signature.

Build on Windows with Bun 1.4.4, NSIS 3 and the Microsoft Visual C++ x64 runtime. From this directory, run `bun install --frozen-lockfile`, `bun test`, then `bun run build:windows`. The Windows workflow installs the result and exercises adding, reopening, revealing, copying and removing a synthetic account. Publish its tested installer under the matching `offline-v<version>` tag; development builds and the legacy desktop preview are excluded from update offers.
