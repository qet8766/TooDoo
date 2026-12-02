import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { SyncRepository } from '@shared/sync-repository'
import { ensureDir, isStoreError, readJsonFile, writeJsonFile } from './store'

let repository: SyncRepository | undefined
export const initRepository = async (dataDir: string): Promise<SyncRepository> => {
  ensureDir(dataDir)
  const file = path.join(dataDir, 'sync-v2.json')
  repository = new SyncRepository({
    read: () => {
      const raw = readJsonFile(file)
      if (isStoreError(raw)) throw new Error(raw.message)
      return Promise.resolve(raw)
    },
    write: (state) => {
      const error = writeJsonFile(file, state)
      if (error) throw new Error(error.message)
      return Promise.resolve()
    },
    newId: randomUUID,
  })
  await repository.load()
  return repository
}
export const getRepository = (): SyncRepository => {
  if (!repository) throw new Error('Database not initialized')
  return repository
}
