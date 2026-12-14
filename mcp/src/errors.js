// Errors whose message is written for the student. Anything else is reported without its details.
export class UserError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export const signInRequired = (why = 'You are not signed in to SPeCTRUM.') =>
  new UserError('SIGN_IN_REQUIRED', why + ' Use the sign_in tool, or run the UmSpec "login" command in a terminal.');
