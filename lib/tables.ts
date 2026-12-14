import { HttpError } from './repo'

export const CHILD_TABLES = ['people', 'projects', 'software', 'sources'] as const
export type ChildTableName = (typeof CHILD_TABLES)[number]

export function childTable(name: string): ChildTableName {
  if ((CHILD_TABLES as readonly string[]).includes(name)) return name as ChildTableName
  throw new HttpError(404, 'Unknown record type.')
}
