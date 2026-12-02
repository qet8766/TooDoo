import type { Row } from './sync-state'

export const describeConflictRow = (row: Row | null): string => {
  if (!row) return 'This item does not exist in the cloud.'
  const parts: string[] = []
  if (row.deleted_at) parts.push('Deleted')
  if (typeof row.title === 'string') parts.push(row.title)
  if (typeof row.description === 'string' && row.description) parts.push(row.description)
  if (typeof row.content === 'string' && row.content) parts.push(row.content)
  if (typeof row.category === 'string') parts.push(`Category: ${row.category}`)
  if (typeof row.is_done === 'boolean') parts.push(row.is_done ? 'Completed' : 'Not completed')
  if (typeof row.scheduled_date === 'string')
    parts.push(
      `Scheduled: ${row.scheduled_date} ${typeof row.scheduled_time === 'string' ? row.scheduled_time : ''}`.trim(),
    )
  return parts.join('\n')
}
