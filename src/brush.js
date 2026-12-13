import * as T from 'three'

// Held objects use a separate depth buffer so the brush never clips through the scenery.
export function makeBrush() {
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(54,1,.01,4)
  const hand=new T.Group()
  const key=new T.DirectionalLight('#fff1db',2.52)
  key.position.set(-2,3,1)
  scene.add(hand,key,new T.HemisphereLight('#fff8e4','#af997f',1.72))
  const ivory='#fffaf6',wood='#874327',copper='#f3bb6a'
  function put(g,c,group=hand,metal=0) {
    const m=new T.Mesh(g,new T.MeshStandardMaterial({color:c,roughness:.37,metalness:metal}))
    group.add(m)
    return m
  }
  function ball(c,x,y,z,w,h,d,parent=hand) {
    const m=put(new T.SphereGeometry(1,24,16),c,parent)
    m.scale.set(w,h,d)
    m.position.set(x,y,z)
    return m
  }
  const brush=new T.Group()
  hand.add(brush)
  brush.position.set(.196,-.226,-.564)
  brush.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),new T.Vector3(-.328,.304,-.901).normalize())
  function section(c,a,b,r1,r2,metal) {
    const m=put(new T.CylinderGeometry(r2,r1,b-a,24),c,brush,metal)
    m.position.y=(a+b)/2
    return m
  }
  section(wood,-.257,.328,.0175,.0094)
  section(copper,-.253,-.219,.0179,.0174,.36)
  const paints=['#da2e57','#ff9d1c','#fddc53','#45cc98','#2487ca','#85266e']
  for(let i=0;i<38;i++) {
    const y=.066+i*.0071, a=i*2.39
    const radius=.013-i*.000095
    ball(paints[i%6],Math.sin(a)*radius,y,Math.cos(a)*radius,.005,.009+(i%3)*.008,.005,brush)
  }
  section(copper,.315,.394,.012,.017,.24)
  for(const y of [.318,.327,.377,.392]) section('#f6d29a',y,y+.004,.017,.017,.35)
  ball('#ce8851',0,.418,0,.017,.041,.016,brush)
  const paint=ball('#4bd9b5',0,.442,0,.016,.025,.015,brush)
  section('#161c25',-.12,-.051,.019,.018)
  ball(ivory,.239,-.246,-.534,.081,.084,.093)
  const arm=put(new T.CapsuleGeometry(.071,.354,9,24),ivory)
  arm.rotation.set(-1.06,0,.91)
  arm.position.set(.374,-.332,-.438)
  const palette=new T.Group()
  hand.add(palette)
  palette.position.set(.478,-.297,-.601)
  palette.rotation.set(.34,-.4,-.23)
  ball('#513326',0,-.013,0,.216,.018,.157,palette)
  ball('#c4824b',0,0,0,.218,.019,.158,palette)
  for(let i=0;i<6;i++) {
    const a=2.8+i*.46
    ball(paints[i],Math.cos(a)*.164,.018,Math.sin(a)*.108,.033,.011,.029,palette)
  }
  const smear=ball('#49dca4',-.064,.018,-.015,.071,.013,.043,palette)
  return (gl,aspect,t,speed,color)=>{
    if(aspect!==camera.aspect) {
      camera.aspect=aspect
      camera.updateProjectionMatrix()
      hand.scale.x=Math.min(1,aspect/.99)
    }
    hand.position.y=Math.sin(t*2.7)*.003+Math.cos(t*10.4)*speed*.011
    hand.rotation.z=Math.sin(t*5.2)*speed*.03-.018
    hand.rotation.y=aspect>1.82?-.06:0
    smear.material.color.set(color)
    paint.material.color.set(color)
    gl.autoClear=false
    gl.clearDepth()
    gl.render(scene,camera)
    gl.autoClear=true
  }
}
