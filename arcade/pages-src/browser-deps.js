import {Buffer} from "buffer/";
const process={env:{NODE_ENV:"production"},browser:true,nextTick:queueMicrotask};
const global=globalThis;
globalThis.Buffer??=Buffer;
globalThis.process??=process;
export {Buffer,process,global};
