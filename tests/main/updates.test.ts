import { describe, expect, it, vi } from 'vitest'
import { UpdateController } from '../../src/main/update-controller'
import { UpdateRequiredError, throwSyncError } from '@shared/releases'

function harness(enabled = true) {
  const options = {
    version: '0.3.0',
    enabled,
    check: vi.fn(async () => {}),
    prepareForQuit: vi.fn(async () => {}),
    cancelQuit: vi.fn(),
    install: vi.fn(),
    changed: vi.fn(),
  }
  return { ...options, controller: new UpdateController(options) }
}

describe('Windows updates', () => {
  it('coalesces checks and never checks from portable or development builds', async () => {
    const h = harness()
    await Promise.all([h.controller.check(), h.controller.check()])
    expect(h.check).toHaveBeenCalledTimes(1)
    expect(h.controller.snapshot().phase).toBe('idle')
    const disabled = harness(false)
    await disabled.controller.check()
    expect(disabled.check).not.toHaveBeenCalled()
  })
  it('keeps mandatory status when download fails and allows retry', async () => {
    const h = harness()
    h.controller.requireVersion('0.4.0')
    h.check.mockRejectedValueOnce(new Error('network disconnected'))
    await h.controller.check()
    expect(h.controller.snapshot()).toMatchObject({ phase: 'error', minimumVersion: '0.4.0' })
    await h.controller.check()
    expect(h.controller.snapshot()).toMatchObject({ phase: 'idle', minimumVersion: '0.4.0' })
  })
  it('does not start another check while an installer downloads or awaits restart', async () => {
    const h = harness()
    h.controller.available('0.4.0')
    h.controller.progress(34.2)
    await h.controller.check()
    expect(h.controller.snapshot()).toMatchObject({ phase: 'downloading', percent: 34 })
    expect((await h.controller.install()).success).toBe(false)
    h.controller.ready('0.4.0')
    await h.controller.check()
    expect(h.check).not.toHaveBeenCalled()
    h.controller.failed(new Error('A later check failed'))
    expect(h.controller.snapshot().phase).toBe('ready')
  })
  it('waits for durable storage before installing and ignores duplicate restart requests', async () => {
    const h = harness()
    let finish!: () => void
    h.prepareForQuit.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    h.controller.ready('0.4.0')
    const restart = h.controller.install()
    expect(h.install).not.toHaveBeenCalled()
    expect((await h.controller.install()).success).toBe(false)
    finish()
    expect((await restart).success).toBe(true)
    expect(h.install).toHaveBeenCalledOnce()
  })
  it('does not install after a storage failure and lets the app resume', async () => {
    const h = harness()
    h.controller.ready('0.4.0')
    h.prepareForQuit.mockRejectedValueOnce(new Error('Disk failed'))
    expect(await h.controller.install()).toEqual({ success: false, error: 'Disk failed' })
    expect(h.install).not.toHaveBeenCalled()
    expect(h.cancelQuit).toHaveBeenCalledOnce()
    expect((await h.controller.install()).success).toBe(true)
  })
  it('recognizes server upgrade errors without misclassifying other failures', () => {
    expect(() => throwSyncError('TOODOO_UPDATE_REQUIRED:0.10.0')).toThrow(UpdateRequiredError)
    expect(() => throwSyncError('network error')).toThrow('network error')
  })
  it('recovers when the native installer reports an error instead of throwing', async () => {
    const h = harness()
    h.controller.ready('0.4.0')
    h.install.mockImplementationOnce(() => h.controller.failed(new Error('Installer could not start')))
    expect(await h.controller.install()).toEqual({ success: false, error: 'Installer could not start' })
    expect(h.cancelQuit).toHaveBeenCalledOnce()
    expect(h.controller.snapshot().phase).toBe('error')
    h.controller.ready('0.4.0')
    expect((await h.controller.install()).success).toBe(true)
  })
})
