'use strict';

// An error whose message is safe to show to the caller.
class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const badRequest = (message) => new HttpError(400, 'bad_request', message);
const unauthorized = () => new HttpError(401, 'unauthorized', 'Sign in first');
// Used for "does not exist" and for "exists, but isn't yours". They must look the same.
const notFound = () => new HttpError(404, 'not_found', 'Not found');
const conflict = (message) => new HttpError(409, 'conflict', message);

module.exports = { HttpError, badRequest, unauthorized, notFound, conflict };
