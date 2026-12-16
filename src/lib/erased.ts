import { db } from "./db";
import { removeFile } from "./storage";

/**
 * Tim 2026-12-16: a story can be erased while it is being made. Long work calls this after saving its files and before
 * writing them down: when the customer erased the story meanwhile, the files just saved go again and the work stops.
 */
export async function stopIfErased(projectId: string, keys: string[] = []) {
  if (!(await db.project.count({ where: { id: projectId, erasedAt: { not: null } } }))) return;
  await Promise.allSettled(keys.map((k) => removeFile(k)));
  throw new Error("the story was erased");
}
