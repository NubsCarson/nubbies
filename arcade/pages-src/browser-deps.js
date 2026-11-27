import {Buffer} from "buffer/";
const process={env:{IQ_TX_PROFILE:"legacy",NODE_ENV:"production"},browser:true,nextTick:queueMicrotask};
const global=globalThis;
globalThis.Buffer??=Buffer;
globalThis.process??=process;
export {Buffer,process,global};
