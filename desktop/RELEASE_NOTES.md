## Changes

- If both an encrypted account vault and an older JSON file exist, distinct secrets now survive migration. Additional accounts start offline. Choose Reconnect to verify each one before using it online.
- QR confirmations expire after 90 seconds, including during session renewal. Reconnecting or quitting invalidates pending confirmations.
- A failed sign-in no longer marks a previously accepted code as rejected. Expired sessions wait for Reconnect while offline codes keep working.
- Push registration retries failed accounts without repeating successful registrations. The code display reuses unchanged data between updates.

## Downloads

Extract the matching archive and open `Riot 2FA.exe`, `Riot 2FA.app`, or `Launch Riot 2FA`. Keep the application resources together. Checksums are included. No separate runtime installation is needed.

## Remaining checks and requirements

This preview was tested with synthetic accounts. Live Riot sign-in and notification delivery were not tested for this release.

The OS credential store must be available and unlocked. Keep the vault and its OS key together; copying encrypted files alone to another computer does not transfer accounts. Migration removes verified legacy files but cannot erase backups. Conflicting account records require manual resolution. If push credentials differ, the app uses the encrypted copy and leaves the older plaintext file in place. Keep that file private.

Linux needs a supported graphics stack, a Secret Service and a desktop portal for global shortcuts. Close-to-tray needs a tray host; otherwise closing quits. macOS requires the applicable Input Monitoring and Screen Recording permissions. Native accessibility trees can be checked automatically, but complete NVDA, VoiceOver and Orca workflows still need human verification.

Builds remain unsigned and macOS is not notarized. Keep another sign-in method available.
