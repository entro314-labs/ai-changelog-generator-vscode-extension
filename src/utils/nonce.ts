import { randomBytes } from 'node:crypto'

/**
 * Generate a per-render CSP nonce for a webview.
 *
 * This must be unpredictable, not merely unique. It is the value in
 * `script-src 'nonce-...'`, so anything able to guess it can supply a
 * `<script nonce="...">` that the policy will execute. `Math.random()` is not a
 * CSPRNG — V8 seeds a xorshift128+ generator whose internal state is
 * recoverable from a small number of observed outputs, and the nonce is handed
 * to the webview on every render.
 *
 * That matters here because the panels render repository-controlled text
 * (file paths, branch and tag names, provider errors). The CSP is the backstop
 * that keeps any markup that does slip through inert.
 *
 * 24 random bytes -> 192 bits, encoded base64url so the value is safe to embed
 * in both the `content` and `nonce` attributes without escaping, and is the
 * same 32 characters the previous implementation produced.
 */
export function getNonce(): string {
  return randomBytes(24).toString('base64url')
}
