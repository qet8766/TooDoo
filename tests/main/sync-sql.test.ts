import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import type { ApplyResponse } from '@shared/sync-runner'

const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
let db: PGlite
const uid = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${uid}'), ('${other}');
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `)
  for (const file of [
    '001_initial_schema.sql',
    '002_server_timestamps.sql',
    '003_revision_sync.sql',
    '004_required_updates.sql',
  ]) {
    await db.exec(fs.readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
}, 60_000)
afterAll(async () => {
  await db?.close()
})

const task = (title: string) => ({
  title,
  description: null,
  category: 'hot',
  is_done: false,
  sort_order: 'a0',
  scheduled_date: null,
  scheduled_time: null,
  deleted_at: null,
})

async function queryAs<T>(user: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user])
    return tx.query<T>(sql, params)
  })
}
async function apply(
  id: string,
  base: number,
  payload: unknown,
  operationId = randomUUID(),
  table = 'tasks',
  user = uid,
) {
  const result = await queryAs<{ result: ApplyResponse }>(
    user,
    "select public.sync_apply($1::uuid, $2, $3, $4::bigint, $5::jsonb, 'windows', '0.3.0') as result",
    [operationId, table, id, base, JSON.stringify(payload)],
  )
  return result.rows[0].result
}

describe('PostgreSQL sync protocol', () => {
  it('revokes the unversioned RPC and blocks writes from outdated releases', async () => {
    const params = [randomUUID(), 'tasks', 'old-client', 0, JSON.stringify(task('Unsafe'))]
    await expect(queryAs(uid, 'select public.sync_apply($1,$2,$3,$4,$5)', params)).rejects.toThrow('permission denied')
    await expect(queryAs(uid, "select public.sync_apply($1,$2,$3,$4,$5,'windows','0.2.0')", params)).rejects.toThrow(
      'TOODOO_UPDATE_REQUIRED:0.3.0',
    )
    expect((await queryAs(uid, "select * from public.tasks where id='old-client'")).rows).toHaveLength(0)
  })
  it('compares numeric versions and keeps platform minimums independent', async () => {
    await queryAs(uid, "select public.sync_check_version('windows','0.10.0')")
    await queryAs(uid, "select public.sync_check_version('android','0.2.0')")
    await expect(queryAs(uid, "select public.sync_check_version('windows','0.2.0')")).rejects.toThrow(
      'TOODOO_UPDATE_REQUIRED:0.3.0',
    )
    await expect(queryAs(uid, "select public.sync_check_version('android','0.1.0')")).rejects.toThrow(
      'TOODOO_UPDATE_REQUIRED:0.2.0',
    )
    for (const version of [null, '', 'latest', '0.3.0-beta.1', '0.03.0']) {
      await expect(queryAs(uid, "select public.sync_check_version('windows',$1)", [version])).rejects.toThrow(
        'TOODOO_UPDATE_REQUIRED',
      )
    }
    await expect(queryAs(uid, "select public.sync_check_version('unknown','999.0.0')")).rejects.toThrow(
      'Unsupported client platform',
    )
  })
  it('allows users to read release policy but not change it', async () => {
    expect((await queryAs(uid, 'select * from public.app_release_policy')).rows).toHaveLength(2)
    await expect(queryAs(uid, "update public.app_release_policy set minimum_version='0.0.0'")).rejects.toThrow(
      'permission denied',
    )
  })
  it('creates records with server ownership, timestamps, and revision 1', async () => {
    const result = await apply('create', 0, {
      ...task('First'),
      user_id: other,
      revision: 999,
      created_at: '2099-01-01',
      updated_at: '2099-01-01',
    })
    expect(result.status).toBe('applied')
    expect(result.row).toMatchObject({ user_id: uid, revision: 1, title: 'First' })
    expect(String(result.row?.updated_at)).not.toContain('2099')
  })
  it('rejects stale writes and leaves the newer server version untouched', async () => {
    await apply('stale', 0, task('Original'))
    await apply('stale', 1, task('Yesterday other computer edit'))
    const stale = await apply('stale', 1, task('Stale desktop copy'))
    expect(stale).toMatchObject({ status: 'conflict', row: { title: 'Yesterday other computer edit', revision: 2 } })
  })
  it('replays an acknowledgement without applying the operation twice', async () => {
    const op = randomUUID()
    const first = await apply('retry', 0, task('Retry me'), op)
    const second = await apply('retry', 0, task('Retry me'), op)
    expect(second).toEqual(first)
    expect(second.row?.revision).toBe(1)
  })
  it('returns an original acknowledgement even after a later update', async () => {
    const op = randomUUID()
    await apply('old-ack', 0, task('First'), op)
    await apply('old-ack', 1, task('Second'))
    expect((await apply('old-ack', 0, task('First'), op)).row?.revision).toBe(1)
    const current = await queryAs<{ title: string }>(uid, "select title from public.tasks where id='old-ack'")
    expect(current.rows[0].title).toBe('Second')
  })
  it('rejects operation-ID reuse with different contents', async () => {
    const op = randomUUID()
    await apply('reuse', 0, task('First'), op)
    await expect(apply('reuse', 0, task('Different'), op)).rejects.toThrow('Operation ID reused')
  })
  it('blocks old direct writes including updates and deletes', async () => {
    await expect(queryAs(uid, "update public.tasks set title='Unsafe' where id='create'")).rejects.toThrow(
      'permission denied',
    )
    await expect(queryAs(uid, "delete from public.tasks where id='create'")).rejects.toThrow('permission denied')
    await expect(
      queryAs(
        uid,
        "insert into public.tasks(id,user_id,title,category,sort_order) values ('direct',$1,'Unsafe','hot','a0')",
        [uid],
      ),
    ).rejects.toThrow('permission denied')
  })
  it('does not expose or change another account’s row', async () => {
    const conflict = await apply('create', 1, task('Wrong owner'), randomUUID(), 'tasks', other)
    expect(conflict).toEqual({ status: 'conflict', row: null })
    const rows = await queryAs(other, "select * from public.tasks where id='create'")
    expect(rows.rows).toHaveLength(0)
  })
  it('rejects unauthenticated calls', async () => {
    await expect(
      queryAs('', "select public.sync_apply($1,$2,$3,0,$4,'windows','0.3.0')", [
        randomUUID(),
        'tasks',
        'anon',
        JSON.stringify(task('No')),
      ]),
    ).rejects.toThrow('Sign in required')
  })
  it('keeps independent revisions for tasks, attached notes, and notes', async () => {
    await apply('parent', 0, task('Parent'))
    const note = await apply(
      'pn',
      0,
      { task_id: 'parent', content: 'Text', deleted_at: null },
      randomUUID(),
      'project_notes',
    )
    expect(note.row?.revision).toBe(1)
    const updated = await apply(
      'pn',
      1,
      { task_id: 'parent', content: 'New text', deleted_at: null },
      randomUUID(),
      'project_notes',
    )
    expect(updated.row?.revision).toBe(2)
    const standalone = await apply(
      'note',
      0,
      { title: 'Note', content: 'Body', deleted_at: null },
      randomUUID(),
      'notes',
    )
    expect(standalone.row?.revision).toBe(1)
    const parent = await queryAs<{ revision: number }>(uid, "select revision from public.tasks where id='parent'")
    expect(parent.rows[0].revision).toBe(1)
  })
  it('rejects a project note referencing another account’s task', async () => {
    await expect(
      apply('bad-pn', 0, { task_id: 'parent', content: 'No', deleted_at: null }, randomUUID(), 'project_notes', other),
    ).rejects.toThrow('Parent task')
  })
  it('treats deletions as versioned edits and prevents stale resurrection', async () => {
    await apply('deleted', 0, task('Delete'))
    const deleted = await apply('deleted', 1, { ...task('Delete'), deleted_at: new Date().toISOString() })
    expect(deleted.row?.deleted_at).toBeTruthy()
    const stale = await apply('deleted', 1, task('Resurrect'))
    expect(stale.status).toBe('conflict')
    expect(stale.row?.deleted_at).toBeTruthy()
  })
  it('retains the previous version for recovery', async () => {
    await apply('history', 0, task('Before'))
    const op = randomUUID()
    await apply('history', 1, task('After'), op)
    const rows = await db.query<{ title: string }>(
      "select previous_row->>'title' as title from sync_private.operations where operation_id=$1",
      [op],
    )
    expect(rows.rows[0].title).toBe('Before')
    await expect(queryAs(uid, 'select * from sync_private.operations')).rejects.toThrow('permission denied')
  })
})
