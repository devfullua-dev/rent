import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderOpenApi } from '@kvartplata/contracts'

writeFileSync(join(import.meta.dirname, '../packages/contracts/openapi.json'), renderOpenApi())
