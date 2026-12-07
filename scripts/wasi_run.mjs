// Runs a WASI command-line program (scripts/build_surfaces.py: Basis Universal's encoder) under Node:
//   node wasi_run.mjs program.wasm folder args...   (the program sees only that folder, as its current one)
import { WASI } from 'node:wasi';
import { readFileSync } from 'node:fs';
const [wasmPath, dir, ...args] = process.argv.slice(2);
const wasi = new WASI({ version: 'preview1', args: ['basisu', ...args], preopens: { '.': dir }, returnOnExit: true });
const mod = await WebAssembly.compile(readFileSync(wasmPath));
const inst = await WebAssembly.instantiate(mod, wasi.getImportObject());
process.exitCode = wasi.start(inst);
