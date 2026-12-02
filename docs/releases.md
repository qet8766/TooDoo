# Releases and required updates

Windows installations check GitHub Releases at startup, on focus after 15 minutes, and hourly. Updates download automatically, install on quit, and can be installed immediately from the sync panel. Local writes finish before the process exits. Development and portable builds show a link to the installer instead.

Existing copies need one manual installation of Setup.exe. Software without an updater cannot acquire one remotely. Android APK updates also require installation by the user.

## Publish

1. Change the desktop version with `npm version x.y.z --no-git-tag-version`. Update the mobile package version and Android versionName/versionCode when mobile code changes.
2. Run checks and commit the changes, including updated release notes in `docs/release-notes.md`.
3. Push the release commit to `main`. Changes to `package.json` or the release notes trigger the Release workflow, which creates a matching `vX.Y.Z` tag at the tested commit, builds both platforms, and publishes only after both succeed. It can also be run manually from Actions. Its GitHub token stays on the runner. Published versions are immutable; increment the version for a new release.
4. After the release is public, run `npm run release:require -- windows X.Y.Z` and, when needed, `npm run release:require -- android A.B.C` using the linked Supabase project and your existing CLI login. The script verifies the latest release contains the required installer before raising the server minimum; it cannot lower it.

The initial rollout also requires `supabase db push --linked` after publishing installers. Migration 004 removes access to the old five-argument sync RPC. Every new write checks its platform and version on the server; the app also checks before a sync without pending edits. Rejected uploads stay in the durable outbox. Offline clients can keep editing locally and discover the requirement when they reconnect.

The version gate prevents accidental use of unsupported clients; it is not device attestation. An app's announced version is not proof of which executable is running. Database ownership and revision checks remain independent of it.

The release feed uses public GitHub HTTPS downloads with electron-updater checksum verification. Windows installers are currently unsigned; configure a signing certificate in the release build before claiming publisher verification. Do not ship a GitHub or Supabase admin token in the client.
