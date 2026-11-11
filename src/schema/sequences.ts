import { pgSequence } from 'drizzle-orm/pg-core'

export function createCentralPiCommitSequence(prefix: string) {
  return pgSequence(`${prefix}_commit_seq`, {
    startWith: 1,
    maxValue: Number.MAX_SAFE_INTEGER,
    cache: 1
  })
}

export function createCentralPiSequences(prefix?: undefined): CentralPiSequences<'central_pi'>
export function createCentralPiSequences<const TPrefix extends string>(prefix: TPrefix): CentralPiSequences<TPrefix>
export function createCentralPiSequences<const TPrefix extends string>(
  prefix: TPrefix | undefined
): CentralPiSequences<TPrefix> | CentralPiSequences<'central_pi'>
export function createCentralPiSequences(prefix = 'central_pi') {
  const commitSequence = createCentralPiCommitSequence(prefix)
  return {
    [`${prefix}_commit_seq`]: commitSequence
  } as CentralPiSequences
}

export type CentralPiSequences<TPrefix extends string = string> = Record<
  `${TPrefix}_commit_seq`,
  ReturnType<typeof createCentralPiCommitSequence>
>
