/**
 * Shared helpers for the HuaAnWork acceptance probes.
 *
 * Why this module exists: the M2 agent-package acceptance probe and the isolated
 * fund-audit M2 signing probe used to carry byte-identical copies of these five
 * helpers. The repo already records the cost of that pattern —
 * `huaanwork-acceptance-redaction.mjs` documents three behavioural copies that
 * "MUST stay behaviorally identical" — so the fourth copy is extracted here
 * instead of added (Task 3 fix round 1, finding F4).
 *
 * Scope: ONLY helpers that are genuinely shared after the signing probe dropped
 * its port probing. `portOpen` stays in the M2 probe (it drives the residual
 * port check, which the signing probe does not run) and `bootCatalog` stays
 * per-probe (the two probes boot different runtimes/dir layouts).
 *
 * `registerSecrets` and `log` close over per-probe state — the probe's own secret
 * list and its own log prefix — so they are exported as small binding factories.
 * Each probe keeps its own list (no cross-probe mutable module state) while the
 * helper bodies live here exactly once. Call sites and behaviour are unchanged.
 *
 * Like the redaction module, this file lives outside every workspace and imports
 * nothing but Node builtins, so any probe can load it.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { redactSecrets } from './huaanwork-acceptance-redaction.mjs'

/**
 * A per-probe redaction target list plus its registrar.
 *
 * Every secret live in the probe (per-run tokens, throwaway signing key) is
 * appended as soon as it exists; raw and trimmed values are both registered, the
 * same way the offline admin CLI does it.
 */
export function createSecretRegistry() {
  const activeSecrets = []
  return {
    activeSecrets,
    registerSecrets(values) {
      for (const value of values) {
        if (typeof value !== 'string' || value.length === 0) continue
        activeSecrets.push(value)
        const trimmed = value.trim()
        if (trimmed !== value && trimmed.length > 0) activeSecrets.push(trimmed)
      }
    },
  }
}

/** A stderr logger bound to the probe's prefix and secret list. */
export function createProbeLog(prefix, activeSecrets) {
  return (message) =>
    process.stderr.write(`${prefix} ${redactSecrets(message, activeSecrets)}\n`)
}

export function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Write a single-key consumer keyring (0600) into a profile directory. */
export function installKeyring(profileDir, publicKeyHex, keyId) {
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(
    join(profileDir, 'agent-catalog-keyring.json'),
    `${JSON.stringify({ schemaVersion: 1, keys: [{ keyId, publicKeyHex, slot: 1 }] }, null, 2)}\n`,
    { mode: 0o600 },
  )
}

/**
 * The commit a run should be attributed to: CI's `GITHUB_SHA` when present,
 * otherwise `git rev-parse HEAD`.
 *
 * `cwd` pins the lookup to the repository the probe belongs to; without it the
 * lookup inherits the caller's working directory and can record the wrong (or
 * an empty) commit. Returns null when neither source is available.
 */
export function gitSha({ cwd } = {}) {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      ...(cwd === undefined ? {} : { cwd }),
    }).trim()
  } catch {
    return null
  }
}
