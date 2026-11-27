import fs from 'node:fs/promises';
import {compileKitData} from './compile-kit-data.mjs';
export {compileKitData} from './compile-kit-data.mjs';

export async function loadKitCompiler(root){
  const [model,manifest]=await Promise.all(['model.json','manifest.json'].map(async f=>JSON.parse(await fs.readFile(root+'/'+f))));
  return{model,manifest,compile:choices=>compileKitData(model,manifest,choices)};
}

export async function compileKit(root,choices){return(await loadKitCompiler(root)).compile(choices);}
