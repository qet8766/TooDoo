import path from 'node:path'
import type { IpcMainEvent } from 'electron'
import {
  addProjectNote,
  addTask,
  deleteProjectNote,
  deleteTask,
  getTasks,
  initDatabase,
  updateTask,
  updateProjectNote,
  reorderTask,
  getNotes,
  addNote,
  updateNote,
  deleteNote,
} from './db/database'
import { app, BrowserWindow, ipcMain } from './electron'
import { IPC, type AuthSignInPayload } from '@shared/ipc'
import { initSupabase, restoreSession, signIn, signOut, getAuthStatus } from './db/sync/supabase'
import { initSync, getSyncSnapshot, getConflicts, resolveSyncConflict, syncNow } from './db/sync/sync'
import {
  configureRendererTarget,
  createTooDooOverlay,
  getTooDooOverlay,
  createQuickAddWindow,
  createNoteEditorWindow,
  closeNoteEditorWindow,
} from './windows'
import { registerShortcut, unregisterShortcut, SHORTCUTS } from './shortcuts'
import { handle } from './ipc-factory'
import { broadcastTaskChange, broadcastNotesChange } from './broadcast'
import { initUpdates, getUpdateStatus, checkForUpdates, installUpdate, openDownloadPage } from './updates'

// --- Single Instance Lock ---
// When a new instance starts, the OLD instance quits to let the new one take over.
// This is ideal for development: new code always runs, old instance steps aside.
const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  // Another instance has the lock - it will quit when it receives our signal.
  // Wait briefly for it to release the lock, then retry.
  console.log('Another instance detected. Waiting for it to quit...')
  setTimeout(() => {
    const retryLock = app.requestSingleInstanceLock()
    if (retryLock) {
      console.log('Lock acquired after retry. Starting app.')
      // Lock acquired - the app will continue normally via whenReady
    } else {
      console.log('Could not acquire lock after retry. Quitting.')
      app.quit()
    }
  }, 500)
} else {
  app.on('second-instance', () => {
    // New instance is starting - quit to let it take over
    console.log('New instance detected. Quitting to let it take over.')
    app.quit()
  })
}

// Prevent cache locking errors on Windows
// These must be set before app.whenReady()
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
app.commandLine.appendSwitch('disable-http-cache')

// Only use dev server URL if explicitly set by Vite (not a fallback)
const devServerUrl = process.env.VITE_DEV_SERVER_URL || process.env.MAIN_WINDOW_VITE_DEV_SERVER_URL || undefined

const indexHtml = path.join(app.getAppPath(), 'dist', 'index.html')

const manageShortcuts = (mode: 'register' | 'unregister') => {
  for (const shortcut of Object.values(SHORTCUTS)) {
    if (mode === 'register') {
      if (shortcut.category === null) {
        // Notetank shortcut - opens note editor
        registerShortcut(shortcut.id, () => {
          createNoteEditorWindow()
        })
      } else {
        // Task shortcuts - open quick add
        registerShortcut(shortcut.id, () => {
          createQuickAddWindow(shortcut.category)
        })
      }
    } else {
      unregisterShortcut(shortcut.id)
    }
  }
}

const bootstrap = async () => {
  configureRendererTarget({ devServerUrl, indexHtml })

  // Initialize database (loads local JSON files)
  await initDatabase()

  // Initialize Supabase client and attempt session restore
  const userDataPath = app.getPath('userData')
  initSupabase(userDataPath)
  const sessionRestored = await restoreSession()

  // Initialize sync engine (wires focus listener, starts connectivity polling)
  initSync()
  initUpdates()

  // If session was restored, do an initial sync
  if (sessionRestored) {
    void syncNow()
  }

  // Now show the main overlay and register shortcuts
  createTooDooOverlay()
  manageShortcuts('register')
}

app
  .whenReady()
  .then(bootstrap)
  .catch((err: unknown) => {
    console.error('Bootstrap failed:', err)
  })

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createTooDooOverlay()
    manageShortcuts('register')
  }
})

app.on('window-all-closed', () => {
  manageShortcuts('unregister')
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  manageShortcuts('unregister')
})

// --- Auth & Sync Handlers ---
handle(IPC.AUTH_SIGN_IN, async (p: AuthSignInPayload) => {
  const result = await signIn(p.email, p.password)
  if (result.success) void syncNow()
  return result
})
handle(IPC.AUTH_SIGN_OUT, () => signOut())
handle(IPC.AUTH_STATUS, () => getAuthStatus())
handle(IPC.SYNC_STATUS, getSyncSnapshot)
handle(IPC.UPDATE_STATUS, getUpdateStatus)
handle(IPC.UPDATE_CHECK, checkForUpdates)
handle(IPC.UPDATE_INSTALL, installUpdate)
handle(IPC.UPDATE_DOWNLOAD_PAGE, openDownloadPage)
handle(IPC.SYNC_RETRY, syncNow)
handle(IPC.SYNC_CONFLICTS, getConflicts)
handle(IPC.SYNC_RESOLVE, (p: { id: string; choice: 'local' | 'remote' }) => resolveSyncConflict(p.id, p.choice))

// --- Task Handlers ---
handle(IPC.TASKS_LIST, getTasks)
handle(IPC.TASKS_ADD, addTask, broadcastTaskChange)
handle(IPC.TASKS_UPDATE, updateTask, broadcastTaskChange)
handle(IPC.TASKS_DELETE, deleteTask, broadcastTaskChange)
handle(
  IPC.TASKS_REORDER,
  (p: { taskId: string; targetIndex: number }) => reorderTask(p.taskId, p.targetIndex),
  broadcastTaskChange,
)
handle(IPC.TASKS_NOTE_ADD, addProjectNote, broadcastTaskChange)
handle(IPC.TASKS_NOTE_UPDATE, updateProjectNote, broadcastTaskChange)
handle(IPC.TASKS_NOTE_DELETE, deleteProjectNote, broadcastTaskChange)

ipcMain.on(IPC.QUICK_ADD_OPEN, (_event: IpcMainEvent, category: string) => {
  createQuickAddWindow(category)
})

// --- Notetank Notes Handlers ---
handle(IPC.NOTES_LIST, getNotes)
handle(IPC.NOTES_ADD, addNote, broadcastNotesChange)
handle(IPC.NOTES_UPDATE, updateNote, broadcastNotesChange)
handle(IPC.NOTES_DELETE, deleteNote, broadcastNotesChange)

ipcMain.on(IPC.NOTE_EDITOR_OPEN, (_event: IpcMainEvent, noteId?: string) => {
  createNoteEditorWindow(noteId)
})

ipcMain.on(IPC.NOTE_EDITOR_CLOSE, () => {
  closeNoteEditorWindow()
})

// --- Focus Mode (Minimize/Expand) ---
const MINIMIZED_HEIGHT = 50
let expandedHeight: number | null = null

ipcMain.on(IPC.WINDOW_SET_MINIMIZED, (_event: IpcMainEvent, isMinimized: boolean) => {
  const win = getTooDooOverlay()
  if (!win) return

  const bounds = win.getBounds()
  if (isMinimized) {
    // Store current height before minimizing
    expandedHeight = bounds.height
    // Allow shrinking to minimized height
    win.setMinimumSize(1, 1)
    win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: MINIMIZED_HEIGHT })
    win.setMinimumSize(bounds.width, MINIMIZED_HEIGHT)
  } else {
    // Restore to expanded height
    const targetHeight = expandedHeight ?? 460
    win.setMinimumSize(1, 1)
    win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: targetHeight })
    win.setMinimumSize(300, 320)
  }
})

// Calendar panel width adjustment
const CALENDAR_WIDTH = 240
let calendarOpen = false
let baseWidth: number | null = null

// Helper to resize window - handles Windows transparent window shrinking issue
const resizeWindow = (win: ReturnType<typeof getTooDooOverlay>, width: number, height: number) => {
  if (!win) return
  const bounds = win.getBounds()

  // To shrink a transparent frameless window on Windows, we must:
  // 1. Temporarily remove minimum size constraints
  // 2. Set bounds explicitly (more reliable than setSize)
  // 3. Restore minimum size
  if (width < bounds.width || height < bounds.height) {
    win.setMinimumSize(1, 1)
  }

  // Use setBounds for more reliable resizing on Windows
  win.setBounds({ x: bounds.x, y: bounds.y, width, height })

  // Restore minimum size
  win.setMinimumSize(300, 320)
}

ipcMain.on(IPC.WINDOW_SET_CALENDAR_OPEN, (_event: IpcMainEvent, isOpen: boolean) => {
  const win = getTooDooOverlay()
  if (!win) return

  // Strict guard: only process if state actually changes
  if (isOpen === calendarOpen) {
    console.log(`[Calendar] Ignoring duplicate call: isOpen=${isOpen}, calendarOpen=${calendarOpen}`)
    return
  }

  const bounds = win.getBounds()
  console.log(`[Calendar] ${isOpen ? 'OPEN' : 'CLOSE'} - current width: ${bounds.width}, baseWidth: ${baseWidth}`)

  if (isOpen) {
    // Store base width before expanding
    baseWidth = bounds.width
    calendarOpen = true
    const newWidth = bounds.width + CALENDAR_WIDTH
    console.log(`[Calendar] Expanding to ${newWidth}`)
    resizeWindow(win, newWidth, bounds.height)
  } else {
    // Restore to stored base width (or calculate from current if missing)
    calendarOpen = false
    const targetWidth = baseWidth ?? Math.max(300, bounds.width - CALENDAR_WIDTH)
    console.log(`[Calendar] Restoring to ${targetWidth} (baseWidth was ${baseWidth})`)
    baseWidth = null
    resizeWindow(win, targetWidth, bounds.height)
  }
})

// Custom window resize handler for frameless window
ipcMain.on(IPC.WINDOW_RESIZE, (_event: IpcMainEvent, deltaWidth: number, deltaHeight: number) => {
  const win = getTooDooOverlay()
  if (!win) return

  const bounds = win.getBounds()
  const newWidth = Math.max(300, bounds.width + deltaWidth)
  const newHeight = Math.max(320, bounds.height + deltaHeight)

  // Only resize if there's actual change
  if (newWidth !== bounds.width || newHeight !== bounds.height) {
    console.log(
      `[Resize] delta: (${deltaWidth}, ${deltaHeight}), bounds: ${bounds.width}x${bounds.height} → ${newWidth}x${newHeight}`,
    )
    resizeWindow(win, newWidth, newHeight)

    // Update baseWidth if calendar is open (so closing calendar uses correct base)
    if (calendarOpen && baseWidth !== null) {
      baseWidth = newWidth - CALENDAR_WIDTH
      console.log(`[Resize] Updated baseWidth to ${baseWidth}`)
    }
  }
})
