/**
 * What kind of deployment a server is. Stored as varchar, not a Postgres enum: adding a
 * member then costs no migration. The DTOs validate against `SERVER_TYPES`, so extension
 * stays explicit — same reasoning as the Compliance enums.
 */
export enum ServerType {
  PRIVATE = "PRIVATE",
  SCHOOL = "SCHOOL",
}

export const SERVER_TYPES = Object.values(ServerType);
