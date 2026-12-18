// Typed errors the profile store raises. A caller tells a missing profile from
// a missing group and from an unexpected failure.

export class ProfileNotFoundError extends Error {
  constructor(public readonly profileId: string) {
    super(`no profile with id ${profileId}`);
    this.name = "ProfileNotFoundError";
  }
}

export class GroupNotFoundError extends Error {
  constructor(public readonly groupId: string) {
    super(`no group with id ${groupId}`);
    this.name = "GroupNotFoundError";
  }
}

// A refused tag or status change (organisation spec 2.3, 2.4). code is the
// stable error code of the spec and httpStatus the status the core answers.
export class OrganisationError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly httpStatus: 404 | 409 | 422,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class TagNotFoundError extends OrganisationError {
  constructor(public readonly tagId: string) {
    super(`no tag with id ${tagId}`, "tag_not_found", 404);
  }
}

export class TagExistsError extends OrganisationError {
  constructor(public readonly tagName: string) {
    super(`a tag named ${tagName} exists`, "tag_exists", 409);
  }
}

export class UnknownTagError extends OrganisationError {
  constructor(public readonly tagIds: string[]) {
    super(`no tag with id ${tagIds.join(", ")}`, "unknown_tag", 422);
  }
}

export class TooManyTagsError extends OrganisationError {
  constructor(
    public readonly profileId: string,
    public readonly limit: number,
  ) {
    super(`profile ${profileId} would hold more than ${limit} tags`, "too_many_tags", 422);
  }
}

export class InvalidTagError extends OrganisationError {
  constructor(message: string) {
    super(message, "invalid_tag", 422);
  }
}

export class StatusNotFoundError extends OrganisationError {
  constructor(public readonly statusId: string) {
    super(`no status with id ${statusId}`, "status_not_found", 404);
  }
}

export class StatusExistsError extends OrganisationError {
  constructor(public readonly statusName: string) {
    super(`a status named ${statusName} exists`, "status_exists", 409);
  }
}

export class UnknownStatusError extends OrganisationError {
  constructor(public readonly statusId: string) {
    super(`no status with id ${statusId}`, "unknown_status", 422);
  }
}

export class StatusInUseError extends OrganisationError {
  constructor(
    public readonly statusId: string,
    public readonly count: number,
  ) {
    super(`${count} profiles hold status ${statusId}; name a status to move them to`, "status_in_use", 409);
  }
}

export class LastStatusError extends OrganisationError {
  constructor(public readonly statusId: string) {
    super(`status ${statusId} is the last status; the list keeps at least one`, "last_status", 409);
  }
}

export class OrderMismatchError extends OrganisationError {
  constructor() {
    super("the order must name every current status id once", "order_mismatch", 422);
  }
}

export class InvalidStatusError extends OrganisationError {
  constructor(message: string) {
    super(message, "invalid_status", 422);
  }
}

// A refused group rename (group-rename spec 2.2): group_name_required or group_name_too_long.
export class InvalidGroupNameError extends OrganisationError {
  constructor(message: string, code: "group_name_required" | "group_name_too_long") {
    super(message, code, 422);
  }
}

export class GroupNameTakenError extends OrganisationError {
  constructor(public readonly groupName: string) {
    super(`a group named ${groupName} exists`, "group_name_taken", 409);
  }
}
