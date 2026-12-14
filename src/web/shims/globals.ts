// path-browserify asks process.cwd() for relative paths; the checkout's paths are absolute, rooted at '/'.
const scope = globalThis as unknown as { process?: { env: Record<string, string>; cwd(): string } };
scope.process ??= { env: {}, cwd: () => '/' };
export {};
