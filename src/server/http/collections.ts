import type { Pool, PoolClient } from "pg";
import type { CollectionItem } from "@/lib/contracts";
import { getPool, transaction } from "../db";
import { AppError, missing } from "../errors";

const collectionSelect = `
  SELECT c.id, c.name,
         coalesce(array_agg(d.document_id ORDER BY d.document_id) FILTER (WHERE d.document_id IS NOT NULL), '{}') AS "documentIds"
  FROM collections c
  LEFT JOIN collection_documents d ON d.workspace_id = c.workspace_id AND d.collection_id = c.id
  WHERE c.workspace_id = $1 AND ($2::uuid IS NULL OR c.id = $2)
  GROUP BY c.id
  ORDER BY lower(c.name), c.id
`;

async function selectCollections(db: Pool | PoolClient, workspaceId: string, id: string | null = null) {
  return (await db.query<CollectionItem>(collectionSelect, [workspaceId, id])).rows;
}

export function listCollections(workspaceId: string) {
  return selectCollections(getPool(), workspaceId);
}

export async function validateCollectionScope(workspaceId: string, ids: string[] = [], db: Pool | PoolClient = getPool()) {
  const selected = [...new Set(ids)];
  if (!selected.length) return selected;
  const result = await db.query("SELECT id FROM collections WHERE workspace_id=$1 AND id=ANY($2::uuid[])", [workspaceId, selected]);
  if (result.rowCount !== selected.length) throw missing("Collection");
  return selected;
}

export async function resolveKnowledgeScope(workspaceId: string, documentIds: string[] | null, collectionIds: string[] = []) {
  if (!collectionIds.length) return documentIds;
  const { rows } = await getPool().query<{ document_id: string }>(`
    SELECT DISTINCT document_id FROM collection_documents
    WHERE workspace_id=$1 AND collection_id=ANY($2::uuid[])
  `, [workspaceId, collectionIds]);
  return [...new Set([...(documentIds ?? []), ...rows.map((row) => row.document_id)])];
}

function uniqueNameError(error: unknown): never {
  if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
    throw new AppError("COLLECTION_EXISTS", "A collection already has that name.", 409);
  }
  throw error;
}

export async function createCollection(workspaceId: string, name: string): Promise<CollectionItem> {
  try {
    return await transaction(async (client) => {
      await client.query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE", [workspaceId]);
      const count = await client.query<{ total: number }>(
        "SELECT count(*)::integer total FROM collections WHERE workspace_id = $1", [workspaceId],
      );
      if (count.rows[0].total >= 100) throw new AppError("COLLECTION_LIMIT", "This workspace has reached its collection limit.", 409);
      const { rows } = await client.query<{ id: string; name: string }>(
        "INSERT INTO collections (workspace_id, name) VALUES ($1, $2) RETURNING id, name", [workspaceId, name],
      );
      return { ...rows[0], documentIds: [] };
    });
  } catch (error) {
    return uniqueNameError(error);
  }
}

export async function editCollection(workspaceId: string, id: string, updates: { name?: string; documentIds?: string[] }) {
  try {
    return await transaction(async (client) => {
      const collection = await client.query("SELECT id FROM collections WHERE workspace_id = $1 AND id = $2 FOR UPDATE", [workspaceId, id]);
      if (!collection.rowCount) throw missing("Collection");
      if (updates.name !== undefined) {
        await client.query("UPDATE collections SET name = $3 WHERE workspace_id = $1 AND id = $2", [workspaceId, id, updates.name]);
      }
      if (updates.documentIds !== undefined) {
        const selected = [...new Set(updates.documentIds)];
        const authorized = await client.query(
          "SELECT id FROM documents WHERE workspace_id = $1 AND id = ANY($2::uuid[]) FOR KEY SHARE", [workspaceId, selected],
        );
        if (authorized.rowCount !== selected.length) throw missing("A selected document");
        await client.query("DELETE FROM collection_documents WHERE workspace_id = $1 AND collection_id = $2", [workspaceId, id]);
        await client.query(
          "INSERT INTO collection_documents (workspace_id, collection_id, document_id) SELECT $1, $2, unnest($3::uuid[])",
          [workspaceId, id, selected],
        );
      }
      return (await selectCollections(client, workspaceId, id))[0];
    });
  } catch (error) {
    return uniqueNameError(error);
  }
}

export async function removeCollection(workspaceId: string, id: string) {
  const result = await getPool().query("DELETE FROM collections WHERE workspace_id = $1 AND id = $2", [workspaceId, id]);
  if (!result.rowCount) throw missing("Collection");
}
