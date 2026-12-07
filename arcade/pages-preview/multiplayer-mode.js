import {joypad} from "./controls.js";
const wait=(duration)=>new Promise(resolve=>setTimeout(resolve,duration));
const pixel=(frame,x,y)=>{
  const i=4*(160*y+x);
  return (frame[i]<<16)|(frame[i+1]<<8)|frame[i+2];
};
function count(frame,color,left,top,right,bottom) {
  let hits=0;
  const matches=typeof color==="function"?color:(value)=>value===color;
  for(let y=top;y<bottom;y++){
    for(let x=left;x<right;x++) if(matches(pixel(frame,x,y))) hits++;
  }
  return hits;
}
const red=(value)=>(value>>16)>160 && ((value>>8)&255)<125 && (value&255)<75;
const gold=(value)=>(value>>16)>190 && ((value>>8)&255)>105 && (value&255)<95;
export async function openMultiplayerMode({game,player,frame,frameNumber,press,signal}) {
  async function until(test,description,timeout=16000){
    const deadline=performance.now()+timeout;
    while(performance.now()<deadline){
      signal?.throwIfAborted();
      const screen=frame();
      if(screen?.length===92160 && await test(screen))return;
      await wait(85);
    }
    throw new Error(description);
  }
  async function tap(key,duration=160){
    signal?.throwIfAborted();
    press(joypad[key],true);
    try{await wait(duration);}
    finally{press(joypad[key],false);}
    await wait(175);
  }
  await until(()=>true,"The cartridge did not produce a frame.");
  if (game==="pacman") {
    const known={
      title:"bfa5c73b7cdfe8636fedb7de53016fbebe712c752ebd6b87f4052bef91bbeda6",
      selected:"8daaf23623c03f5d156b1f83b501b565d0321f043cff687633230ad643e68b1b"
    };
    async function hash(frame) {
      return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",frame)),(b)=>b.toString(16).padStart(2,"0")).join("");
    }
    const setup=(screen)=>pixel(screen,75,69)===0x346856 &&
      pixel(screen,5,10)===0x346856 && count(screen,0x346856,0,10,160,140)>1400;
    const maze=(screen)=>pixel(screen,109,10)===0x346856 &&
      pixel(screen,112,10)===0x88c070 && pixel(screen,115,100)===0x88c070;
    const menu=async(screen)=>[known.title,known.selected].includes(await hash(screen));

    for(let attempt=0;attempt<3&&!setup(frame())&&!maze(frame());attempt++){
      await until(async(screen)=>setup(screen)||maze(screen)||await menu(screen),"Pac-Man title screen did not load.");
      if(await hash(frame())===known.title) await tap("down");
      await until(async(screen)=>setup(screen)||maze(screen)||await hash(screen)===known.selected,"Could not select Pac-Man’s two-player mode.");
      if(player===2) await wait(490);
      if(await hash(frame())===known.selected) await tap("start");
      try {await until(screen=>setup(screen)||maze(screen),"Waiting for the second cartridge.",3400);}
      catch {await wait(250);}
    }
    if(!setup(frame())&&!maze(frame())) throw new Error("Pac-Man’s two-player setup did not open.");
    if(player===2) await wait(580);
    if(setup(frame())) await tap("start");
    await until(maze,"Pac-Man did not enter the two-player maze.");
  } else if(game==="deluxe") {
    const menu=(frame)=>pixel(frame,1,1)===0xa400f6 && pixel(frame,7,7)===0x290052;
    const title=(frame)=>pixel(frame,1,1)===0x629cff && count(frame,0x629cff,5,0,145,12)>1300 && count(frame,0x313141,0,130,160,144)>150;
    const selected=(frame)=>menu(frame)&&count(frame,red,39,48,120,64)>50;
    const course=(frame)=>pixel(frame,1,1)===0 &&
      count(frame,red,58,37,104,68)>20 &&
      count(frame,gold,10,78,150,110)>90 &&
      count(frame,red,3,122,155,142)>550;
    await until((screen)=>title(screen)||menu(screen)||course(screen),"Mario Deluxe title screen did not load.");
    for(let attempt=0;attempt<6&&!menu(frame())&&!course(frame());attempt++){
      if(title(frame())) await tap("start");
      try{await until(screen=>menu(screen)||course(screen),"Waiting for the title screen.",1800);}
      catch {await wait(180);}
    }
    if(!menu(frame())&&!course(frame())) throw new Error("Mario Deluxe’s game menu did not open.");
    if(menu(frame())&&!selected(frame())) {
      await tap("down");
      if(menu(frame())&&!selected(frame())) await tap("down");
    }
    await until((screen)=>selected(screen)||course(screen),"Could not verify the VS Game selection.");
    for(let attempt=0;attempt<3&&!course(frame());attempt++) {
      await until((screen)=>selected(screen)||course(screen),"Mario Deluxe left the VS Game menu.",4800);
      if(player===2) await wait(520);
      if(selected(frame())) await tap("a");
      try {await until(course,"The second cartridge has not linked yet.",3100);}
      catch {await wait(250);}
    }
    if(!course(frame())) throw new Error("Mario Deluxe’s VS course selection did not open.");
  } else if(game==="tetris-dx") {
    const title=(screen)=>pixel(screen,9,9)===0x0000ac&&pixel(screen,85,20)===0xffd500;
    const profile=(screen)=>pixel(screen,9,9)===0xb4008b&&pixel(screen,10,70)===0x00ffac;
    const keyboard=(screen)=>profile(screen)&&pixel(screen,44,106)===0xffbd00;
    const linked=(screen)=>pixel(screen,20,132)===0x62ffff&&pixel(screen,80,136)===0x62ffff;
    const versus=(screen)=>pixel(screen,85,20)===0x00e694&&pixel(screen,10,70)===0x00e694;

    // A fresh cartridge starts on ENTRY. Create a temporary profile in each linked core.
    await until(screen=>title(screen)&&pixel(screen,44,114)===0,"Tetris DX’s profile entry did not appear.");
    await tap("a");
    await until(profile,"Tetris DX’s profile menu did not open.");
    await tap("a");
    await until(keyboard,"Tetris DX’s name entry did not open.");
    if(player===2)await tap("right");
    await tap("a");
    await tap("start");
    await until(screen=>profile(screen)&&!keyboard(screen),"Tetris DX did not save the match profile.");
    await tap("a");
    await until(title,"Tetris DX did not return to the title screen.");
    await tap("down");
    const linkSelected=(screen)=>title(screen)&&pixel(screen,44,106)===0;
    await until(screen=>linkSelected(screen)||linked(screen)||versus(screen),"Tetris DX’s 2PLAYER option did not open.");
    // The original cartridges can miss the link when both confirm on the same frame.
    if(player===2)await wait(135);
    if(linkSelected(frame()))await tap("a",player===1?240:105);
    await until(screen=>linked(screen)||versus(screen),"Tetris DX could not link both cartridges. Try a new invite.");
    // The selection screen renders before profile exchange finishes. Use cartridge
    // frames so both players have time to settle even if the tab renders slowly.
    const confirmFrame=frameNumber()+(player===1?120:138);
    await until(screen=>versus(screen)||frameNumber()>=confirmFrame,"Tetris DX's profile exchange stalled.");
    if(linked(frame()))await tap("a",110);
    await until(versus,"Tetris DX’s VS menu did not open.");
  } else {
    throw new Error("This cartridge has no supported multiplayer mode.");
  }
}
