import { $ } from './ui.js'
import { clamp } from './rules.js'

const hex=rgb=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
function hsv(h,s,v) {
  return hex([5,3,1].map(n=>{
    const k=(n+h/60)%6
    return 255*v*(1-s*clamp(Math.min(k,4-k),0,1))
  }))
}

export function paintOptions(game) {
  const {x,y}=game.mine.finish
  const slider=(name,label,min,max,value,step=1)=>`<label>${label}<input type="range" id="${name}" min="${min}" max="${max}" step="${step}" value="${value}"><output>${value}</output></label>`
  return `<div class="mix-panel">
    <div class="mix-top">
      <div id="wheel" title="Hue and saturation"><i></i></div>
      <div class="values">
        <label class="picker" title="Custom color"><input id="custom-color" type="color" value="${game.color}" aria-label="Custom paint color"></label>
        <input aria-label="Hex color" type="text" maxlength="7" id="hex" autocomplete="off" spellcheck="false">
        ${slider('brightness','Value',0,100,100)}
      </div>
    </div>
    <div class="channels">${['R','G','B'].map(c=>slider('mix-'+c,c,0,255,255)).join('')}</div>
    <div class="finish">${slider('metal','Metallic',0,1,x,.01)}${slider('rough','Roughness',0,1,y,.01)}</div>
  </div>`
}

export function connectMixer(game) {
  const wheel=$('#wheel'),v=$('#brightness'),field=$('#hex')
  const sliders=['R','G','B'].map(c=>$('#mix-'+c))
  let hue=0,sat=0,value=1
  const display=(input,n)=>{
    input.value=n
    input.nextElementSibling.value=input.value
  }
  function update(fromWheel=false) {
    const rgb=game.color.slice(1).match(/../g).map(h=>parseInt(h,16))
    if(!fromWheel) {
      const [r,g,b]=rgb,max=Math.max(...rgb),d=max-Math.min(...rgb)
      if(d) hue=((max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d)*60+360)%360
      sat=max?d/max:0
      value=max/255
    }
    const a=hue*Math.PI/180
    wheel.style.setProperty('--dark',1-value)
    wheel.firstChild.style.left=(50+sat*50*Math.cos(a))+'%'
    wheel.firstChild.style.top=(50+sat*50*Math.sin(a))+'%'
    if(document.activeElement!==field) field.value=game.color.toUpperCase()
    sliders.forEach((s,i)=>display(s,rgb[i]))
    display(v,Math.round(value*100))
  }
  const pick=e=>{
    const r=wheel.getBoundingClientRect()
    const x=(e.clientX-r.left)*2/r.width-1,y=(e.clientY-r.top)*2/r.height-1
    hue=(Math.atan2(y,x)*180/Math.PI+360)%360
    sat=Math.min(1,Math.hypot(x,y))
    game.choose(hsv(hue,sat,value),true)
  }
  wheel.onpointerdown=e=>{
    wheel.setPointerCapture(e.pointerId)
    pick(e)
    wheel.onpointermove=pick
  }
  wheel.onlostpointercapture=()=>{wheel.onpointermove=null}
  v.oninput=()=>{value=Number(v.value)/100; game.choose(hsv(hue,sat,value),true)}
  for(const s of sliders) s.oninput=()=>game.choose(hex(sliders.map(n=>Number(n.value))))
  field.oninput=()=>{
    if(/^#?[0-9a-f]{6}$/i.test(field.value)) game.choose('#'+field.value.slice(-6).toLowerCase())
  }
  field.onblur=()=>{field.value=game.color.toUpperCase()}
  field.onfocus=()=>field.select()
  for(const input of [$('#metal'),$('#rough')]) input.oninput=()=>{
    game.mine.finish.set(Number($('#metal').value),Number($('#rough').value))
    display(input,input.value)
    game.dirty=true
  }
  update()
  return update
}
