import { resolve } from 'node:path'
import type { NextConfig } from 'next'

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
  turbopack: { root: resolve(import.meta.dirname, '../..') },
  transpilePackages: ['@kvartplata/contracts'],
  serverExternalPackages: ['pino'],
  poweredByHeader: false,
  // A statement of the allowed size (4 MiB of the API body) plus the form encoding.
  experimental: { serverActions: { bodySizeLimit: '5mb' } },
}

export default config
