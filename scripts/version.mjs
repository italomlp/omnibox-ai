import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const SEMVER_RE = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+)\.(\d+))?$/
const VALID_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/**
 * Compute the next prerelease version strictly greater than both the current
 * package.json version and any matching existing git/release tags.
 */
export function computeNextPrereleaseVersion(currentVersion, existingTags = []) {
  const match = currentVersion.match(SEMVER_RE)
  if (!match) {
    throw new Error(`Unsupported base version format: "${currentVersion}". Expected X.Y.Z or X.Y.Z-channel.N.`)
  }
  const [, core, rawChannel, rawNum] = match
  const channel = rawChannel ?? 'alpha'
  const baseNum = rawNum ? Number.parseInt(rawNum, 10) : 0

  const tagRe = new RegExp(`^v?${core.replaceAll('.', '\\.')}-${channel.replaceAll('-', '\\-')}\\.(\\d+)$`)
  let maxNum = baseNum
  for (const rawTag of existingTags) {
    const tag = rawTag.trim()
    const tagMatch = tag.match(tagRe)
    if (tagMatch) {
      const n = Number.parseInt(tagMatch[1], 10)
      if (n > maxNum) maxNum = n
    }
  }

  return `${core}-${channel}.${maxNum + 1}`
}

/**
 * Apply a semver version across web and Tauri manifests consistently.
 */
export function applyVersionToRepo(rootDir, nextVersion) {
  if (!VALID_VERSION_RE.test(nextVersion)) {
    throw new Error(`Invalid semver version: "${nextVersion}".`)
  }
  const numericCore = nextVersion.match(/^(\d+\.\d+\.\d+)/)?.[1]
  if (!numericCore) {
    throw new Error(`Unable to extract numeric X.Y.Z core from "${nextVersion}".`)
  }

  // 1. package.json
  const pkgPath = resolve(rootDir, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  pkg.version = nextVersion
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)

  // 2. package-lock.json
  const lockPath = resolve(rootDir, 'package-lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  lock.version = nextVersion
  if (lock.packages && lock.packages['']) {
    lock.packages[''].version = nextVersion
  }
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`)

  // 3. src-tauri/tauri.conf.json
  const tauriConfPath = resolve(rootDir, 'src-tauri/tauri.conf.json')
  const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'))
  tauriConf.version = nextVersion
  writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`)

  // 4. src-tauri/Cargo.toml
  const cargoTomlPath = resolve(rootDir, 'src-tauri/Cargo.toml')
  const cargoToml = readFileSync(cargoTomlPath, 'utf8')
  const updatedCargoToml = cargoToml.replace(
    /(\[package\][\s\S]*?\nversion\s*=\s*")[^"]+(")/,
    `$1${nextVersion}$2`,
  )
  if (updatedCargoToml === cargoToml && !cargoToml.includes(`version = "${nextVersion}"`)) {
    throw new Error('Failed to update version in src-tauri/Cargo.toml.')
  }
  writeFileSync(cargoTomlPath, updatedCargoToml)

  // 5. src-tauri/Cargo.lock
  const cargoLockPath = resolve(rootDir, 'src-tauri/Cargo.lock')
  const cargoLock = readFileSync(cargoLockPath, 'utf8')
  const updatedCargoLock = cargoLock.replace(
    /(name = "omnibox-ai"\nversion = ")[^"]+(")/,
    `$1${nextVersion}$2`,
  )
  if (updatedCargoLock === cargoLock && !cargoLock.includes(`name = "omnibox-ai"\nversion = "${nextVersion}"`)) {
    throw new Error('Failed to update version in src-tauri/Cargo.lock.')
  }
  writeFileSync(cargoLockPath, updatedCargoLock)

  // 6. src-tauri/Info.plist (macOS numeric bundle version metadata)
  const plistPath = resolve(rootDir, 'src-tauri/Info.plist')
  const plist = readFileSync(plistPath, 'utf8')
  const updatedPlist = plist
    .replace(
      /(<key>CFBundleShortVersionString<\/key>\s*<string>)[^<]+(<\/string>)/,
      `$1${numericCore}$2`,
    )
    .replace(
      /(<key>CFBundleVersion<\/key>\s*<string>)[^<]+(<\/string>)/,
      `$1${numericCore}$2`,
    )
  writeFileSync(plistPath, updatedPlist)
}

function readGitTags(rootDir) {
  try {
    const out = execFileSync('git', ['tag', '--list'], { cwd: rootDir, encoding: 'utf8' })
    return out.split(/\r?\n/).filter(Boolean)
  } catch {
    return []
  }
}

function main() {
  const [command, ...args] = process.argv.slice(2)
  const rootDir = process.cwd()

  if (command === 'next') {
    const extraTags = []
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '--extra-tags' && args[i + 1]) {
        extraTags.push(...args[i + 1].split(/[\r\n,]+/).filter(Boolean))
        i += 1
      }
    }
    const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'))
    const tags = [...readGitTags(rootDir), ...extraTags]
    process.stdout.write(`${computeNextPrereleaseVersion(pkg.version, tags)}\n`)
    return
  }

  if (command === 'set') {
    const nextVersion = args[0]
    if (!nextVersion) {
      throw new Error('Usage: node scripts/version.mjs set <version>')
    }
    applyVersionToRepo(rootDir, nextVersion)
    process.stdout.write(`Updated project version to ${nextVersion}\n`)
    return
  }

  throw new Error('Usage: node scripts/version.mjs <next [--extra-tags ...]|set <version>>')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
}
