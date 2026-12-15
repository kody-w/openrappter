/**
 * Whether a model actually answered recently. Health and the menu bar's hungry mood read this,
 * so it reports what happened, not whether a sign-in callback happens to be registered.
 */
let state: boolean | null = null;

export function markModel(ok: boolean): void {
  state = ok;
}

/** true = last attempt reached a model, false = it could not, null = not known yet. */
export function modelState(): boolean | null {
  return state;
}
