/** Validation stops the batch; database and corruption errors abort the transaction. */
export class CommitRefusal extends Error {}
