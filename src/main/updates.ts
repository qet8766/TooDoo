import { createRequire } from 'node:module'
import { IPC } from '@shared/ipc'
import { RELEASES_URL, UpdateRequiredError, throwSyncError } from '@shared/releases'
import { fail } from '@shared/result'
import { app, shell, dialog } from './electron'
import { broadcast } from './broadcast'
import { getRepository } from './db/repository'
import { getClient } from './db/sync/supabase'
import { UpdateController } from './update-controller'

let controller: UpdateController | undefined
let lastRequiredCheck = 0
export const getUpdateStatus = () =>
  controller?.snapshot() ?? {
    phase: 'disabled' as const,
    currentVersion: app.getVersion(),
  }
export const checkForUpdates = async () => {
  await controller?.check()
}
export const openDownloadPage = async () => {
  await shell.openExternal(RELEASES_URL)
}
export const requireUpdate = (minimumVersion: string) => {
  controller?.requireVersion(minimumVersion)
  if (Date.now() - lastRequiredCheck > 60_000) {
    lastRequiredCheck = Date.now()
    void checkForUpdates()
  }
}
export const installUpdate = async () => {
  if (!controller || controller.snapshot().phase !== 'ready') return fail('No downloaded update is ready.')
  const answer = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Cancel', 'Restart and update'],
    defaultId: 0,
    cancelId: 0,
    message: 'Save any open editors before restarting TooDoo.',
    detail: 'Saved changes, including changes waiting to sync, will be kept.',
  })
  if (answer.response !== 1) return fail('Restart cancelled.')
  return controller.install()
}

export const initUpdates = () => {
  const enabled =
    app.isPackaged &&
    process.platform === 'win32' &&
    !process.env.PORTABLE_EXECUTABLE_DIR &&
    process.env.TOODOO_DISABLE_UPDATES !== '1'
  // Use the CJS entry point: electron-updater resolves Electron at runtime.
  const require = createRequire(import.meta.url)
  const updater = enabled ? (require('electron-updater') as typeof import('electron-updater')).autoUpdater : undefined
  controller = new UpdateController({
    version: app.getVersion(),
    enabled,
    disabledMessage: process.env.PORTABLE_EXECUTABLE_DIR
      ? 'Install the Windows setup version to enable automatic updates.'
      : 'Automatic updates are available in installed Windows builds.',
    check: async () => {
      // Check even before sign-in. The database is authoritative for mandatory updates.
      try {
        const { error } = await getClient().rpc('sync_check_version', {
          client_platform: 'windows',
          client_version: app.getVersion(),
        })
        if (error) throwSyncError(error.message)
      } catch (error) {
        if (error instanceof UpdateRequiredError) controller?.requireVersion(error.minimumVersion)
        // Still check GitHub if Supabase is unavailable.
      }
      await updater?.checkForUpdates()
    },
    prepareForQuit: () => getRepository().prepareForQuit(),
    cancelQuit: () => getRepository().cancelQuit(),
    install: () => updater?.quitAndInstall(true, true),
    changed: (state) => broadcast(IPC.UPDATE_CHANGED, state),
  })
  if (!updater) return
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  updater.autoRunAppAfterInstall = true
  updater.allowDowngrade = false
  updater.allowPrerelease = false
  updater.on('update-available', (info) => controller?.available(info.version))
  updater.on('download-progress', (info) => controller?.progress(info.percent))
  updater.on('update-downloaded', (info) => controller?.ready(info.version))
  updater.on('error', (error) => {
    getRepository().cancelQuit()
    controller?.failed(error)
  })

  // Drain accepted writes for both explicit restarts and install-on-quit.
  let mayQuit = false
  app.on('before-quit', (event) => {
    if (mayQuit) return
    event.preventDefault()
    void getRepository()
      .prepareForQuit()
      .then(() => {
        mayQuit = true
        app.quit()
      })
  })
  let lastCheck = Date.now()
  const timer = setInterval(() => {
    lastCheck = Date.now()
    void checkForUpdates()
  }, 60 * 60_000)
  app.on('browser-window-focus', () => {
    if (Date.now() - lastCheck < 15 * 60_000) return
    lastCheck = Date.now()
    void checkForUpdates()
  })
  app.on('will-quit', () => clearInterval(timer))
  // Windows are created immediately after initialization; send state through IPC.
  void checkForUpdates()
}
