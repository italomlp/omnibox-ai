// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyVersionToRepo, computeNextPrereleaseVersion } from './version.mjs'

describe('version helper', () => {
  it('increments prerelease numbers above both package.json and existing tags', () => {
    expect(computeNextPrereleaseVersion('0.1.0-alpha.1', [])).toBe('0.1.0-alpha.2')
    expect(computeNextPrereleaseVersion('0.1.0-alpha.1', ['v0.1.0-alpha.1'])).toBe('0.1.0-alpha.2')
    expect(computeNextPrereleaseVersion('0.1.0-alpha.1', ['v0.1.0-alpha.2', 'v0.1.0-alpha.10', 'v0.1.0-alpha.3'])).toBe('0.1.0-alpha.11')
    expect(computeNextPrereleaseVersion('0.1.0-alpha.1', ['v0.2.0-alpha.9'])).toBe('0.1.0-alpha.2')
    expect(computeNextPrereleaseVersion('0.2.0', [])).toBe('0.2.0-alpha.1')
    expect(computeNextPrereleaseVersion('0.2.0', ['v0.2.0-alpha.4'])).toBe('0.2.0-alpha.5')
  })

  it('rejects unsupported base version formats', () => {
    expect(() => computeNextPrereleaseVersion('invalid', [])).toThrow(/Unsupported base version/)
  })

  it('updates all web and Tauri manifests consistently', () => {
    const dir = mkdtempSync(join(tmpdir(), 'omnibox-version-test-'))
    try {
      mkdirSync(join(dir, 'src-tauri'), { recursive: true })
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'omnibox-ai', version: '0.1.0-alpha.1' }, null, 2))
      writeFileSync(
        join(dir, 'package-lock.json'),
        JSON.stringify({ name: 'omnibox-ai', version: '0.1.0-alpha.1', packages: { '': { name: 'omnibox-ai', version: '0.1.0-alpha.1' } } }, null, 2),
      )
      writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), JSON.stringify({ version: '0.1.0-alpha.1' }, null, 2))
      writeFileSync(join(dir, 'src-tauri/Cargo.toml'), '[package]\nname = "omnibox-ai"\nversion = "0.1.0-alpha.1"\n')
      writeFileSync(join(dir, 'src-tauri/Cargo.lock'), '[[package]]\nname = "omnibox-ai"\nversion = "0.1.0-alpha.1"\n')
      writeFileSync(
        join(dir, 'src-tauri/Info.plist'),
        '<plist><dict>\n  <key>CFBundleShortVersionString</key>\n  <string>0.1.0</string>\n  <key>CFBundleVersion</key>\n  <string>0.1.0</string>\n</dict></plist>\n',
      )

      applyVersionToRepo(dir, '0.2.0-alpha.3')

      expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version).toBe('0.2.0-alpha.3')
      const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'))
      expect(lock.version).toBe('0.2.0-alpha.3')
      expect(lock.packages[''].version).toBe('0.2.0-alpha.3')
      expect(JSON.parse(readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8')).version).toBe('0.2.0-alpha.3')
      expect(readFileSync(join(dir, 'src-tauri/Cargo.toml'), 'utf8')).toContain('version = "0.2.0-alpha.3"')
      expect(readFileSync(join(dir, 'src-tauri/Cargo.lock'), 'utf8')).toContain('name = "omnibox-ai"\nversion = "0.2.0-alpha.3"')
      const plist = readFileSync(join(dir, 'src-tauri/Info.plist'), 'utf8')
      expect(plist).toContain('<key>CFBundleShortVersionString</key>\n  <string>0.2.0</string>')
      expect(plist).toContain('<key>CFBundleVersion</key>\n  <string>0.2.0</string>')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
