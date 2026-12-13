import interiors from './interiors.json' with {type:'json'}
import { unzlibSync } from 'three/addons/libs/fflate.module.js'

// Facing 0 looks toward +Z. Every solid has the same footprint on the server and in the renderer.
export const levels = [
  { id: 'manor', name: 'Midnight Masquerade', view:[1.2,1.66,10.48, -.6,2.4,-2] },
  { id: 'library', name: 'The Astral Library', view:[-.72,1.73,9.96, .3,2.7,-2.36] },
  { id: 'orangery', name: 'Citrus Conservatory', view:[-1.42,1.7,9.97, .87,2.32,-1.62] },
  { id: 'theatre', name: 'The Velvet Moon', view:[-.43,1.84,8.52, .33,3.16,-5.7] },
  { id: 'station', name: 'Twilight Terminal', view:[1.32,1.76,9.23, -2.803,3.29,-3.62] },
]

export const edge = 21
const maps = new Map()

export function mapFor(index) {
  if (maps.has(index)) return maps.get(index)
  const theme = levels[index]
  const {solids,props:objects,lights,glints,pictures,roofs,grips,rooms=[],doors=[],signs=[]}=interiors[theme.id]
  const props=objects.map(([name,x,y,z,w,h,d,facing,reach],id)=>({name,id,x,y,z,w,h,d,facing,reach}))
  const items=solids.map(([type,x,y,z,w,h,d])=>({
    type,x,y,z,w,h,d,top:y+h,x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2
  }))
  const ceilings=roofs.map(([x,y,z,w,d])=>({x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2,y,top:y+.25}))
  for(const [index,nx,nz,cols,packed] of grips) {
    const bytes=unzlibSync(Uint8Array.from(atob(packed),v=>v.charCodeAt(0)))
    const o=items[index]
    o.faces??={}
    o.faces[nx+2*nz]={cols,rows:bytes.length/cols,depth:new Int8Array(bytes.buffer,bytes.byteOffset,bytes.length)}
  }
  // Most motion tests cover a few centimetres. Index nearby solids once, including room for the largest rotated prop.
  const cells=new Map()
  for(const item of items) {
    for(let i=Math.floor((item.x0-2.6)/3);i<=Math.floor((item.x1+2.6)/3);i++) {
      for(let j=Math.floor((item.z0-2.6)/3);j<=Math.floor((item.z1+2.6)/3);j++) {
        const key=i+32*j
        if(!cells.has(key)) cells.set(key,[])
        cells.get(key).push(item)
      }
    }
  }
  const nearby=(x,z)=>cells.get(Math.floor(x/3)+32*Math.floor(z/3))||[]
  const areas=rooms.map(([name,x,z,w,d])=>({name,x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2}))
  const map={theme,props,items,areas,signs,doors,nearby,spawn:[0,9.2],view:theme.view,lights,glints,pictures,ceilings,obstacles:[...items,...ceilings]}
  maps.set(index,map)
  return map
}
