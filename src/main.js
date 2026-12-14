import { $,ui,modal,icon,avatar,panelButton,fullscreenButton,notify,escape,dialog } from './ui.js'
import { settings,audioOn,sound,applySound } from './sound.js'
import { levels } from './levels.js'
import { colors,defaultRules,modes,limits,maxPlayers,timeText } from './rules.js'
import { Match } from './match.js'
import { Game } from './game.js'

const profile=JSON.parse(localStorage.getItem('hue-player')||'null') || {
  name:['Mango','Papaya','Pixel','Boba','Pickle','Soda','Pudding','Tango'][Math.floor(Math.random()*8)]+Math.floor(10+Math.random()*90),tint:0
}
let invitation=new URLSearchParams(location.search).get('room')?.toUpperCase() || ''
let ticket=JSON.parse(sessionStorage.getItem('snap-room')||'null')
if(invitation && ticket && invitation!==ticket.code) ticket=null
let state,game,solo,ws,online=false,retry=0,practiceMap=defaultRules.map,practiceRole='hide',draftTint=0,backDialog
const session=value=>{
  ticket=value
  if(value) sessionStorage.setItem('snap-room',JSON.stringify(value))
  else sessionStorage.removeItem('snap-room')
}
const urlFor=code=>{
  const url=new URL(location.href)
  url.search=''
  if(code) url.searchParams.set('room',code)
  return url.href
}
const chat=$('#chat')
chat.innerHTML=`
  <button class="chat-open" aria-label="Room chat" title="Room chat (T)" aria-expanded="false">${icon('MessageCircle')}<kbd>T</kbd></button>
  <form hidden>
    <header>Room chat<button type="button" aria-label="Close chat">${icon('X')}</button></header>
    <div role="log"></div>
    <footer><input type="text" aria-label="Message" maxlength="180" placeholder="Say something…" autocomplete="off"><button aria-label="Send message">${icon('Send')}</button></footer>
  </form>`
const log=$('#chat [role=log]'),chatForm=$('#chat form'),chatInput=$('#chat input')
function toggleChat(open) {
  chatForm.hidden=!open
  $('.chat-open').setAttribute('aria-expanded',String(open))
  if(open) {
    game?.release()
    chat.classList.remove('unread')
    chatInput.focus()
    log.scrollTop=log.scrollHeight
  } else { chatInput.blur(); if(!chat.hidden) game?.captureMouse() }
}
$('.chat-open').onclick=()=>toggleChat(chatForm.hidden)
$('#chat header button').onclick=()=>toggleChat(false)
chatForm.onsubmit=e=>{
  e.preventDefault()
  if(!chatInput.value.trim()) return
  send({type:'chat',text:chatInput.value})
  chatInput.value=''
  chatInput.focus()
}
document.addEventListener('keydown',e=>{
  if(chat.hidden || modal.open) return
  if(!chatForm.hidden) {
    e.stopPropagation()
    if(e.key==='Escape') toggleChat(false)
  } else if(e.code==='KeyT' && e.target.tagName!=='INPUT' && !e.metaKey && !e.ctrlKey) {
    e.preventDefault()
    e.stopPropagation()
    toggleChat(true)
  }
})
document.addEventListener('pointerdown',e=>{
  if(!chatForm.hidden && !chat.contains(e.target)) toggleChat(false)
})
function send(data) {
  if(solo) { solo.command(solo.players[0],data,Date.now()); return }
  if(ws?.readyState===WebSocket.OPEN) ws.send(JSON.stringify(data))
  else notify(ticket?'Reconnecting to the room server…':'Rooms are offline. Practice is still available.')
}
function status() {
  const box=$('#status')
  if(box) {
    box.classList.toggle('offline',!online)
    box.textContent=online?'Online':retry?'Rooms offline':'Connecting…'
  }
  document.body.classList.toggle('disconnected',!online && !!state && !solo)
}
function connect() {
  const endpoint=GAME_SERVER || location.origin.replace(/^http/,'ws')+'/play'
  ws=new WebSocket(endpoint)
  ws.onopen=()=>{
    retry=0
    online=true
    status()
    if(ticket) send({type:'resume',...ticket})
  }
  ws.onmessage=e=>{ if(!solo) receive(JSON.parse(e.data)) }
  ws.onclose=()=>{
    online=false
    retry++
    status()
    setTimeout(connect,Math.min(8000,200*2**retry))
  }
}

function receive(m) {
  if(m.type==='chat') {
    const line=document.createElement('p')
    line.innerHTML='<b style="color:'+colors[m.tint]+'">'+escape(m.name)+'</b> '+escape(m.text)
    log.append(line)
    if(log.children.length>32) log.firstChild.remove()
    log.scrollTop=log.scrollHeight
    if(chatForm.hidden) chat.classList.add('unread')
  } else if(m.type==='joined') {
    chat.hidden=false
    // Replace unacknowledged movement after a connection loss with the server snapshot.
    state=null
    session({code:m.code,token:m.token})
    history.replaceState(null,'',urlFor(m.code))
    sound('enter')
    modal.close()
  } else if(m.type==='state') {
    const changed=state?.phase!==m.phase
    const prev=state
    state=m
    state.clockOffset=m.now-Date.now()
    const me=state.players.find(p=>p.id===state.me)
    if(!me) return
    if(changed) {
      backDialog=null
      modal.close()
      document.body.dataset.screen=m.phase==='lobby'?'lobby':m.phase==='results'?'results':'game'
    }
    if(m.phase==='lobby') {
      if(game?.active) game.stop()
      lobby()
    } else if(m.phase==='results') {
      if(!game?.active || !prev) {
        game??=new Game(send,pause)
        game.sync(state,prev)
      }
      game.finish(state)
      results()
      if(changed) sound(m.winner===me.role || m.rules.mode==='echo'?'win':'end')
    } else {
      try {
        game ??= new Game(send,pause)
        game.sync(state,prev)
      } catch(err) {
        console.error(err)
        leave()
        dialog('3D graphics unavailable','<p>Enable WebGL 2 and hardware acceleration in your browser, then reload the game.</p>')
      }
    }
    status()
  } else if(['expired','removed','left'].includes(m.type)) {
    reset()
    if(m.type!=='left') notify(m.type==='expired'?'The room has closed.':'The host removed you from the room.')
  } else if(m.type==='error' || m.type==='notice') {
    const msg=modal.open && modal.querySelector('[role=alert]')
    if(msg) msg.textContent=m.message
    else notify(m.message)
  } else game?.event(m)
}

function startSolo() {
  if(ticket) return notify('Wait for your room to reconnect.')
  modal.close()
  const room=solo=new Match('',true)
  const me=room.add(profile.name,profile.tint,message=>{
    const data=structuredClone(message)
    queueMicrotask(()=>{ if(solo===room) receive(data) })
  },practiceRole)
  room.rules={...defaultRules,map:practiceMap,rounds:1,hide:90,seek:100}
  for(let i=0;i<(practiceRole==='seek'?3:1);i++) room.add(['Pico','Kiwi','Fizz'][i],i+1,null,practiceRole==='seek'?'hide':'seek',true)
  room.start(Date.now())
  room.interval=setInterval(()=>room.tick(Date.now()),50)
  sound('enter')
}
function leave() {
  if(!solo && ws?.readyState===1) send({type:'leave'})
  reset()
}
function reset() {
  modal.close()
  chat.hidden=true
  toggleChat(false)
  chat.classList.remove('unread')
  log.replaceChildren()
  chatInput.value=''
  if(solo) clearInterval(solo.interval)
  solo=null
  session(null)
  state=null
  game?.stop()
  invitation=''
  history.replaceState(null,'',urlFor(''))
  home()
  status()
}

function tools() {
  return `<div class="tools">
    ${panelButton('sound',settings.mute?'VolumeX':'Volume2',settings.mute?'Unmute':'Mute')}
    ${panelButton('settings','Settings','Settings')}
    ${fullscreenButton()}
  </div>`
}
function home() {
  document.body.dataset.screen='home'
  ui.innerHTML=`
    <div class="header">
      <button class="profile" data-act="profile" aria-label="Edit nickname and color">
        <span class="portrait">${avatar(profile.tint)}</span><strong>${escape(profile.name)}</strong>${icon('Pencil')}
      </button>
      ${tools()}
    </div>
    <div class="start">
      <h1><img class="logo" src="title.webp" alt="Hide &amp; Snap" fetchpriority="high" draggable="false"></h1>
      <nav class="menu" aria-label="Play">
        <button class="chunk gold" data-act="create">${icon('CirclePlus')}Create room</button>
        <button class="chunk cyan" data-act="join">${icon('LogIn')}Join room</button>
        <button class="chunk" data-act="practice">${icon('Crosshair')}Practice</button>
      </nav>
    </div>
    <div class="footer">
      <button class="help" data-act="help">${icon('CircleQuestionMark')}How to play</button>
      <span id="status"></span>
    </div>`
  status()
}
function nickname() {
  return `<label class="field">Nickname<input name="nickname" value="${escape(profile.name)}" maxlength="16" spellcheck="false" autocomplete="off" required></label>`
}
function edit() {
  draftTint=profile.tint
  dialog('Your player',`
    <form id="edit" novalidate>
      <div class="profile-edit"><span class="portrait">${avatar(draftTint)}</span>${nickname()}</div>
      <div class="color-row">
        ${colors.map((c,i)=>`<button type="button" class="swatch" style="--color:${c}" data-act="tint:${i}" aria-label="Choose ${['lime','pink','aqua','orange','purple','yellow','blue','peach'][i]}" aria-pressed="${i===draftTint}">${icon('Check')}</button>`).join('')}
      </div>
      <div role="alert"></div><button class="chunk gold">Save</button>
    </form>`)
  $('#edit input').select()
}
function join() {
  dialog('Join room',`
    <form id="join" novalidate>
      ${nickname()}
      <label class="field">Room code<input name="code" placeholder="ABC123" value="${escape(invitation.slice(0,6))}" class="code" maxlength="6" minlength="6" spellcheck="false" autocomplete="off" required></label>
      <div role="alert"></div>
      <button class="chunk cyan">${icon('LogIn')}Join room</button>
    </form>`)
  $('#join [name=code]').focus()
}
function carousel(index,edit,action='map') {
  return `<div class="map">
    <img width="800" height="450" src="${levels[index].id}.webp" alt="${levels[index].name}" draggable="false">
    ${edit?panelButton(action+':-1','ChevronLeft','Previous map')+panelButton(action+':1','ChevronRight','Next map')+
      '<button class="all-maps" data-act="maps">'+icon('LayoutGrid')+'All maps</button>':''}
    <strong>${levels[index].name}</strong>
    <div class="dots">${levels.map((_,i)=>`<i class="${i===index?'on':''}"></i>`).join('')}</div>
  </div>`
}
function chooseMap() {
  const index=state?.rules.map??practiceMap
  if(!state) backDialog=practice
  dialog('Choose a map',`<div class="map-grid">${levels.map(({id,name},i)=>`
    <button data-act="pick-map:${i}" aria-pressed="${i===index}">
      <img src="${id}.webp" alt="">
      <span>${name}</span>${i===index?icon('Check'):''}
    </button>`).join('')}</div>`,'map-chooser')
  $('.map-grid [aria-pressed=true]').scrollIntoView({block:'nearest'})
}
function practice() {
  dialog('Practice',`
    ${carousel(practiceMap,true,'practice-map')}
    <div class="tabs">
    ${['hide','seek'].map(t=>`<button data-act="practice-role:${t}" aria-pressed="${practiceRole===t}">${icon(t==='hide'?'Box':'Camera')}${t==='hide'?'Hide':'Seek'}</button>`).join('')}
    </div>
    <p class="explain">${practiceRole==='seek'?'Find three hidden players. Click each one to take a photo.':'Copy a prop and hide from a roaming bot.'}</p>
    <button class="chunk gold" data-act="solo">${icon('Play')}Start practice</button>`,'practice')
}
function help() {
  dialog('How to play',`
    <div class="guide">
      <article><span>${icon('UsersRound')}</span><div><h3>Pick your team</h3><p>Create a room, copy the invite and share it with friends. Add bots to fill empty spots.</p></div></article>
      <article><span>${icon('Box')}</span><div><h3>Become a prop</h3><p>Aim at an object within 8 m. Click or press <b>F</b> when it glows gold. Red means you need more space or must land first. <b>Q</b> and <b>R</b> rotate, <b>B</b> changes view and <b>X</b> resets your disguise. <b>Enter</b> locks it in. In Prop Hunt, unlock to move and copy again.</p></div></article>
      <article><span>${icon('Magnet')}</span><div><h3>Find a spot</h3><p>Move with <b>WASD</b> and jump with <b>Space</b>. Jump toward a wall or press <b>E</b> to cling. Use <b>WASD</b> to climb and slide. Drop with <b>Shift</b>.</p></div></article>
      <article><span>${icon('Camera')}</span><div><h3>Catch them on camera</h3><p>Move your mouse to look. Aim at a player and click or press <b>F</b>. <b>V</b> frees the cursor. Zoom with the wheel. Press <b>R</b> for a clue. Find everyone before time runs out.</p></div></article>
      <div class="hint">On touchscreens, use the stick to move and swipe to look. Tap a prop to copy it or a suspect to take a photo.</div>
    </div>
    <button class="chunk gold" data-act="close">Got it</button>`,'instructions')
}
function options() {
  dialog('Settings',`
    <div class="options">
    ${[['music','Music',0,100,1],['effects','Sound effects',0,100,1],['sensitivity','Look speed',.25,2.5,.05]].map(([key,title,min,max,step])=>
      `<label>${title}<span id="val-${key}">${settings[key]}</span>
       <input name="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${settings[key]}"></label>`).join('')}
      <div class="quality" role="group" aria-label="Graphics"><b>Graphics</b>
        ${[['low','Fast'],['auto','Balanced'],['high','High']].map(([key,name])=>`<button data-act="quality:${key}" aria-pressed="${settings.quality===key}">${name}</button>`).join('')}
      </div>
    </div>
    <button class="chunk gold" data-act="close">Done</button>`,'settings')
}
function pause() {
  if(!state || modal.open) return
  game.release()
  dialog('Game menu',`
    <div class="pause">
      <button class="chunk gold" data-act="close">${icon('Play')}Resume</button>
      ${fullscreenButton(true)}
      <button class="chunk" data-act="help">${icon('CircleQuestionMark')}How to play</button>
      <button class="chunk" data-act="settings">${icon('Settings')}Settings</button>
      ${!solo && state.me===state.host?'<button class="flat" data-act="stop">End match for everyone</button>':''}
      <button class="flat" data-act="exit">${solo?'Leave practice':'Leave room'}</button>
    </div>`,'game-menu')
}
function confirmLeave(all=false) {
  dialog(all?'End match?':'Leave room?',`<p>${all?'Everyone will return to the lobby and the scores will reset.':'Your place in this match will be lost.'}</p>
    <div class="row"><button class="chunk" data-act="close">Cancel</button><button class="chunk red" data-act="${all?'lobby':'leave'}">${all?'End match':'Leave'}</button></div>`)
}

function playerRow(p) {
  const me=p.id===state.me
  return `<div class="player" data-member="${p.id}">
    <span class="face">${avatar(p.tint)}</span>
    <div class="name"><b>${escape(p.name)}</b>${me?'<small>You</small>':''}</div>
    <span class="crown" title="Host" aria-label="Host">${icon('Crown')}</span>
    ${p.bot?'<span class="bot">Bot</span>':''}
    <small class="offline">Offline</small>
    ${panelButton('move:'+p.id,'ArrowRightLeft','Switch team','bare')}
    ${me?'':panelButton('kick:'+p.id,'X','Remove player','bare')}
  </div>`
}
function team(t) {
  return `<section class="team ${t}">
    <header>
      <h3>${icon(t==='hide'?'Box':'Camera')}<span></span><small></small></h3>
      <button class="add" data-act="bot:${t}">${icon('Plus')}Bot</button>
    </header>
    <div class="members"></div>
    <button class="empty" data-act="switch:${t}"></button>
  </section>`
}
function counter(key,label) {
  return `<div class="counter" role="group" aria-labelledby="label-${key}">
    <span id="label-${key}">${label}</span>
    <div class="stepper">
      <button data-act="step:${key}" value="-1" aria-label="Decrease ${label.toLowerCase()}">${icon('Minus')}</button>
      <output name="${key}"></output>
      <button data-act="step:${key}" value="1" aria-label="Increase ${label.toLowerCase()}">${icon('Plus')}</button>
    </div>
  </div>`
}
function openRoom() {
  const symbols={classic:'Box',switch:'ArrowRightLeft',echo:'Copy',memory:'ScanEye',cup:'Trophy'}
  ui.innerHTML=`
    <div class="header">
      <button class="back" data-act="leave">${icon('ArrowLeft')}Leave</button>
      ${tools()}
    </div>
    <section class="lobby">
      <div class="room-top">
        <h2><img src="title.webp" alt="Hide &amp; Snap">Game room</h2>
        <button class="invite" data-act="invite" title="Copy invite link">
          <span>Room code</span><strong>${state.code}</strong><b>${icon('Copy')}<span>Copy invite</span></b>
        </button>
      </div>
      <div class="room-inner">
        <div class="config">
          ${carousel(state.rules.map,true)}
          <div class="modes" role="group" aria-label="Match mode">
            ${modes.map(m=>`<button data-act="mode:${m.id}">${icon(symbols[m.id])}<span>${m.name}</span></button>`).join('')}
          </div>
          <p id="mode-info"></p>
          <div class="times">
            ${counter('rounds','Rounds')}
            ${counter('hide','Hide time')}
            ${counter('seek','Seek time')}
          </div>
          <button role="switch" class="rotation" data-act="rotate"><i></i> Rotate maps</button>
        </div>
        <div class="players">
          <h3>${icon('UsersRound')}Players <span></span></h3>
          <div class="roster">${team('hide')}${team('seek')}</div>
          <button class="chunk gold" data-act="start">${icon('Play')}Start match</button>
          <div class="waiting">Waiting for the host…</div>
        </div>
      </div>
    </section>`
}
function lobby() {
  const {rules,me,host,players}=state,edit=me===host
  if(!$('.lobby')) openRoom()
  // Keep the controls, game room, scroll containers and player rows mounted across snapshots.
  const mode=modes.find(m=>m.id===rules.mode)
  const echo=mode.id==='echo',cup=mode.id==='cup'
  const map=levels[rules.map]
  const preview=$('.config .map img')
  if(preview.alt!==map.name) {
    preview.src=map.id+'.webp'
    preview.alt=map.name
    $('.config .map strong').textContent=map.name
    $('.config .dots i.on').classList.remove('on')
    $('.config .dots').children[rules.map].classList.add('on')
  }
  for(const b of ui.querySelectorAll('.map button')) b.hidden=!edit
  for(const b of ui.querySelectorAll('.modes button')) {
    b.disabled=!edit
    b.setAttribute('aria-pressed',String(b.dataset.act==='mode:'+mode.id))
  }
  $('#mode-info').textContent=mode.info
  $('#label-rounds').textContent=cup?'Pairs':'Rounds'
  for(const el of ui.querySelectorAll('.stepper output')) {
    const k=el.name,value=rules[k]
    el.value=k==='rounds'?value:timeText(value)
    el.previousElementSibling.disabled=!edit || value===limits[k][0]
    el.nextElementSibling.disabled=!edit || value===limits[k].at(-1)
  }
  $('.rotation').disabled=!edit
  $('.rotation').setAttribute('aria-checked',String(rules.rotate))
  $('.players>h3 span').textContent=players.length+' / '+maxPlayers
  $('.players .chunk').hidden=!edit
  $('.waiting').hidden=edit
  const roster=$('.roster'),scroll=roster.scrollTop,focus=document.activeElement
  for(const row of roster.querySelectorAll('.player')) {
    if(!players.some(p=>p.id===Number(row.dataset.member))) row.remove()
  }
  for(const t of ['hide','seek']) {
    const section=$('.team.'+t),members=section.querySelector('.members')
    const list=players.filter(p=>echo?t==='hide':p.team===t)
    const title=echo?'Everyone':cup?(t==='hide'?'Lime · Hide first':'Berry · Seek first'):(t==='hide'?'Hiders':'Seekers')
    section.hidden=echo && t==='seek'
    section.querySelector('h3 span').textContent=title
    section.querySelector('h3 small').textContent=list.length
    const add=section.querySelector('.add')
    add.hidden=!edit || players.length>=maxPlayers
    add.setAttribute('aria-label','Add bot to '+title)
    const join=section.querySelector('.empty')
    join.textContent='Join '+title.toLowerCase()
    join.hidden=!!list.length
    for(const p of list) {
      let row=roster.querySelector('[data-member="'+p.id+'"]')
      if(!row) {
        members.insertAdjacentHTML('beforeend',playerRow(p))
        row=members.lastElementChild
      } else if(row.parentElement!==members) members.append(row)
      row.classList.toggle('away',!p.online)
      row.querySelector('.offline').hidden=p.online
      row.querySelector('.crown').hidden=p.id!==host
      row.querySelector('[data-act^="move:"]').hidden=echo || (!edit && p.id!==me)
      if(p.id!==me) row.querySelector('[data-act^="kick:"]').hidden=!edit
    }
  }
  if(roster.contains(focus) && document.activeElement!==focus) focus.focus({preventScroll:true})
  roster.scrollTop=scroll
}

function results() {
  const {players,rules,cup,me,host,winner,round,total}=state
  const last=round===total
  const scores=players.slice().sort((a,b)=>b.points-a.points)
  const result=rules.mode==='echo'?(scores[0].points===scores[1]?.points?'It’s a tie!':escape(scores[0].name)+(last?' wins!':' leads!')):winner==='hide'?'Hiders win!':'Seekers win!'
  const champion=rules.mode==='cup'?cup.hide===cup.seek?'It’s a tie!':cup.hide>cup.seek?'Lime wins!':'Berry wins!':null
  ui.innerHTML=`<section class="board">
    <div class="score-card">
      <div class="kicker">${last?'Final scores':'Round '+round+' / '+total} · ${levels[state.stage].name}</div>
      <h2>${last && champion || result}</h2>
      ${rules.mode==='cup'?`<p>Lime ${cup.hide} &nbsp; · &nbsp; Berry ${cup.seek}</p>`:''}
      <div class="rankings">${scores.map((p,i)=>`
        <div class="rank ${p.id===me?'mine':''}">
        <span>${i===0?icon('Trophy'):i+1}</span>${avatar(p.tint)}
        <div class="name"><b>${escape(p.name)}</b>${p.id===me?'<small>You</small>':''}</div>
        <small>${p.role==='seek'?p.tags+' caught':(p.found?'Found':'Escaped')+(p.tags?' · '+p.tags+' caught':'')}</small>
        <span>+${p.roundPoints}</span><b>${p.points}</b></div>`).join('')}</div>
      <div class="actions">
        ${host===me?`<button class="chunk gold" data-act="${last?'start':'next'}">${icon(last?'RefreshCw':'Play')}${last?'Play again':'Next round'}</button>`:''}
        ${solo?'<button class="chunk" data-act="leave">Main menu</button>':host===me?'<button class="chunk" data-act="lobby">Lobby</button>':'<button class="chunk" data-act="leave">Leave</button>'}
      </div>
      ${!last?'<p class="next-time"></p>':host!==me?'<p>Waiting for the host…</p>':''}
    </div>
    <button class="help reveal" data-act="reveal">${icon('Eye')}Show hiding spots</button>
  </section>`
}
async function invite() {
  const url=urlFor(state.code)
  try {
    await navigator.clipboard.writeText(url)
    notify('Invite link copied!')
  } catch {
    dialog('Invite friends','<label class="field">Copy this link<input readonly id="url" value="'+escape(url)+'"></label>')
    $('#url').select()
  }
}
function cycle(current,delta) { return (current+levels.length+delta)%levels.length }
document.addEventListener('pointerdown',audioOn,{once:true})
document.addEventListener('keydown',audioOn,{once:true})
document.addEventListener('click',e=>{
  const button=e.target.closest('button[data-act]')
  if(!button) return
  const [act,arg]=button.dataset.act.split(':')
  sound('click')
  if(modal.classList.contains('game-menu') && modal.open && ['settings','help','stop','exit'].includes(act)) backDialog=pause
  switch(act) {
    case 'close': modal.close(); if(!backDialog) game?.captureMouse(); break
    case 'settings': options(); break
    case 'help': help(); break
    case 'full':
      if(document.fullscreenElement) document.exitFullscreen()
      else document.documentElement.requestFullscreen().catch(()=>notify('Fullscreen is unavailable.'))
      break
    case 'sound':
      settings.mute=!settings.mute
      applySound()
      $('.tools').outerHTML=tools()
      break
    case 'create':
      if(!ticket) send({type:'create',...profile})
      break
    case 'join': join(); break
    case 'profile': edit(); break
    case 'tint':
      draftTint=Number(arg)
      $('.profile-edit .portrait').innerHTML=avatar(draftTint)
      for(const b of modal.querySelectorAll('.swatch')) b.setAttribute('aria-pressed',String(b===button))
      break
    case 'practice': practice(); break
    case 'practice-map': practiceMap=cycle(practiceMap,Number(arg)); practice(); break
    case 'practice-role': practiceRole=arg; practice(); break
    case 'solo': startSolo(); break
    case 'leave': leave(); break
    case 'exit': if(solo) leave(); else confirmLeave(); break
    case 'stop': confirmLeave(true); break
    case 'invite': invite(); break
    case 'maps': chooseMap(); break
    case 'pick-map':
      if(state) send({type:'set',key:'map',value:Number(arg)})
      else practiceMap=Number(arg)
      modal.close()
      break
    case 'quality':
      settings.quality=arg
      for(const b of modal.querySelectorAll('.quality button')) b.setAttribute('aria-pressed',String(b===button))
      if(game?.active) game.resize()
      applySound()
      break
    case 'map': send({type:'adjust',key:'map',delta:Number(arg)}); break
    case 'mode': send({type:'set',key:'mode',value:arg}); break
    case 'step': send({type:'adjust',key:arg,delta:Number(button.value)}); break
    case 'rotate': send({type:'set',key:'rotate',value:!state.rules.rotate}); break
    case 'move': {
      const q=state.players.find(p=>p.id===Number(arg))
      if(q) send({type:'team',id:q.id,team:q.team==='hide'?'seek':'hide'})
      break
    }
    case 'switch': send({type:'team',team:arg}); break
    case 'kick': send({type:'kick',id:Number(arg)}); break
    case 'bot': send({type:'bot',team:arg}); break
    case 'lobby': case 'next': case 'start': send({type:act}); break
    case 'pause': pause(); break
    case 'reveal': {
      const reveal=$('.board').classList.toggle('reveal-on')
      button.innerHTML=icon(reveal?'Trophy':'Eye')+(reveal?'Scores':'Show hiding spots')
      game.reveal(reveal)
      break
    }
    default: game?.action(act,arg)
  }
})
modal.addEventListener('close',()=>{
  if(backDialog) {
    const previous=backDialog
    backDialog=null
    previous()
  }
})
modal.addEventListener('click',e=>{
  if(e.target!==modal) return
  const r=modal.getBoundingClientRect()
  if(e.clientX<r.left || e.clientY<r.top || e.clientX>r.right || e.clientY>r.bottom) modal.close()
})
modal.addEventListener('submit',e=>{
  e.preventDefault()
  const data=new FormData(e.target)
  const name=data.get('nickname').replace(/[\p{C}<>]/gu,'').trim()
  if(!name) { modal.querySelector('[role=alert]').textContent='Enter a nickname.'; return }
  if(e.target.id==='join' && !/^[a-zA-Z0-9]{6}$/.test(data.get('code').trim())) {
    modal.querySelector('[role=alert]').textContent='Enter the six characters on your invite.'
    return
  }
  profile.name=name
  if(e.target.id==='edit') profile.tint=draftTint
  localStorage.setItem('hue-player',JSON.stringify(profile))
  home()
  if(e.target.id==='edit') modal.close()
  else send({type:'join',code:data.get('code').trim().toUpperCase(),...profile})
})
modal.addEventListener('input',e=>{
  const el=e.target
  if(el.name==='code') el.value=el.value.toUpperCase().replace(/[^A-Z0-9]/g,'')
  if(!el.closest('.options')) return
  settings[el.name]=Number(el.value)
  if(el.type==='range') $('#val-'+el.name).textContent=el.value
  applySound()
})
document.addEventListener('fullscreenchange',()=>{
  document.body.classList.remove('cursor-released')
  for(const button of document.querySelectorAll('[data-act="full"]')) {
    button.outerHTML=fullscreenButton(button.classList.contains('chunk'))
  }
})
setInterval(()=>{
  if(!state?.ends || state.phase!=='results') return
  const label=$('.next-time')
  if(label) label.textContent='Next round in '+Math.max(0,Math.ceil((state.ends-state.clockOffset-Date.now())/1000))+'s'
},200)
home()
if(invitation && !ticket) join()
connect()
