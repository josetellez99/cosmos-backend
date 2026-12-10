import { rowsOf, run, type Db, type Row, type Table } from './db.js'
import { ApiError } from './errors.js'

/** `PATCH table?id=eq.<id>`; answers 404 when no row of the user matches. */
export const patchById = async (db: Db, table: Table, id: string, body: Row, notFound: string): Promise<void> => {
  const rows = rowsOf(await run(db({ method: 'PATCH', table, params: [['id', `eq.${id}`]], body, prefer: ['return=representation'] })))
  if (rows.length === 0) throw new ApiError(404, notFound)
}

/** `DELETE table?id=eq.<id>`; answers 404 when no row of the user matches. Dependents cascade in the database. */
export const deleteById = async (db: Db, table: Table, id: string, notFound: string): Promise<void> => {
  const rows = rowsOf(await run(db({ method: 'DELETE', table, params: [['id', `eq.${id}`]], prefer: ['return=representation'] })))
  if (rows.length === 0) throw new ApiError(404, notFound)
}

/** 404 unless the user owns a row with that id (RLS hides the rest). Used before writing rows that only reference it. */
export const assertExists = async (db: Db, table: Table, id: string, notFound: string): Promise<void> => {
  const rows = rowsOf(await run(db({ method: 'GET', table, params: [['select', 'id'], ['id', `eq.${id}`]] })))
  if (rows.length === 0) throw new ApiError(404, notFound)
}
