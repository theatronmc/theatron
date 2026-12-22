export enum Role {
  OWNER = "OWNER",
  ADMIN = "ADMIN",
  MEMBER = "MEMBER",
}

export const ROLE_RANK: Record<Role, number> = {
  [Role.OWNER]: 30,
  [Role.ADMIN]: 20,
  [Role.MEMBER]: 10,
};
