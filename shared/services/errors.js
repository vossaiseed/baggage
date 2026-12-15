/** Domain error with a machine-readable `code` (screens show `message`). */
export class ServiceError extends Error {
  /**
   * @param {string} code @param {string} message
   * @param {{ persist?: boolean }} [opts] `persist`: the service changed state on purpose before refusing (an alert, an
   *   attempt counter), so the screen must save it even though the action failed.
   */
  constructor(code, message, opts = {}) { super(message); this.name = 'ServiceError'; this.code = code; if (opts.persist) this.persist = true; }
}
