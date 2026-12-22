export function checkOpenApi(committed: string, generated: string): string[] {
  return committed === generated
    ? []
    : ['packages/contracts/openapi.json differs from the schemas; run `pnpm openapi`']
}
