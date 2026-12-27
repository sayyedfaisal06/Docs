/** What someone a document is shared with may do with it. */
export type Role = 'viewer' | 'editor';

/** Someone's access to a document: the role it was shared with them with, or owning it. */
export type Access = Role | 'owner';

export const ROLES = ['viewer', 'editor'] as const satisfies readonly Role[];

const RANK: Record<Access, number> = { viewer: 1, editor: 2, owner: 3 };

/** Whether `access` allows what `needed` does (an editor may view, the owner may edit, …). */
export function allows(access: Access, needed: Access): boolean {
  return RANK[access] >= RANK[needed];
}
