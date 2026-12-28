/** The model's service takes no more questions for a while. */
export class ModelClosedError extends Error {
  constructor(readonly until: number) {
    super(`The AI service takes no more questions from this account until ${new Date(until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`);
    this.name = 'ModelClosedError';
  }
}
