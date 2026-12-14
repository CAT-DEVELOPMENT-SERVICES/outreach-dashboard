// The server is missing configuration (no database URL, for example). Kept in
// its own module so the proxy can recognise it without loading a database driver.
export class ConfigError extends Error {}
