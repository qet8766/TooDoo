import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { launchApp, dismissSignIn } from './fixtures'

test('conflict screen preserves both copies until the user chooses', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'toodoo-e2e-conflict-'))
  const row = {
    id: 'conflict-task',
    user_id: 'user',
    title: 'Cloud edit',
    category: 'hot',
    description: null,
    is_done: false,
    sort_order: 'a0',
    scheduled_date: null,
    scheduled_time: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    deleted_at: null,
    revision: 2,
  }
  const local = { ...row, title: 'My offline edit' }
  const state = {
    format: 2,
    ownerId: 'user',
    server: { 'tasks:conflict-task': row },
    outbox: [{ id: 'test-operation', table: 'tasks', entityId: row.id, baseRevision: 1, row: local }],
    conflicts: [{ operationId: 'test-operation', table: 'tasks', entityId: row.id, local, remote: row }],
  }
  fs.mkdirSync(path.join(profile, 'data'))
  fs.writeFileSync(path.join(profile, 'data', 'sync-v2.json'), JSON.stringify(state))
  const app = await launchApp(profile)
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('[data-testid="overlay"]')
    await dismissSignIn(page)
    await expect(page.getByTestId('task-conflict-task')).toContainText('My offline edit')
    await page.getByRole('button', { name: 'Sync: offline', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Sync', exact: true })
    await expect(dialog).toContainText('My offline edit')
    await expect(dialog).toContainText('Cloud edit')
    await dialog.getByRole('button', { name: 'Keep cloud copy', exact: true }).click()
    await expect.poll(() => page.evaluate(async () => (await window.toodoo.tasks.list())[0].title)).toBe('Cloud edit')
    const saved = JSON.parse(fs.readFileSync(path.join(profile, 'data', 'sync-v2.json'), 'utf8')) as {
      outbox: unknown[]
      conflicts: unknown[]
    }
    expect(saved.outbox).toHaveLength(0)
    expect(saved.conflicts).toHaveLength(0)
  } finally {
    await app.close()
    // profile is the exact directory returned by mkdtemp under the OS temp root.
    fs.rmSync(profile, { recursive: true, force: true })
  }
})
