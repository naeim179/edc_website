import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';
const require = createRequire(import.meta.url);
export function load(file, mocks = {}, env = {}, globals = {}) {
  const loadedModule = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(new URL('../' + file, import.meta.url),'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  vm.runInNewContext(code, { module: loadedModule, exports: loadedModule.exports,
    require: name => mocks[name] ?? require(name), process: {env}, URL, URLSearchParams,
    TextEncoder, TextDecoder, Uint8Array, Response, crypto: webcrypto, AbortSignal, console, ...globals });
  return loadedModule.exports;
}
