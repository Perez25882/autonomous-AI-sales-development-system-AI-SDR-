/** A failure that will not be fixed by trying again. The message is shown to the owner. */
export class PermanentError extends Error {}

/** Something the owner asked for that the rules do not allow. The message is shown as is. */
export class UserError extends Error {}
