export const settings={mute:false,music:35,effects:72,sensitivity:1,quality:'auto',...JSON.parse(localStorage.getItem('hue-settings')||'{}')}
let ctx,master,music,fx
export function applySound() {
  localStorage.setItem('hue-settings',JSON.stringify(settings))
  if(!ctx) return
  master.gain.setTargetAtTime(settings.mute?0:.45,ctx.currentTime,.015)
  music.gain.setTargetAtTime(settings.music*.004,ctx.currentTime,.015)
  fx.gain.setTargetAtTime(settings.effects*.009,ctx.currentTime,.015)
}
function note(out,hz,len,vol,delay=0,kind='sine',end=hz) {
  const osc=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime+delay
  osc.type=kind
  osc.frequency.setValueAtTime(hz,t)
  osc.frequency.exponentialRampToValueAtTime(end,t+len)
  gain.gain.setValueAtTime(.0001,t)
  gain.gain.exponentialRampToValueAtTime(vol,t+.008)
  gain.gain.exponentialRampToValueAtTime(.0001,t+len)
  osc.connect(gain).connect(out)
  osc.start(t)
  osc.stop(t+len+.01)
}
export function audioOn() {
  if(ctx) { if(ctx.state==='suspended') ctx.resume(); return }
  if(!window.AudioContext) return
  ctx=new AudioContext()
  master=ctx.createGain()
  master.connect(ctx.destination)
  music=ctx.createGain()
  fx=ctx.createGain()
  music.connect(master)
  fx.connect(master)
  applySound()
  // An original syncopated marimba loop with a soft plucked bass.
  const riff=[0,7,9,0,12,0,9,7, 4,0,2,4,0,0,0,0, 0,7,9,0,14,12,0,9, 7,0,4,0,0,0,0,0,
              0,4,7,0,9,0,7,4, 2,0,4,0,0,2,0,-3, 0,2,4,0,7,4,0,2, -3,0,0,0,0,0,0,0]
  let i=0
  setInterval(()=>{
    if(document.hidden || settings.mute || !settings.music || ctx.state!=='running') return
    const f=329.63*2**(riff[i]/12)
    if(i%4===0) note(music,[82.41,69.30,110,123.47,82.41,69.30,110,123.47][Math.floor(i/8)],.58,.48)
    if(riff[i] || i%16===0) { note(music,f,.49,.28); note(music,f*3,.11,.041) }
    if(i%4===2) note(music,220,.093,.13,0,'triangle',90)
    i=(i+1)%riff.length
  },223)
}
const cues={click:[510,745],enter:[430,570,860],tick:[810],ready:[490,622,740],found:[660,831,988,1318],miss:[265,195],
  chirp:[1100,1450,1250],win:[523,660,784,1046,1318],end:[587,493,392,293],ping:[920,690,920],copy:[392,587,784]}
export function sound(key) {
  if(!ctx || settings.mute) return
  if(key==='snap') { note(fx,630,.09,.43,0,'triangle',94); note(fx,380,.1,.31,.061,'square',80); return }
  if(key==='jump') { note(fx,235,.26,.38,0,'sine',695); return }
  if(key==='step') { note(fx,134,.13,.14,0,'triangle',57); return }
  const short=key==='click' || key==='copy'
  cues[key]?.forEach((f,i)=>note(fx,f,short?.13:.32,short?.24:.42,i*(short?.042:.084),'sine',f*1.04))
}
