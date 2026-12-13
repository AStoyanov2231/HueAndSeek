import {
  CirclePlus, LogIn, Crosshair, Settings, Volume2, VolumeX, Maximize, Minimize,
  CircleQuestionMark, Pencil, ArrowLeft, ArrowRight, UsersRound, X, Check, ChevronLeft,
  ChevronRight, Copy, Crown, Camera, Box, RotateCw, RotateCcw, Play, PersonStanding,
  Footprints, Eye, ArrowRightLeft, Trophy, Radio, Bird, MoveUp, Plus,
  ZoomIn, RefreshCw, Menu, Compass, Navigation, Hourglass, Magnet, MessageCircle,
  Send, LayoutGrid, Minus, ScanEye
} from 'lucide'
import { colors } from './rules.js'
const icons={
  CirclePlus,LogIn,Crosshair,Settings,Volume2,VolumeX,Maximize,Minimize,
  CircleQuestionMark,Pencil,ArrowLeft,ArrowRight,UsersRound,X,Check,ChevronLeft,
  ChevronRight,Copy,Crown,Camera,Box,RotateCw,RotateCcw,Play,PersonStanding,
  Footprints,Eye,ArrowRightLeft,Trophy,Radio,Bird,MoveUp,Plus,
  ZoomIn,RefreshCw,Menu,Compass,Navigation,Hourglass,Magnet,MessageCircle,
  Send,LayoutGrid,Minus,ScanEye
}
export function icon(name) {
  const data=icons[name]
  const elements=data.map(([tag,attr])=>'<'+tag+' '+Object.entries(attr).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>')
  return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round">'+elements.join('')+'</svg>'
}
export const $=s=>document.querySelector(s)
export const ui=$('#ui'), modal=$('#modal')
export function fullscreenButton(menu=false) {
  if(!document.fullscreenEnabled) return ''
  const symbol=document.fullscreenElement?'Minimize':'Maximize'
  if(!menu) return panelButton('full',symbol,'Toggle fullscreen')
  return `<button class="chunk" data-act="full">${icon(symbol)}${document.fullscreenElement?'Exit fullscreen':'Fullscreen'}</button>`
}
export const panelButton=(act,symbol,label,cls='')=>'<button type="button" class="round '+cls+'" data-act="'+act+'" aria-label="'+label+'" title="'+label+'">'+icon(symbol)+'</button>'
export const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function avatar(tint) {
  return `<svg viewBox="0 0 64 64" class="avatar" aria-hidden="true">
    <g stroke="#0a2141" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round">
      <path d="M56 40C64 26 58 16 53 6Q51 2 44 12Q37 4 33 16L22 23C2 25 1 43 12 50L13 57Q42 63 56 40Z" fill="${colors[tint]}"/>
      <path d="M8 42Q28 52 45 37Q37 55 18 51Z" fill="#ff6374"/>
      <circle cx="30" cy="27" r="13" fill="#fff9dc"/>
    </g>
    <ellipse cx="25" cy="27" rx="6" ry="9" fill="#0a2141"/>
    <circle cx="27" cy="23" r="2.6" fill="white"/>
    <path d="M51 8Q57 16 55 23Q53 28 51 24V20Q49 17 47 20Q44 21 43 17Z" fill="#05cde5"/>
    <circle cx="50" cy="31" r="3" fill="#122245" opacity=".22"/>
  </svg>`
}
let toastTimer
export function notify(message,time=2500) {
  const el=$('#toast')
  clearTimeout(toastTimer)
  el.textContent=message
  el.classList.add('show')
  toastTimer=setTimeout(()=>el.classList.remove('show'),time)
}
export function dialog(title,content,cls='') {
  modal.className=cls
  modal.innerHTML=`<header><h2>${title}</h2>${panelButton('close','X','Close')}</header>${content}`
  if(!modal.open) modal.showModal()
}
