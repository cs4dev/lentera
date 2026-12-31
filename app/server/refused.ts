/** A rule said no. The message is safe to show to the person who asked. */
export class Refused extends Error {
  constructor(
    readonly code: 'not_found' | 'invalid' | 'conflict' | 'places' | 'locked' | 'limit' | 'paused' | 'unavailable',
    message: string,
  ) {
    super(message)
    this.name = 'Refused'
  }
}
