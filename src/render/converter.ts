import { createMeshConverter } from '@core/assets/mesh-converter.js';
import wasmUrl from 'assimpjs/dist/assimpjs.wasm?url';

export const converter = createMeshConverter({
  locateFile: (name: string) => (name.endsWith('.wasm') ? wasmUrl : name),
});
