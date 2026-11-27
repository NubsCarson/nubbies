import {test} from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {fitGarment} from '../proposals/source-first-expansion/fit.mjs';

test('bright garment edge colors saturate without wrapping into green pixels',async()=>{
 const size=1254,raw={width:size,height:size,channels:4},pixels=Buffer.alloc(size*size*4,255),at=(640*size+640)*4;
 pixels.fill(0,at,at+4);
 const sprite=await sharp(pixels,{raw}).png().toBuffer(),template=await sharp({create:{width:size,height:size,channels:4,background:'#ffffff'}}).png().toBuffer();
 const result=await fitGarment(sprite,template,{left:0,top:0,width:size,height:size},[235,191,20]),data=await sharp(result).raw().toBuffer();
 assert.deepEqual([...data.subarray(at,at+4)],[255,247,76,255]);
 assert.equal((await sharp(result).metadata()).width,size);
 const alpha=await sharp(result).extractChannel(3).raw().toBuffer();assert(alpha.every(value=>value===255),'Color correction must preserve fitted alpha');
});
