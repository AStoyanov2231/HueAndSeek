import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { colors } from './rules.js'

// Only seekers and hiders who have yet to adopt a prop use the walking rig.
export function mannequin(tint,hunter) {
  const root=new T.Group()
  const cream='#fff8e9',ink='#171939',accent=colors[tint]
  function add(shape,color,x,y,z) {
    const mesh=new T.Mesh(shape,new T.MeshStandardMaterial({color,roughness:.48}))
    mesh.position.set(x,y,z)
    root.add(mesh)
    return mesh
  }
  function oval(c,x,y,z,w,h,d) {
    const mesh=add(new T.SphereGeometry(1,20,16),c,x,y,z)
    mesh.scale.set(w,h,d)
    return mesh
  }
  add(new T.CapsuleGeometry(.195,.347,10,26),cream,0,.94,0).scale.z=.8
  oval(ink,0,1.44,.01,.176,.196,.183)
  for(const s of [-1,1]) oval(cream,s*.062,1.47,.178,.017,.031,.013)
  const smile=new T.CatmullRomCurve3([[-.082,-.036,.163],[-.046,-.072,.174],[0,-.076,.177],[.057,-.06,.169],[.084,-.026,.163]].map(([x,y,z])=>new T.Vector3(x,y+1.44,z)))
  add(new T.TubeGeometry(smile,19,.009,7,false),cream,0,0,0)
  add(new T.TorusGeometry(.144,.046,10,28),accent,0,1.212,0).rotation.x=Math.PI/2
  if(hunter) {
    const brass='#d7a353'
    add(new RoundedBoxGeometry(.344,.2,.125,2,.021),brass,0,.941,.245)
    add(new RoundedBoxGeometry(.346,.141,.129,2,.013),'#135450',0,.932,.245)
    add(new RoundedBoxGeometry(.099,.065,.072,2,.012),ink,.054,1.046,.249)
    add(new T.CylinderGeometry(.026,.026,.014,14),'#e33822',-.112,1.046,.251)
    for(const [r,z,c] of [[.088,.327,ink],[.078,.354,brass],[.069,.373,ink],[.054,.377,'#27416e']]) {
      add(new T.CylinderGeometry(r,r,.041,24),c,0,.932,z).rotation.x=Math.PI/2
    }
    oval(cream,-.016,.946,.399,.012,.014,.006)
  }
  const limbs=[]
  for(const s of [-1,1]) {
    const length=hunter?.316:.461
    const arm=add(new T.CapsuleGeometry(.092,length,8,18).translate(0,-length*.5,0),cream,s*.224,1.124,0)
    const leg=add(new T.CapsuleGeometry(.101,.548,8,18).translate(0,-.274,0),cream,s*.104,.651,0)
    limbs.push({arm,leg,s})
  }
  function animate(t,walk,air,crouch,wall) {
    const stride=wall?0:air?.61:Math.sin(t*11.3)*walk
    // Keep the planted foot on the floor as the other leg swings past.
    const angle=stride*(air?.81:.53),sink=air?0:.548*(1-Math.cos(angle))
    root.scale.y=crouch?.65:1
    root.position.y=air?.04:-.48*sink*root.scale.y
    for(const {arm,leg,s} of limbs) {
      if(hunter) arm.rotation.set(-1.005+s*stride*.042,0,-s*.052)
      else arm.rotation.set(s*stride*.77,0,s*(air?1.14:.134))
      leg.rotation.set(-s*angle,0,s*.015)
      const lift=air || wall?0:Math.max(0,s*Math.cos(t*11.3))*walk
      leg.position.y=.651-.52*sink+.097*lift
      arm.position.z=wall?-.05:0
      leg.position.z=wall?-.04:0
    }
  }
  return {root,animate}
}
