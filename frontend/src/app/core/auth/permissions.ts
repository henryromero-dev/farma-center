export interface Grant {
  branch_id: string | null;
  roles: { id: string; name: string; permissions: string[] };
}

/** `global` demands a role that is not tied to a branch, mirroring the API. */
export function hasPermission(grants: Grant[], permission: string, branchId: string | null, global = false): boolean {
  return grants.some(
    (grant) =>
      (grant.branch_id === null || (!global && grant.branch_id === branchId)) &&
      (grant.roles.permissions.includes('*') || grant.roles.permissions.includes(permission)),
  );
}
