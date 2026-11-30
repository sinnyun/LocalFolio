import { describe, expect, it } from 'vitest'
import { buildWindowsShellMenuScript } from '../win-context-menu.js'

function encodedTargets(targets: readonly string[]): string {
  return Buffer.from(targets.join('\n'), 'utf8').toString('base64')
}

describe('windows shell context menu script', () => {
  it('encodes the target paths and coordinates instead of interpolating them raw', () => {
    const target = 'C:\\Users\\测试\\notes $(Get-Process).txt'
    const script = buildWindowsShellMenuScript({
      path: target,
      background: true,
      screenX: 120,
      screenY: 240,
    })
    expect(script).toContain(encodedTargets([target]))
    expect(script).not.toContain('notes $(Get-Process).txt')
    expect(script).toContain('[string[]]$targets')
    expect(script).toContain('$menu.Prepare($targets, $background, $window.Handle)')
    expect(script).toContain('$background = $true')
    expect(script).toContain('$x = 120')
    expect(script).toContain('$y = 240')
    expect(script).toContain('TrackPopupMenuEx')
    expect(script).toContain('GetUIObjectOf')
  })

  it('passes every selected path to the shell menu', () => {
    const first = 'C:\\Data\\alpha.txt'
    const second = 'C:\\Data\\beta.txt'
    const third = 'C:\\Data\\gamma.txt'
    const script = buildWindowsShellMenuScript({
      path: first,
      paths: [first, second, third],
    })
    expect(script).toContain(encodedTargets([first, second, third]))
    expect(script).toContain('$background = $false')
  })

  it('falls back to the cursor position when screen coordinates are absent', () => {
    const script = buildWindowsShellMenuScript({
      path: 'C:\\Windows\\notepad.exe',
      background: false,
    })
    expect(script).toContain('$x = [int]::MinValue')
    expect(script).toContain('$y = [int]::MinValue')
    expect(script).toContain('$background = $false')
  })
})
