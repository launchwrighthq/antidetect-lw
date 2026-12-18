// PostgreSQL advisory lock keys of the team server. Each key is a fixed bigint
// that no other subsystem on the database uses.
export const TEAM_MIGRATION_LOCK_KEY = "7311020001";
export const TEAM_SCHEDULER_LOCK_KEY = "7311020002";
export const TEAM_SETUP_LOCK_KEY = "7311020003";
