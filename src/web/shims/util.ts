export function promisify<A extends unknown[], R>(fn: (...args: [...A, (error: Error | null, value: R) => void]) => void) {
  return (...args: A) => new Promise<R>((resolve, reject) => fn(...args, (error, value) => error ? reject(error) : resolve(value)));
}
