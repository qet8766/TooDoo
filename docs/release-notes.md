TooDoo now downloads Windows updates automatically and installs them when the app closes. Use the **Setup.exe** installer on each computer once to enable this.

Sync now uses server revisions and a durable queue of saved edits. Stale computers cannot overwrite newer changes silently. When an item changes on two devices, the sync panel keeps both copies for you to compare.

- Windows: run the Setup.exe installer. Keep your existing app data.
- Android: install the APK over the existing app; do not uninstall first.
- Saved offline edits remain on the device while an update is required.

This release requires the revision sync and required-update database migrations. Older versions cannot upload changes after the server cutover. Existing legacy data files are retained on disk; they are not automatically uploaded over cloud data.
