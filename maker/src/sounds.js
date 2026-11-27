(() => {
 const toggle = document.getElementById('sound-toggle');
 if (!toggle) return;
 const effects = {
  tab: [[523,0,.055],[784,.042,.082]],
  equip: [[587,0,.08],[880,.055,.13]],
  step: [[659,0,.06]],
  blocked: [[277,0,.08],[207,.07,.12]],
  shuffle: [[392,0,.075],[523,.065,.08],[659,.12,.09],[880,.18,.16]],
  confirm: [[523,0,.12],[659,.065,.12],[1047,.13,.17]],
 };
 let enabled = true;
 let context;
 try { enabled = localStorage.getItem('nubbies-sound') !== 'off'; } catch {}
 function refresh() {
  toggle.title = enabled ? 'Mute sound' : 'Unmute sound';
  toggle.setAttribute('aria-pressed',String(enabled));
 }
 function play(effect) {
  if (!enabled) return;
  try {
   const Audio = window.AudioContext ?? window.webkitAudioContext;
   if (!Audio) return;
   context ??= new Audio();
   if (context.state === 'suspended') context.resume().catch(()=>{});
   const now=context.currentTime;
   for (const [frequency,delay,duration] of effects[effect]) {
    const tone=context.createOscillator();
    const volume=context.createGain();
    tone.type=effect==='blocked' ? 'sine' : 'triangle';
    tone.frequency.value=frequency;
    volume.gain.setValueAtTime(0,now+delay);
    volume.gain.linearRampToValueAtTime(.042,now+delay+.012);
    volume.gain.exponentialRampToValueAtTime(.001,now+delay+duration);
    tone.connect(volume).connect(context.destination);
    tone.start(now+delay);
    tone.stop(now+delay+duration+.01);
   }
  } catch {}
 }
 refresh();
 toggle.addEventListener('click',()=>{
  enabled=!enabled;
  try { localStorage.setItem('nubbies-sound',enabled?'on':'off'); } catch {}
  refresh();
  play('tab');
 });
 document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button || button.disabled || button===toggle) return;
  if (button.matches('[aria-disabled=true]')) play('blocked');
  else if (button.matches('.trait-option')) play('equip');
  else if (button.matches('[data-family], [role=tab], #subgroups button')) play('tab');
  else if (button.id==='shuffle') play('shuffle');
  else if (button.matches('#save, #edition-go, #copy-look, #donation-address')) play('confirm');
  else if (button.matches('#trait-prev, #trait-next, #reset')) play('step');
 },{capture:true});
})();
