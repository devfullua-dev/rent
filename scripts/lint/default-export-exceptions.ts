/** Reads the list of files allowed to have a default export from its ADR. */
export function parseExceptions(adr: string): string[] {
  const paths = [...adr.matchAll(/^- `([^`]+)`/gm)].map(([, path = '']) => path)
  if (paths.length === 0) throw new Error('the default export ADR lists no files')
  return paths
}
