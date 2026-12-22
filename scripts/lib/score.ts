export interface MutationReport {
  files: Record<string, { mutants: { status: string }[] }>
}

/** Share of killed mutants; timed out mutants count neither for nor against. */
export function mutationScore(report: MutationReport): number {
  const statuses = Object.values(report.files).flatMap((file) =>
    file.mutants.map((mutant) => mutant.status),
  )
  const killed = statuses.filter((status) => status === 'Killed').length
  const valid =
    killed + statuses.filter((status) => status === 'Survived' || status === 'NoCoverage').length
  if (valid === 0) throw new Error('the mutation report has no scored mutants')
  return (killed / valid) * 100
}
