export async function openMatchAudio(){
  const rate=44100;
  const context=new AudioContext({sampleRate:rate});
  const speakers=context.createGain();
  const guest=context.createMediaStreamDestination();
  const playheads=[0,0];
  const dial=document.getElementById("volume-dial");
  speakers.gain.value=Number(dial.dataset.volume??.5);
  speakers.connect(context.destination);
  const meter=context.createAnalyser();
  meter.fftSize=256;
  speakers.connect(meter);
  const volume=event=>{speakers.gain.value=event.detail;};
  dial.addEventListener("arcadevolume",volume);
  await context.resume();
  return {
    track:guest.stream.getAudioTracks()[0],
    samples(player,buffer){
      if(!buffer||context.state!=="running")return;
      const interleaved=new Float32Array(buffer);
      if(interleaved.length<2)return;
      const audio=context.createBuffer(2,Math.floor(interleaved.length/2),rate);
      for(let ch=0;ch<2;ch++){
        const output=audio.getChannelData(ch);
        for(let i=0;i<output.length;i++)output[i]=interleaved[2*i+ch];
      }
      const now=context.currentTime;
      if(playheads[player]<now||playheads[player]>now+.15)playheads[player]=now+.025;
      const source=context.createBufferSource();
      source.buffer=audio;
      source.connect(player===0?speakers:guest);
      source.start(playheads[player]);
      playheads[player]+=audio.duration;
    },
    audioLevel(){
      const samples=new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(samples);
      return Math.max(...samples.map(Math.abs));
    },
    close(){
      dial.removeEventListener("arcadevolume",volume);
      guest.stream.getTracks().forEach(track=>track.stop());
      void context.close();
    }
  };
}
