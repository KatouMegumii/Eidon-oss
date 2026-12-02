import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('./invoke', () => ({ invoke: mocks.invoke }))

import { writeClipboardText } from './clipboardApi'

beforeEach(() => {
  mocks.invoke.mockReset()
  mocks.invoke.mockResolvedValue(undefined)
})

describe('IPC adapters · command names live in lib', () => {
  it('writes the clipboard through the Tauri plugin command', async () => {
    await writeClipboardText('hello')
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:clipboard-manager|write_text', {
      value: 'hello',
    })
  })
})
