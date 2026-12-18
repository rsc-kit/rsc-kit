// Imported first by a test that asserts what a visitor sees in production.
// bun test sets import.meta.env.DEV from 1.5, and a module that reads it at
// load would otherwise show the developer's face.
import.meta.env.DEV = undefined;
