import { readFileSync } from 'node:fs'

const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const windows = JSON.parse(readFileSync('src-tauri/tauri.windows.conf.json', 'utf8'))
const plist = readFileSync('src-tauri/Info.plist', 'utf8')
const numericVersion = config.version.match(/^\d+\.\d+\.\d+/)?.[0]
const plistValue = (key) => plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1]

if (!numericVersion || plistValue('CFBundleShortVersionString') !== numericVersion) {
  throw new Error('Update the macOS short version to match the numeric Tauri version.')
}
if (!/^\d+(\.\d+){0,2}$/.test(plistValue('CFBundleVersion') ?? '')) {
  throw new Error('The macOS build version must contain one to three numeric components.')
}
if (!plistValue('NSMicrophoneUsageDescription')) {
  throw new Error('The macOS bundle needs a microphone usage description.')
}
if (config.version.includes('-') && (!Array.isArray(windows.bundle?.targets) || windows.bundle.targets.includes('msi') || windows.bundle.targets.includes('all'))) {
  throw new Error('The current prerelease version is not supported by the MSI bundler.')
}
console.log('Desktop metadata validated.')
