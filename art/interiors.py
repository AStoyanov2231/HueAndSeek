"""Generate the interior geometry, collision data and baked light with Blender in background mode."""
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree
import base64,zlib
from math import sin, cos, pi, ceil, sqrt, atan2, radians
from pathlib import Path
from contextlib import contextmanager
import random as rng
import json, sys, time

ROOT=Path(__file__).resolve().parents[1]
TAU=pi*2
# Average bounce colors and albedo tints are independent of the baked light.
SURFACES={
    'walnut':'6b3821', 'panel':'754329', 'parquet':'925438', 'lacquer':'301e1a',
    'ivory':'e3d6c6','plaster':'cfc1ab','velvet':'982d3a','linen':'d2c8bc','leather':'702821',
    'paper':'7b843f','claret':'783234','teal':'235563','marble':'d8c6a9','onyx':'222126','check':'989083',
    'brass':'bc8847','gold':'fac973','silver':'a6a4ad', 'crystal':'ead89d',
    'canvas':'7f6447','rug':'8a3832','silk':'d9cdbe','bottle':'184a27','paint':'a78d72',
    'foliage':'316530','petal':'ff8d8e','light':'ffe4bd','neon':'fffceb','vinyl':'bf886b','glass':'6687a1',
    'iron':'245049','tile':'d7d2c1','water':'40b3c2','leaf':'416124'
}
def linear(h):
    return tuple((int(h[i:i+2],16)/255)**2.2 for i in [0,2,4])
def mm(n): return max(1,ceil(n))
def rand(a,b): return rng.uniform(a,b)
def pick(a): return rng.choice(a)
def rotation(a,axis='y'):
    c,s=cos(a),sin(a)
    if axis=='x': return np.array([[1,0,0],[0,c,-s],[0,s,c]])
    if axis=='z': return np.array([[c,-s,0],[s,c,0],[0,0,1]])
    return np.array([[c,0,s],[0,1,0],[-s,0,c]])

def reset():
    global coords,faces,uvs,materials,colors,lamps,objects,vertex_count,origin,rot,glints
    global pictures,roofs
    pictures,roofs=[],[]
    coords,faces,uvs,materials,colors,lamps,objects,glints=[],[],[],[],[],[],[],[]
    vertex_count=0
    origin=np.zeros(3)
    rot=np.eye(3)
    rng.seed(386)

@contextmanager
def at(x,y,z,a=0,axis='y'):
    global origin,rot
    old_o,old_r=origin,rot
    origin=origin+rot@[x,y,z]
    if a: rot=rot@rotation(a,axis)
    yield
    origin,rot=old_o,old_r

def world(x,y,z):
    return [round(float(t),4) for t in origin+rot@[x,y,z]]

def solid(tag,x,y,z,w,h,d,c='78422c'):
    px,py,pz=world(x,y,z)
    dims=np.abs(rot)@[w,h,d]
    objects.append([tag,px,py,pz,*[round(float(n),4) for n in dims],'#'+c])

def lamp(x,y,z,power,color='ffe5bd',radius=.35,halo=0):
    p=world(x,y,z)
    lamps.append([*p,power,color,radius])
    if halo: glints.append([*p,halo,'#'+color])

def mesh(mat,points,indices,tex,tint='ffffff'):
    global vertex_count
    a=np.asarray(points,dtype='f').reshape(-1,3)
    coords.append((a@rot.T+origin).astype('f'))
    faces.append(np.asarray(indices,dtype='i').reshape(-1,3)+vertex_count)
    materials.append(np.full(len(faces[-1]),list(SURFACES).index(mat),dtype='i'))
    uvs.append(np.asarray(tex,dtype='f').reshape(-1,2))
    color=linear(tint) if isinstance(tint,str) else tint
    colors.append(np.broadcast_to(np.asarray(color,dtype='f'),(len(a),3)))
    vertex_count+=len(a)

quad_cache={}
def grid(mat,points,tex,tint='ffffff',flip=False):
    a=np.asarray(points,dtype='f')
    ny,nx=a.shape[:2]
    key=(ny,nx,flip)
    if key not in quad_cache:
        x=np.arange((ny-1)*nx).reshape(ny-1,nx)[:,:-1].flatten()
        q=np.stack([x,x+1,x+nx+1,x,x+nx+1,x+nx],axis=-1).reshape(-1,3)
        quad_cache[key]=q[:,::-1] if flip else q
    mesh(mat,a,quad_cache[key],tex,tint)

def plane(mat,x,y,z,w,h,step=.48,tile=1.5,tint='ffffff',uv=None,orientation='wall'):
    nx,ny=mm(w/step)+1,mm(h/step)+1
    u,v=np.meshgrid(np.linspace(0,1,nx),np.linspace(0,1,ny))
    a,b=(u-.5)*w,(v-.5)*h
    if orientation=='floor': points=np.stack((x+a,y+0*u,z-b),axis=-1)
    elif orientation=='ceiling': points=np.stack((x+a,y+0*u,z+b),axis=-1)
    else: points=np.stack((x+a,y+b,z+0*u),axis=-1)
    if uv: tx,ty,du,dv=uv
    else: tx,ty,du,dv=rand(0,2),rand(0,2),w/tile,h/tile
    grid(mat,points,np.stack([tx+u*du,ty+v*dv],axis=-1),tint)

def block(mat,x,y,z,w,h,d,tint='ffffff',step=3,tile=1.42):
    # Local, face-aligned grain. Duplicate corners keep sharp normals around moldings.
    u0,v0=rand(0,1),rand(0,1)
    if max(w,h,d)<=step:
        a,b,c=w*.5,h*.5,d*.5
        p=np.array([[-a,-b,c],[a,-b,c],[a,b,c],[-a,b,c],[-a,-b,-c],[a,-b,-c],[a,b,-c],[-a,b,-c]])
        ids=[0,1,2,3,5,4,7,6,1,5,6,2,4,0,3,7,3,2,6,7,4,5,1,0]
        tri=np.arange(0,24,4)[:,None]+[0,1,2,0,2,3]
        uv=[]
        for m,n in [(w,h),(w,h),(d,h),(d,h),(w,d),(w,d)]:
            if m>n and mat in ('walnut','panel','parquet'):
                uv.extend([[0,0],[0,m],[n,m],[n,0]])
            else: uv.extend([[0,0],[m,0],[m,n],[0,n]])
        mesh(mat,p[ids]+[x,y,z],tri,np.array(uv)/tile+[u0,v0],tint)
        return
    with at(x,y,z):
        for i in range(4):
            with at(0,0,0,i*pi/2):
                plane(mat,0,0,(w if i%2 else d)*.5,d if i%2 else w,h,step,tile,tint)
        plane(mat,0,h*.5,0,w,d,step,tile,tint,orientation='floor')
        plane(mat,0,-h*.5,0,w,d,step,tile,tint,orientation='ceiling')

def roundbox(mat,x,y,z,w,h,d,r,tint='ffffff',step=.27):
    # Project the six faces of a gridded box onto its inset, then round the edges.
    dim=np.array([w,h,d])*.5
    r=min(r,min(dim)*.98)
    def line(length):
        return np.r_[-length,-length+r*.44,np.linspace(-length+r,length-r,mm(length*2/step)+1),length-r*.44,length]
    for i,j,k in [(0,1,2),(2,0,1),(1,2,0)]:
        u,v=np.meshgrid(line(dim[i]),line(dim[j]))
        for side in (-1,1):
            p=np.empty(u.shape+(3,))
            p[:,:,i]=u*side
            p[:,:,j]=v
            p[:,:,k]=dim[k]*side
            inner=np.clip(p,-dim+r,dim-r)
            delta=p-inner
            pts=inner+delta*r/np.linalg.norm(delta,axis=-1,keepdims=True)
            grid(mat,pts+[x,y,z],np.stack((u,v),axis=-1),tint)

def lathe(mat,x,y,z,profile,n=16,tint='ffffff',flare=0,phase=0,flutes=22):
    a=np.linspace(0,TAU,n+1)
    b=np.asarray(profile)
    h,r=b[:,0:1],b[:,1:2]
    radius=np.maximum(.00008,r)
    if flare: radius=radius*(1+np.sin(a*flutes+phase)*flare)
    points=np.stack((x+np.sin(a)*radius,y+h+0*a,z+np.cos(a)*radius),axis=-1)
    tex=np.stack([a*np.max(r)+0*r,h+0*a],axis=-1)
    grid(mat,points,tex,tint)
def cyl(mat,x,y,z,r,h,n=12,tint='ffffff'):
    lathe(mat,x,y,z,[(-h*.5,0),(-h*.5,r),(-h*.5+.003,r),(h*.5-.003,r),(h*.5,r),(h*.5,0)],n,tint)
def ball(mat,x,y,z,w,h=None,d=None,tint='ffffff',n=10):
    h=h or w; d=d or w
    a,b=np.meshgrid(np.linspace(0,TAU,n+1),np.linspace(-pi/2+.001,pi/2-.001,max(5,n//2+1)))
    grid(mat,np.stack((x+np.sin(a)*np.cos(b)*w,y+np.sin(b)*h,z+np.cos(a)*np.cos(b)*d),axis=-1),
         np.stack((a/TAU,b/pi+.5),axis=-1),tint)
def ring(mat,x,y,z,r,thick,tint='ffffff',n=24):
    lathe(mat,x,y,z,[(sin(a)*thick,r+cos(a)*thick) for a in np.linspace(0,TAU,7)],n,tint)
def rod(mat,p,q,r,tint='ffffff',n=7):
    a,b=np.array(p),np.array(q)
    v=b-a
    l=np.linalg.norm(v)
    with at(*((a+b)*.5),atan2(v[0],v[2])):
        with at(0,0,0,atan2(sqrt(v[0]**2+v[2]**2),v[1]),'x'):
            lathe(mat,0,0,0,[(-l*.5,r),(l*.5,r)],n,tint)
def frame(mat,x,y,z,w,h,t,d,tint='ffffff'):
    for s in (-1,1):
        block(mat,x+s*(w-t)*.5,y,z,t,h,d,tint)
        block(mat,x,y+s*(h-t)*.5,z,w-t*2,t,d,tint)

def contact_shadows(points,light):
    # Keep narrow contacts under the furniture even after the vertex pass is filtered.
    ids=np.flatnonzero((points[:,2]>-.01) & (points[:,2]<.022))
    x,z=points[ids,0],-points[ids,1]
    strength=np.ones_like(x)
    for tag,a,y,b,w,h,d,c in objects:
        if y>.12: continue
        inside=np.flatnonzero((abs(x-a)<w/2+1.6) & (abs(z-b)<d/2+1.6))
        vx,vz=x[inside]-a,z[inside]-b
        if tag in ('table','stool','vase','pillar','planter'):
            dist=np.hypot(vx,vz)-w*.43
        else:
            dist=np.maximum(abs(vx)-w*.48,abs(vz)-d*.48)
        if tag=='chair':
            shadow=.31*np.exp(-np.maximum(dist,0)**2/.052)
            for i in [-1,1]:
                for j in [-1,1]:
                    shadow+=.29*np.exp(-((vx-i*.216)**2+(vz-j*.216)**2)/.012)
        else:
            shadow=.58*np.exp(-np.maximum(dist,0)**2/.035)+.21*np.exp(-np.maximum(dist,0)**2/.32)
        strength[inside]*=1-np.clip(shadow,0,.84)
    light[ids]*=np.maximum(strength[:,None],.13)

def grips(obj):
    """Measure the real front of each climbable object, including its recessed panels and trim."""
    bpy.context.view_layer.update()
    tree=BVHTree.FromObject(obj,bpy.context.evaluated_depsgraph_get())
    strips=[]
    for index,(kind,x,y,z,w,h,d,c) in enumerate(objects):
        if h<1.64 or kind in ('stair','rail'): continue
        for nx,nz in [(1,0),(-1,0),(0,1),(0,-1)]:
            length=d if nx else w
            if length<.30: continue
            a,b=x+nx*w*.5,z+nz*d*.5
            if abs(a+nx*.34)>21 or abs(b+nz*.34)>21: continue
            values=[]
            cols,rows=mm(length*10),mm(h*10)
            for j in range(rows):
                v=y+(j+.5)*h/rows
                for i in range(cols):
                    u=length*((i+.5)/cols-.5)
                    start=(a+nx*.3+abs(nz)*u,-b-nz*.3-abs(nx)*u,v)
                    distance=tree.ray_cast(start,(-nx,nz,0),.78)[3]
                    values.append(round(30-100*distance) if distance is not None else -100)
            if max(values)==-100: continue
            packed=zlib.compress(np.asarray(values,dtype='i1').tobytes(),9)
            strips.append([index,nx,nz,cols,base64.b64encode(packed).decode()])
    return strips

def export(name,samples):
    layout=dict(solids=objects, lights=lamps, glints=glints, pictures=pictures, roofs=roofs)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc=bpy.context.scene
    sc.render.engine='CYCLES'
    sc.cycles.samples=samples
    sc.cycles.max_bounces=3
    sc.cycles.diffuse_bounces=2
    sc.cycles.use_denoising=False
    sc.world=bpy.data.worlds.new("World")
    sc.world.color=(.08,.085,.12)
    if name=='orangery':
        sc.world.color=(.71,.96,1.26)
        sun=bpy.data.lights.new('Sun','SUN')
        sun.energy=7.6
        sun.angle=.032
        sun.color=(1,.824,.58)
        key=bpy.data.objects.new('Sun',sun)
        key.rotation_euler=(.518,-.463,.193)
        sc.collection.objects.link(key)
    start=time.time()
    # Blender coordinates use Z for up.
    points=np.concatenate(coords)[:,[0,2,1]]
    points[:,1]*=-1
    tri=np.concatenate(faces)
    indices=np.concatenate(materials)
    print(name,len(points),'vertices,',len(tri),'triangles,',len(lamps),'lights',flush=True)
    data=bpy.data.meshes.new(name)
    data.vertices.add(len(points))
    data.vertices.foreach_set('co',points.ravel())
    data.loops.add(tri.size)
    data.loops.foreach_set('vertex_index',tri.ravel())
    data.polygons.add(len(tri))
    data.polygons.foreach_set('loop_start',np.arange(len(tri),dtype='i')*3)
    data.polygons.foreach_set('use_smooth',np.ones(len(tri),dtype=bool))
    obj=bpy.data.objects.new(name,data)
    sc.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    obj.select_set(True)
    for key,c in SURFACES.items():
        m=bpy.data.materials.new(key)
        m.diffuse_color=(*linear(c),1)
        data.materials.append(m)
    data.polygons.foreach_set('material_index',indices)
    data.update()
    layout['grips']=grips(obj)
    if samples==0: return layout
    uv=data.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv',np.concatenate(uvs)[tri].ravel())
    attr=data.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
    data.color_attributes.active_color=attr
    for x,y,z,power,color,size in lamps:
        source=bpy.data.lights.new('Light','POINT')
        source.energy=power
        source.color=linear(color)
        source.shadow_soft_size=size
        light=bpy.data.objects.new('Light',source)
        sc.collection.objects.link(light)
        light.location=(x,-z,y)
    sc.render.bake.target='VERTEX_COLORS'
    bpy.ops.object.bake(type='DIFFUSE',pass_filter={'DIRECT','INDIRECT'},target='VERTEX_COLORS')
    rgba=np.zeros((len(points),4),dtype='f')
    attr.data.foreach_get('color',rgba.ravel())
    # Denoise within surfaces only. Hard edges are independent vertex islands.
    light=np.clip(rgba[:,:3],0,6)
    src=tri.ravel()
    dst=tri[:,[1,2,0]].ravel()
    degree=np.maximum(np.bincount(dst,minlength=len(points)),1)
    for i in range(2):
        avg=np.column_stack([np.bincount(dst,light[src,k],minlength=len(points))/degree for k in range(3)])
        light=light*.55+.45*avg
    contact_shadows(points,light)
    print('Lighting',np.round(np.percentile(light,[5,50,80,97],axis=0),3),flush=True)
    rgba[:,:3]=np.clip((light+[.049,.045,.053])*np.concatenate(colors)*.24,0,1)
    glass=tri[indices==list(SURFACES).index('glass')].ravel()
    if glass.size: rgba[glass,:3]=np.concatenate(colors)[glass]
    rgba[:,3]=1
    attr.data.foreach_set('color',rgba.ravel())
    for m in data.materials: m.diffuse_color=(1,1,1,1)
    bpy.ops.export_scene.gltf(filepath=str(ROOT/'public'/(name+'.glb')),export_format='GLB',use_selection=True,
        export_vertex_color='ACTIVE',export_draco_mesh_compression_enable=True,export_draco_mesh_compression_level=6,
        export_draco_position_quantization=16,export_draco_texcoord_quantization=14,export_draco_color_quantization=12,
        export_draco_normal_quantization=9,export_yup=True)
    print('Exported',name,'after',round(time.time()-start,1),'s',flush=True)
    return layout

# Rooms are dressed from the inside. Local +Z points into a room.
def panels(w,h,mat='panel',lower=True):
    n=mm(w/1.6)
    for i in range(n):
        x=(i+.5)*w/n-w/2
        if lower:
            frame('walnut',x,.535,.035,w/n-.1,.84,.05,.058)
            frame('brass',x,.535,.059,w/n-.22,.71,.011,.019,'947b55')
        else:
            frame('panel',x,h*.5+.52,.021,w/n-.08,h-1.28,.064,.05)
            frame('walnut',x,h*.5+.52,.045,w/n-.18,h-1.37,.021,.036)
def wall(w,h,mat='panel',collision=False):
    if collision: solid('wall',0,0,0,w,h,.18,'603721')
    plane('walnut',0,.52,0,w,1.04,.28)
    plane(mat,0,(1.04+h)/2,0,w,h-1.04,.162,mat=='paper' and 2.45 or 2.8)
    panels(w,h)
    if mat in ('panel','walnut'): panels(w,min(h,4.24),lower=False)
    for y,t,d in [(.09,.18,.1),(.975,.1,.091),(1.057,.07,.155),(h-.16,.19,.17),(h-.039,.082,.32)]:
        block('walnut',0,y,d/2,w,t,d,step=1.3)
    for y in [1.01,h-.23]: block('brass',0,y,.098,w,.022,.03)
    if h>5.3:
        block('walnut',0,4.19,.07,w,.19,.21)
        block('brass',0,4.27,.179,w,.025,.025)
        for i in range(mm(w/2.5)):
            segment=w/mm(w/2.5)
            frame('panel',i*segment-w/2+segment/2,(h+4.18)/2,.041,segment-.2,h-4.63,.068,.075)
def roof_limit(w,d,h):
    x,y,z=world(0,h,0)
    dx,_,dz=np.abs(rot)@[w,0,d]
    roofs.append([x,y,z,round(dx,4),round(dz,4)])
def doorway(w,h):
    roof_limit(w,.38,2.967)
    block('walnut',0,(h+3.04)*.5,0,w,h-3.04,.22,step=.5)
    for x in (-w/2,w/2):
        block('walnut',x,1.5,0,.26,3.09,.33)
        block('panel',x,1.49,.182,.146,2.95,.072)
        block('brass',x,1.51,.223,.038,2.9,.026)
        for y in [.21,2.95]: block('walnut',x,y,0,.37,.31,.43)
    block('panel',0,3.14,0,w+.44,.32,.5)
    block('brass',0,3.27,0,w+.52,.049,.52)
    block('walnut',0,3.37,0,w+.6,.14,.56)
def molding(w,h,y):
    # A continuous gilt profile, with a mitered join at each corner.
    profile=[(-.008,.124),(.005,.145),(.018,.15),(.028,.145),(.031,.126),
             (.043,.126),(.07,.147),(.095,.191),(.11,.2),(.121,.191),(.132,.173),(.136,.134)]
    for j in range(4):
        half=(w if j%2==0 else h)/2
        u,v=np.meshgrid(np.linspace(-1,1,mm(half*12)+1),np.arange(len(profile)))
        r,t=np.asarray(profile)[v].transpose(2,0,1)
        with at(0,y,0,j*pi/2,'z'):
            grid('gold',np.stack((u*(half+r),r+(h if j%2==0 else w)/2,t),axis=-1),np.stack((u,r),axis=-1))

def art(w,h,index,y,large=False):
    nx,ny,nz=rot@[0,0,1]
    pictures.append([*world(0,y,.119),round(nx),round(nz)])
    x=index%3/3
    v=1-(index//3+1)/2
    plane('canvas',0,y,.119,w,h,.14,uv=(x+.003,v+.004,1/3-.006,.492))
    frame('walnut',0,y,.07,w+.284,h+.284,.143,.116)
    frame('brass',0,y,.106,w+.301,h+.301,.031,.102,'97623c')
    molding(w,h,y)
    for s in (-1,1):
        for j in (-1,1):
            with at(s*(w+.12)/2,y+j*(h+.12)/2,.215,pi/4,'z'):
                block('gold',0,0,0,.111,.111,.042)
                ball('brass',0,0,.034,.042,n=7)
    if large:
        block('brass',0,y+h*.5+.29,.25,.082,.19,.51)
        block('gold',0,y+h*.5+.26,.48,w*.59,.088,.137)
        block('light',0,y+h*.5+.213,.48,w*.54,.017,.09)
        lamp(0,y+h*.5+.085,.607,55,'fff4d7',.23,.38)
def floor(w,d,material='marble',pattern='diamond',step=.082):
    plane(material,0,-.006,0,w,d,step,tile=2.42,orientation='floor')
    if pattern=='check':
        # The shader darkens alternating 42 cm squares on these continuous UVs.
        return
    if pattern=='diamond':
        for x in range(-int(w/2)+1,int(w/2)):
            for z in range(-int(d/2)+1,int(d/2)):
                with at(x,-.001,z,pi*.25):
                    plane('onyx',0,0,0,.172,.172,orientation='floor')
        for s in [-1,1]:
            for a in [.21,.42]:
                plane('onyx',s*(w*.5-a),.001,0,.064,d-.4,.44,orientation='floor')
                plane('onyx',0,.001,s*(d*.5-a),w-.4,.064,.44,orientation='floor')
def ceiling(w,d,h,spacing=3.7):
    roof_limit(w,d,h-.22)
    plane('ivory',0,h,0,w,d,.19,orientation='ceiling')
    for count,l,depth,a in [(mm(w/spacing),w,d,0),(mm(d/spacing),d,w,pi/2)]:
        for i in range(1,count):
            with at(0,h,0,a):
                x=i*l/count-l*.5
                block('walnut',x,-.09,0,.19,.21,depth,step=.65)
                block('panel',x,-.18,0,.256,.052,depth,step=1.6)
                block('brass',x,-.211,0,.019,.013,depth,step=2)
def carpet(x,y,z,w,d,a=0):
    with at(x,y+.014,z,a):
        plane('rug',0,0,0,w,d,.094,orientation='floor',uv=(0,0,1,1))

def sconce(y=2.15,bright=48):
    with at(0,y,0):
        with at(0,-.32,.043,pi/2,'x'):
            cyl('brass',0,0,0,.154,.12,16)
        rod('gold',(0,-.31,0),(0,-.31,.31),.033)
        lathe('brass',0,-.39,.31,[(0,.02),(.06,.069),(.18,.046),(.216,.088),(.3,.067)],12)
        lathe('light',0,0,.31,[(-.162,.184),(.17,.115)],20)
        ring('gold',0,.17,.31,.115,.011,n=16)
        ring('brass',0,-.162,.31,.184,.011,n=16)
        lamp(0,0,.61,bright,'ffdb94',.33,.63)
        lamp(0,.27,.25,6,'ffeabc',.15)
def column(h,r):
    lathe('marble',0,0,0,[(0,r*1.52),(.21,r*1.52),(.25,r*1.23),(.39,r),(h-.4,r*.86),(h-.35,r*1.1),(h-.14,r*1.3),(h,r*1.29)],32)
    for i in range(12):
        with at(0,0,0,i*TAU/12):
            cyl('ivory',0,h*.5,r*.906,.046,h-.82,7)
    for y in [.36,h-.38]: ring('brass',0,y,0,r*1.04,.033)
    block('marble',0,h-.065,0,r*3.1,.15,r*3.1)
    solid('pillar',0,0,0,r*2.35,h,r*2.35,'d9c8ac')
def chandelier(y,drop,r):
    with at(0,y-drop,0):
        rod('brass',(0,.8*r,0),(0,drop,0),.044)
        lathe('gold',0,drop-.21,0,[(0,.09),(.11,.18),(.18,.36),(.21,.41)],22)
        lathe('brass',0,0,0,[(-.99*r,.035),(-.83*r,.22*r),(-.46*r,.32*r),(-.12*r,.15*r),(.1*r,.3*r),(.45*r,.17*r),(.6*r,.105*r),(.87*r,.13*r),(1.02*r,.05)],24)
        for k,(yr,rad,count) in enumerate([(0,r,18),(.61*r,r*.59,10),(-.46*r,r*.57,10)]):
            ring('gold',0,yr,0,rad,.062*r,n=44)
            ring('brass',0,yr-.1*r,0,rad,.044*r,n=42)
            lathe('gold',0,yr,0,[(-.119*r,rad),(.01*r,rad)],48)
            for i in range(count):
                with at(0,yr,0,i*TAU/count):
                    rod('brass',(0,.36*r,0),(0,0,rad),.019)
                    rod('gold',(0,0,rad*.96),(0,.03*r,rad+.175*r),.022)
                    lathe('gold',0,.02,rad+.131*r,[(0,.037),(.073,.093),(.11,.04)],10)
                    ball('light',0,.204,rad+.131*r,.058,.129,.058,n=7)
                    for j in range(3):
                        t=(j-1)*.069
                        length=(.2+.22*(j%2)+rand(0,.08))*r
                        rod('gold',(t,-.08,rad),(t,-length,rad),.008,n=4)
                        ball('crystal',t,-length,rad,.048,.131*r,.047,n=6)
                    if i%4==0: glints.append([*world(0,.21,rad+.19*r),.34,'#ffe085'])
        for i in range(23):
            with at(0,0,0,i*TAU/23):
                for j in range(6):
                    a=pi*.5*(j+1)/7
                    ball('crystal',0,r*(-.23-.63*sin(a)),r*.92*cos(a),.059,.07,.06,n=5)
        lamp(0,-r*1.31,0,705*r,'ffe1af',r*.49,1.53*r)
        lamp(0,1.26*r,0,286*r,'fff0ce',r*.55,1.26*r)
def drape(w,h,c='973548'):
    # Pleated curtains with a tied waist.
    for s in [-1,1]:
        a,b=np.meshgrid(np.linspace(-.5,.5,39),np.linspace(0,1,17))
        belt=1-np.exp(-((b-.39)*7)**2)*.73
        width=w*(.18+.16*b*b)*belt
        px=s*(w*.5-.28*width+a*width)
        py=.05+b*(h-.17)+np.sin(a*38)*.06*(1-b)
        pz=.29+np.cos(a*42)*.076*belt+np.cos(a*5)*.11+.14*np.sin(b*10)
        grid('silk',np.stack([px,py,pz],axis=-1),np.stack((a*w*.38,b*h*.52),axis=-1),c,s<0)
        ball('gold',s*(w*.5-w*.02),h*.39,.251,w*.075,.115,.211,n=12)
        rod('gold',(s*w*.49,h-.2,.26),(s*w*.49,h-.1,.26),.073)
    rod('brass',(-w*.63,h-.1,.26),(w*.63,h-.1,.26),.043)
    for s in (-1,1): ball('gold',s*w*.63,h-.1,.26,.09)
def festive(w,y,vivid=False):
    colors=['e23450','ebc64b','579a92','475eac','f39e82','fbf0d7']
    if vivid: colors=['ee2645','40ae45','ffb509','5635bd','2da1c1','e53ba1']
    n=mm(w/.395)
    def pt(i): return (i*w/n-w*.5,y-sin(pi*i/n)*.65,0)
    for i in range(n):
        a,b=pt(i),pt(i+1)
        rod('ivory',a,b,.009,n=4)
        p=[(a[0]+b[0])/2,(a[1]+b[1])/2-.365,rand(-.09,.09)]
        mesh('silk',[a,b,p],[[0,2,1]],[[0,1],[1,1],[.5,0]],colors[i%6])
def balloons(x,y,z,n=12):
    palette=['dd1d47','24b464','f4b725','503fb8','f57636','20b2c4']
    for i in range(n):
        a=TAU*i/4.5
        u=x+.34*sin(a)+rand(-.12,.12)
        v=y+i*.098
        w=z+.25*cos(a)
        c=palette[i%6]
        ball('vinyl',u,v,w,.233,.296,.233,c,14)
        rod('ivory',(u,v-.286,w),(x,y-1.68,z),.004,n=4)
        ball('vinyl',u,v-.301,w,.032,.039,.032,c,6)
def fringe(w,h):
    for i in range(mm(w/.063)):
        x=i*.063-w/2
        c=pick(['ffd03e','db3561','2c9b9e','b3c9cf','8250b4'])
        with at(x,h*.5,.135+rand(-.045,.045),rand(-.6,.6)):
            plane('vinyl',0,0,0,.057,h-rand(0,.15),.75,tint=c)
    for i in range(mm(w/.31)):
        ball('vinyl',i*.31-w/2,h+rand(-.16,.19),.39,.237,.267,.24,
             pick(['db2441','20b15e','f4ce14','3732b4','fd7942']),12)

def vase(y=0,s=1,m='marble'):
    shape=[(0,0),(.02,.25),(.1,.24),(.2,.21),(.39,.28),(.7,.32),(.86,.29),(.99,.192),(1.14,.186),(1.21,.241),(1.25,.25),(1.26,.209),(1.17,.174)]
    lathe(m,0,y,0,[(h*s,r*s) for h,r in shape],24)
    for h,r in [(.1,.24),(.97,.212),(1.217,.25)]: ring('gold',0,y+h*s,0,r*s,.019*s)
def bouquet(y,s=1):
    for i in range(13):
        a=i*2.39
        z=.26*cos(a)*s*min(i/4,1)
        x=.26*sin(a)*s*min(i/4,1)
        h=y+(1.65-i*.022)*s
        rod('foliage',(0,y+1.12*s,0),(x,h,z),.014*s,n=4)
        ball('foliage',x*.86,h-.055*s,z*.95,.122*s,.079*s,.145*s,'50812e',7)
        c=pick(['c93035','fef4d4','e9947e','aa2838','ffe9c9'])
        ball('petal',x,h,z,.112*s,.087*s,.115*s,c,8)
        ball('petal',x,h+.046*s,z,.076*s,.089*s,.079*s,c,8)
def pot(x,y,z):
    with at(x,y,z):
        solid('planter',0,0,0,.7,.98,.7,'786241')
        lathe('brass',0,0,0,[(0,.21),(.064,.25),(.16,.19),(.72,.387),(.77,.39),(.8,.33)],22,'a78357')
        cyl('walnut',0,.754,0,.324,.028)
        for i in range(17):
            with at(0,.69,0,i*2.41):
                h=rand(.54,1.56)
                length=rand(.34,.95)
                u,v=np.meshgrid(np.linspace(-1,1,3),np.linspace(0,1,7))
                pts=np.stack((u*.155*np.sin(v*pi+.01),h*np.sin(v*1.95)+.042*np.abs(u),length*v**1.5),axis=-1)
                grid('foliage',pts,np.stack((u,v),axis=-1),pick(['326023','487338','778634','315c34']))
def chair(x,y,z,a=0):
    with at(x,y,z,a):
        solid('chair',0,0,0,.53,.993,.53,'553020')
        for s in (-1,1):
            for t in (-1,1):
                lathe('walnut',s*.224,0,t*.227,[(0,.022),(.08,.034),(.119,.027),(.34,.034),(.36,.044),(.47,.043)],7)
            block('walnut',s*.228,.708,-.239,.052,.77,.061)
            ball('brass',s*.228,1.108,-.239,.044,n=7)
        block('walnut',0,.43,0,.538,.093,.526)
        roundbox('leather',0,.503,0,.541,.102,.539,.048)
        block('walnut',0,.88,-.25,.49,.376,.068)
        roundbox('leather',0,.88,-.206,.403,.296,.092,.046)
        frame('brass',0,.879,-.291,.406,.303,.013,.012)
        for i in range(3): ball('brass',i*.123-.123,.88,-.156,.012,n=5)
def sofa(x,y,z,a=0,c='ffffff'):
    with at(x,y,z,a):
        solid('sofa',0,0,0,2.52,1.06,1.01,'652e21')
        block('walnut',0,.198,0,2.47,.168,.96)
        roundbox('leather',0,.725,-.36,2.38,.9,.29,.135,c)
        for s in (-1,1):
            for t in (-1,1): cyl('walnut',s*1.07,.103,t*.36,.093,.207,8)
            roundbox('leather',s*.53,.413,.095,1.064,.259,.84,.098,c)
            roundbox('leather',s*1.116,.545,0,.267,.65,1.02,.108,c)
            with at(s*1.125,.82,0,pi/2,'x'):
                cyl('leather',0,0,0,.156,1.06,17,c)
            for i in range(8):
                ball('gold',s*1.121,.82+.096*cos(i*TAU/8),.54,.013,n=5)
        for i in range(2):
            for j in range(9): ball('walnut',-.945+.23*j+.069*(i%2),.73+.214*i,-.207,.024,n=6)
        with at(-.763,.73,-.032,-.21,'z'):
            roundbox('silk',0,0,0,.453,.451,.186,.08,'bd9b4e')
def bottle(x,y,z,c='173f28'):
    lathe('bottle',x,y,z,[(0,0),(.002,.056),(.222,.056),(.263,.021),(.36,.018),(.375,.024)],10,c)
    cyl('linen',x,y+.127,z,.058,.099,11,'fff1bb')
    cyl('gold',x,y+.357,z,.022,.054,10)
def banquet(x,z,tint,n=4):
    with at(x,0,z):
        solid('table',0,0,0,1.96,.97,1.96,tint)
        lathe('linen',0,0,0,[(.069,1.07),(.44,1.01),(.81,.985),(.934,.956),(.945,.9),(.945,.72),(.946,.53),(.946,.27),(.946,0)],88,tint,.029,.3)
        lathe('gold',0,0,0,[(.113,1.069),(.129,1.067)],88,'d2a35d',.029,.3)
        vase(.951,.46,'brass')
        bouquet(.951,.46)
        for i in range(n):
            with at(0,0,0,i*TAU/n+.24):
                chair(0,0,1.264+rand(-.021,.17),pi+rand(-.18,.18))
                cyl('ivory',0,.966,.736,.161,.025,19)
                ring('gold',0,.982,.736,.143,.005,n=16)
                block('silver',.201,.957,.723,.026,.008,.24)
                block('silver',-.196,.957,.737,.027,.008,.228)
                lathe('crystal',.18,.95,.464,[(0,.051),(.02,.011),(.112,.009),(.14,.059),(.222,.054)],10)
        bottle(-.3,.951,-.161)
def piano(x,z,a):
    with at(x,0,z,a):
        carpet(0,0,.24,4.35,3.8,pi/2)
        solid('piano',0,0,-.01,2.17,1.25,2.68,'181314')
        for tx,tz in [(-.93,.917),(.93,.917),(0,-1.03)]:
            lathe('lacquer',tx,0,tz,[(.05,.049),(.155,.099),(.21,.07),(.75,.134),(.8,.16)],11)
            ball('brass',tx,.064,tz,.072)
        block('lacquer',0,1.04,.441,2.22,.541,1.46,step=.275)
        block('lacquer',-.286,1,-.612,1.65,.528,.964,step=.29)
        cyl('lacquer',-.282,1,-1.03,.82,.524,25)
        block('lacquer',0,.816,1.25,2.24,.148,.488)
        for i in range(50):
            block('ivory',i*.04-.979,.915,1.319,.038,.049,.29)
            if i%7 not in (2,6): block('lacquer',i*.04-.96,.961,1.264,.028,.051,.172)
        block('gold',0,1.32,-.1,1.591,.063,1.461)
        for i in range(14): block('brass',i*.102-.67,1.375,-.065,.01,.028,1.5)
        with at(-1.09,1.34,.067,.52,'z'):
            block('lacquer',1.082,0,.23,2.16,.085,1.751,step=.239)
            cyl('lacquer',.826,0,-.932,.839,.084,29)
            block('gold',1.08,-.038,1.094,2.17,.016,.018)
        rod('lacquer',(.86,1.24,.27),(.78,2.41,.24),.036)
        with at(0,0,2.07):
            solid('bench',0,0,0,1.04,.57,.53,'361e1b')
            roundbox('leather',0,.538,0,1.056,.164,.55,.061,'875854')
            for i in (-1,1):
                for j in (-1,1): block('lacquer',i*.438,.227,j*.19,.067,.46,.069)
def cabinet(w,h,books=False):
    solid('shelf',0,0,.24,w,h,.55,'583020')
    block('walnut',0,h*.5,.17,w,h,.36,step=.34)
    for x in [-w*.5+.047,w*.5-.047]: block('panel',x,h*.5,.297,.099,h,.57,step=.71)
    block('panel',0,h-.028,.298,w+.161,.13,.636,step=.6)
    block('brass',0,h-.098,.592,w+.075,.024,.024)
    for y in np.arange(.18,h-.33,.452):
        block('panel',0,y,.352,w-.085,.05,.463)
        if books:
            xpos=-w*.5+.14
            while xpos<w*.5-.21:
                tall=rand(.26,.41)
                width=rand(.068,.167)
                c=pick(['552728','a03e26','94613a','e2c481','21403d','1f2c46','502d37','385149'])
                block('paint',xpos+width/2,y+.028+tall/2,.447,width*.95,tall,.253,c)
                for ty in (.073,tall-.035):
                    p=xpos+width*.936
                    mesh('brass',[(xpos,y+ty,.578),(p,y+ty,.578),(p,y+ty+.016,.578),(xpos,y+ty+.016,.578)],[[0,1,2],[0,2,3]],[(0,0),(1,0),(1,1),(0,1)])
                xpos+=width
        else:
            for j in range(int(w/.23)-1):
                if rng.random()>.3: bottle(j*.23-w/2+.24,y+.027,.456,pick(['32292a','4c2811','193827','1f492e']))
def service(x,z):
    with at(x,0,z):
        carpet(0,0,-.28,4.01,2.19)
        solid('bar',0,0,0,4.01,1.19,.86,'492820')
        block('walnut',0,.568,0,3.9,1.12,.748,step=.32)
        block('onyx',0,1.13,0,4.09,.129,.94,step=.24)
        for i in range(4): frame('brass',i*.94-1.41,.588,.39,.85,.82,.024,.023)
        for j in range(9): bottle(rand(-1.67,1.69),1.2,rand(-.28,.27))
        for tx in [-1.56,-.56,.91]:
            with at(tx,0,.968):
                solid('stool',0,0,0,.51,.73,.51)
                cyl('brass',0,.416,0,.065,.69)
                cyl('walnut',0,.097,0,.266,.115)
                cyl('leather',0,.742,0,.29,.135,18)
def stairs(w,steps,up,length):
    rise=up/steps
    run=length/steps
    for i in range(steps):
        h=(i+1)*rise
        z=-(i+.5)*run
        solid('stair',0,0,z,w,h,run,'754529')
        block('walnut',0,h*.5,z,w,h,run,step=.62)
        block('panel',0,h-.006,z+.016,w+.054,.062,run+.063,step=.29)
        block('brass',0,h+.016,z+.041+run/2,w,.026,.024)
        block('velvet',0,h+.036,z,w*.64,.034,run+.08,'9d3434',.36)
        block('velvet',0,h-.093,z+run/2+.011,w*.64,rise,.033,'933130')
        for s in (-1,1):
            block('gold',w*.284*s,h+.056,z,.043,.012,run+.08)
            with at((w*.5-.052)*s,h,z):
                if i in (0,steps-1):
                    block('walnut',0,.57,0,.195,1.21,.195)
                    ball('brass',0,1.218,0,.152)
                    bouquet(.594,.493)
                else:
                    lathe('walnut',0,0,0,[(0,.061),(.19,.035),(.34,.062),(.49,.042),(.75,.025),(.99,.059),(1.11,.059)],8)
    for s in [-1,1]:
        x=s*(w/2-.055)
        rod('panel',(x,1.16,0),(x,up+1.16,-length),.081,n=12)
        rod('brass',(x,1.049,0),(x,up+1.04,-length),.025,n=8)
        for j in range(60):
            a=rand(0,1)
            ball('foliage',x+rand(-.08,.08),.945+up*a+rand(-.1,.07),-length*a,.142,.094,.096,pick(['235228','4c6a37','2b5723']),6)
def railing(w,collision=True):
    if collision: solid('rail',0,0,0,w,1.049,.135)
    block('panel',0,.984,0,w,.117,.145,step=.66)
    block('brass',0,1.046,0,w,.015,.069)
    for i in range(mm(w/.245)+1):
        x=i*w/mm(w/.245)-w*.5
        lathe('walnut',x,0,0,[(0,.047),(.16,.043),(.32,.066),(.4,.046),(.61,.022),(.83,.046),(.94,.048)],8)

def laundry(x,z):
    with at(x,0,z):
        solid('linen',0,0,0,3.8,.85,1.34,'694535')
        block('panel',0,.785,0,3.78,.115,1.34,step=.27)
        for tx in [-1.76,1.76]:
            for tz in [-.53,.53]: block('walnut',tx,.389,tz,.098,.78,.098)
        for i in range(5):
            for j in range(pick([2,4,5,7])):
                with at(-1.45+i*.717+rand(-.05,.05),.899+j*.106,rand(-.24,.24),rand(-.19,.19)):
                    roundbox('linen',0,0,0,.604,.127,.53,.053,pick(['ffedc3','eee3cd','536891','bbcaef','99738c']))
        rod('walnut',(-2.87,2.733,0),(2.87,2.733,0),.016)
        for i,c in enumerate(['698373','ee9d98','24222e','fae9be','479aa4','d293d5']):
            with at(i*.931-2.37,0,0,rand(-.363,.16)):
                u,v=np.meshgrid(np.linspace(-.5,.5,20),np.linspace(0,1,16))
                w=.63+.1*np.sin(v*4)+.065*np.cos(v*10)
                pts=np.stack([u*w,1.61+v*1.093+.027*np.sin(u*19),.04*np.sin(u*31)+.046*v*np.cos(u*6)],axis=-1)
                grid('linen' if i%2 else 'silk',pts,np.stack((u,v),axis=-1),c)
                for s in (-1,1):
                    block('panel',s*.224,2.683,.045,.044,.18,.061)
                    if i%2:
                        with at(s*.334,2.405,0,-s*.61,'z'):
                            block('linen',0,0,0,.192,.406,.043,c)
def fluorescent(w,h):
    block('silver',0,h-.107,0,w,.115,.287)
    for z in [-.064,.064]:
        with at(0,h-.182,z,pi/2,'z'):
            cyl('neon',0,0,0,.042,w-.14)
    lamp(0,h-.399,0,w*89,'e2f2ff',.6,.6)
def edge_walls(h):
    for i in range(4):
        with at(0,0,0,i*pi/2): solid('wall',0,0,-12.131,24.5,h,.236,'523522')

def manor():
    H=7.8
    edge_walls(H)
    with at(0,0,2):
        floor(16,20)
        ceiling(16,20,H)
    with at(0,0,12,pi):
        wall(16,H)
        for x in [-5.45,0,5.45]:
            with at(x,0,0): art(2.71,2.19,2 if x<0 else 5 if x==0 else 3,2.61,True)
        for x in [-7.34,-2.62,2.62,7.34]:
            with at(x,0,0): sconce(2.69,93)
    with at(0,0,-8):
        wall(16,H,collision=True)
        for x,i in [(-5.38,4),(0,1),(5.38,0)]:
            with at(x,0,0): art(2.44,2.7,i,5.617,True)
        for x in [-7.3,-2.51,2.51,7.3]:
            with at(x,0,0): sconce(5.5,91)
    # Opposite gallery doors lead into wraparound side passages.
    for s in [-1,1]:
        passage='paper' if s==1 else 'claret'
        with at(s*10,0,2):
            floor(4,20,'check','check',.098)
            ceiling(4,20,3.87,4)
        for z,l in [(9.875,4.25), (1.69,7.38),(-6.5,3)]:
            with at(s*7.971,0,z,-s*pi/2):
                wall(l,H,'panel',True)
                if z>5: art(2.36,2.16,4 if s==1 else 2,2.55,True)
                if z<0: sconce(5.1,79)
            with at(s*8.076,0,z,s*pi/2): wall(l,3.87,passage)
        for z in [6.565,-3.5]:
            with at(s*8,0,z,-s*pi/2):
                doorway(2.37 if z>0 else 3,H)
                with at(0,0,.16): sconce(5.36,82)
        with at(s*11.995,0,2,-s*pi/2): wall(20,3.87,passage)
        with at(s*10,0,12,pi): wall(4,3.87,passage); art(1.63,2.02,0,2.16,True)
        with at(s*8,0,1.81,-s*pi/2):
            drape(4.137,4.08,'eac598')
            fringe(3.43,3.42)
            for x in [-2.84,2.84]:
                with at(x,0,0): sconce(2.85,146)
        for k,z in enumerate([10.11,4.05,-1.38,-6.8]):
            with at(s*11.99,0,z,-s*pi/2):
                sconce(2.25,107)
                if k%2: 
                    with at(0,0,.58): vase(0,1.06); bouquet(0,1.06); solid('vase',0,0,0,.59,1.4,.59,'d4c598')
        for k,z in enumerate([6.9,1.34,-4.24]):
            with at(s*11.99,0,z,-s*pi/2): art(1.66,1.93,[1,5,3][k],2.239,True)
        for z in [-6,-.65,5.45,10]: lamp(s*10,3.421,z,56,'ffefef',.47)
        with at(s*8.112,0,1.72,s*pi/2):
            art(2.4,1.851,2,2.267,True)
        sofa(s*8.71,0,1.68,s*pi/2)
        for z in [-6.59,10.08]:
            with at(s*8.133,0,z,s*pi/2): cabinet(2.035,2.86,True)
        for z in [4.67,8.17]:
            with at(s*10,0,z,0): festive(3.978,3.41)
        for z in [8,-4.75]:
            with at(s*6.92,0,z): column(H,.328)
        pot(s*7.116,0,4.955)
        pot(s*7.066,0,10.68)
        balloons(s*6.36,1.45,9.033,9)
        sofa(s*4.238,0,11.38,pi)
    # Laundry and staff passage behind the main stairs.
    with at(0,0,-10):
        floor(24,4,'check','check',.097)
        ceiling(24,4,3.87)
    for s in [-1,1]:
        with at(s*11.995,0,-10,-s*pi/2): wall(4,3.87,'claret')
    with at(0,0,-11.996): wall(24,3.87,'claret')
    with at(0,0,-8.094,pi): wall(16,3.87,'claret')
    for x in [-9.7,-4.22,1.26,6.03,10.41]:
        with at(x,0,-9.86): fluorescent(1.85,3.87)
    laundry(-4.42,-10.9)
    laundry(4.22,-9.05)
    for x in [-8.973,.13,8.13]:
        with at(x,0,-11.83): cabinet(2.793,2.73,True)
    with at(-.29,0,-8.12,pi): art(1.82,1.63,3,2.17)
    pot(10.98,0,-10.887)
    # Staircase and musicians' balcony.
    block('walnut',0,1.56,-6.64,15.92,3.12,2.65,step=.41)
    solid('balcony',0,0,-6.64,15.92,3.14,2.65,'533220')
    plane('parquet',0,3.14,-6.63,15.94,2.65,.093,orientation='floor')
    block('panel',0,3.046,-5.293,15.99,.186,.19,step=.36)
    block('brass',0,3.14,-5.224,15.99,.031,.083,step=1.1)
    with at(0,0,.602): stairs(3.59,17,3.14,5.95)
    for s in [-1,1]:
        with at(s*4.914,3.14,-5.252): railing(6.18)
        with at(s*4.9,0,-5.297): cabinet(5.8,2.91,s<0)
        pot(s*6.87,3.14,-6.49)
        with at(s*2.15,3.14,-6.07):
            vase(0,.82); bouquet(0,.82)
        with at(s*4.83,0,-5.005): festive(6.11,4.02,True)
        with at(s*5.25,0,1.93,s*pi/2): festive(12.45,5.69)
        for z in [-1.24,5.32]:
            with at(s*2.88,0,z): chandelier(H,2.35 if z>0 else 2.73,1.021)
    for z in [3.93,9.96,-2.242]: lamp(0,4.21,z,177,'fff2e2',1.18)
    with at(0,0,8.66): festive(14,6.01)
    piano(-4.785,-1.532,-.255)
    service(4.91,-2.085)
    banquet(-4.34,3.452,'e7b994')
    banquet(4.86,3.55,'933747')
    banquet(-4.09,8.05,'903a44',3)
    banquet(4.06,8.98,'f5edda',3)
    for x,z in [(-2.7,-4.41),(3.134,-4.076),(-6.64,.602),(6.74,-.076)]:
        balloons(x,1.43,z,10)
    for i in range(11):
        x,z=pick([-1,1])*rand(2.45,7.3),rand(.7,10.77)
        ball('vinyl',x,.237,z,.251,.232,.287,pick(['cf2542','e28e28','273fad','139957']),14)

def clock_window(r):
    # Rose window with brass hands, minute divisions and a radial leaded pattern.
    with at(0,0,.115,pi/2,'x'):
        cyl('lacquer',0,0,0,r+.12,.172,88)
        for radius,size in [(r,.093),(.715*r,.052),(.46*r,.031),(.164*r,.018)]:
            ring('gold',0,.114,0,radius,size,n=85)
        palette=['386aba','206084','58c4d2','6557a3','218eab','f68844','cc414c','f8ca64']
        for j in range(48):
            a=j*TAU/48
            with at(0,0,0,a):
                cols=[pick(palette[:5]),palette[2] if j%2==0 else palette[3],pick(palette[5:]),pick(palette[:5])]
                for k,rad in enumerate([0,.164,.46,.715]):
                    inner=r*rad
                    outer=r*[.164,.46,.715,1][k]
                    pos=[(sin(t)*l,.093,cos(t)*l) for l,t in [(inner,0),(outer,0),(outer,TAU/48),(inner,TAU/48)]]
                    mesh('glass',pos,[[0,1,2],[0,2,3]],[(0,0),(0,1),(1,1),(1,0)],cols[k])
                rod('lacquer',(0,.112,.14),(0,.112,r),.016,n=4)
                block('gold',0,.14,r*.851,.075 if j%4==0 else .03,.066,r*(.195 if j%4==0 else .077))
                if j%2==0:
                    with at(0,.122,.494*r):
                        for s in [-1,1]:
                            rod('gold',(0,0,0),(s*.058*r,0,.112*r),.015)
                            rod('gold',(s*.058*r,0,.112*r),(0,0,.231*r),.015)
        for a,l in [(.94,.689*r),(-1.07,.536*r)]:
            with at(0,.259,0,a):
                block('lacquer',0,0,-.394*l,.137,.109,1.21*l)
                block('gold',0,.064,-.36*l,.048,.052,1.27*l)
                ball('gold',0,0,-l,.094)
        cyl('gold',0,.255,0,.17,.22,24)
        cyl('lacquer',0,.37,0,.088,.013,18)
    lamp(0,0,.77,437,'89d8ff',1.33,2.1)

def orrery():
    solid('globe',0,0,0,1.971,2.45,1.97,'7b5b39')
    lathe('walnut',0,0,0,[(0,.86),(.163,.88),(.196,.817),(.28,.778),(.37,.569),(.389,.518),(.62,.425),(.73,.661)],41)
    for h,r in [(.21,.81),(.31,.729),(.601,.492),(.726,.612)]:
        ring('brass',0,h,0,r,.059,n=37)
    for i in range(5):
        with at(0,1.779,0,i*1.126):
            with at(0,0,0,pi/2 if i==0 else .33+i*.63,'x'):
                ring('brass',0,0,0,1.085+i*.024,.043,n=68)
                for j in range(24):
                    with at(0,0,0,j*TAU/24): block('gold',0,0,1.086+i*.024,.032,.093,.092)
                ball('gold' if i%2 else 'bottle',0,0,-1.068,.183,n=14)
    ball('glass',0,1.764,0,.371,tint='ffb436',n=24)
    lamp(0,1.82,.46,28,'ffc06c',.151,.73)
    with at(0,1.784,0,.28,'z'):
        cyl('brass',0,0,0,.083,2.82)
        ball('gold',0,1.443,0,.151,n=15)
        ring('gold',0,0,0,.9,.097,n=39)
        for i in range(11):
            with at(0,0,0,i*TAU/11):
                ball('paint',0,0,.908,.138,tint=pick(['7cb6c1','ecbe65','af4638']),n=12)

def stack(x,y,z,n):
    for i in range(n):
        with at(x,y+i*.072,z,rand(-.18,.18)):
            c=pick(['354f49','633139','6d4631','405c6a','782415'])
            block('ivory',0,.036,0,.321,.055,.269,'e4c795')
            for h in [.006,.067]: block('leather',0,h,0,.342,.011,.293,c)
            block('paint',0,.036,.14,.342,.071,.016,c)
            for s in [-1,1]: block('gold',.13*s,.036,.152,.012,.07,.009)
def study_table(x,z,a):
    with at(x,0,z,a):
        solid('desk',0,0,0,2.986,.917,1.257,'613825')
        block('panel',0,.831,0,2.982,.164,1.255,step=.146)
        block('brass',0,.798,0,2.994,.031,1.267)
        for s in [-1,1]:
            for t in [-1,1]:
                lathe('walnut',1.284*s,0,.463*t,[(0,.097),(.123,.08),(.153,.118),(.324,.087),(.657,.073),(.71,.117),(.762,.111)],10)
                block('leather',s*.723,.923,t*.328,.745,.021,.473,'947066')
                block('ivory',s*.715,.936,t*.282,.354,.009,.268)
                chair(s*.847,0,t*1.025,(pi if t>0 else 0)+rand(-.22,.22))
            stack(.12*s,.937,.368*s,pick([2,4,5]))
            with at(s*1.03,.921,0):
                lathe('brass',0,0,0,[(0,.118),(.04,.133),(.083,.074),(.108,.029),(.32,.021),(.365,.038)],14)
                block('brass',0,.36,0,.443,.026,.057)
                roundbox('bottle',0,.429,0,.476,.152,.241,.077,'13905c')
                block('light',0,.359,0,.422,.014,.179)
                lamp(0,.282,0,12,'fff4b1',.112,.23)
def arch(w,h,mat='walnut'):
    r=w*.5
    for j in range(28):
        t=j*pi/28
        for radius,size,m in [(r,.13,mat),(r-.117,.041,'brass')]:
            rod(m,(cos(t)*radius,h+sin(t)*radius,0),(cos(t+pi/28)*radius,h+sin(t+pi/28)*radius,0),size)
    for s in (-1,1):
        block(mat,s*r,h/2,0,.236,h,.232,step=.6)
        block('brass',s*(r-.133),h/2,0,.039,h,.039)
        block(mat,s*r,h,0,.416,.251,.36)
        block('gold',s*r,h+.088,0,.43,.042,.376)
def library():
    H=8.5
    edge_walls(H)
    floor(24,24,'parquet',None,.094)
    ceiling(24,24,H,4.01)
    for j in range(4):
        with at(0,0,0,j*pi/2):
            with at(0,0,-12):
                wall(24,H,'teal')
                for i in range(-2,3):
                    if i==0 and j==0: continue
                    with at(4.54*i,0,0):
                        if j!=0 or abs(i)>1:
                            if j%2 or i!=0: cabinet(3.69,3.98,True)
                            elif j==2: art(3.18,2.6,4,2.52,True)
                        if j==0 and abs(i)==1:
                            with at(0,2.58,.395): cabinet(3.75,4.67,True)
                        elif (i+j)%2==0:
                            art(2.94,2.57,(i+j+6)%6,6.12,True)
                        else:
                            with at(0,5.956,.023): clock_window(1.38)
                for i in range(6):
                    with at((i-2.5)*4.54,0,0): sconce(2.55,106)
    with at(0,5.638,-11.89): clock_window(2.33)
    # Reading loft and twin staircases.
    block('walnut',0,1.282,-9.613,12.01,2.566,4.725,step=.34)
    solid('platform',0,0,-9.613,12.01,2.58,4.725,'573223')
    plane('parquet',0,2.58,-9.613,12.01,4.725,.114,orientation='floor')
    carpet(0,2.58,-9.58,6.14,4.51)
    sofa(0,2.58,-10.48)
    with at(0,0,-7.21): cabinet(5.96,2.421,True)
    with at(0,2.58,-7.262): railing(6.11)
    for s in [-1,1]:
        with at(s*4.511,0,-2.16): stairs(2.849,14,2.58,5.146)
        with at(s*5.96,2.58,-9.622,pi/2): railing(4.65)
        with at(s*5.96,0,-9.622,s*pi/2): cabinet(4.27,2.5,True)
        pot(s*2.15,2.58,-10.267)
        for z in [-6.83,1.28,7.23]:
            with at(6.3*s,0,z):
                column(H,.328)
                with at(0,0,0,-s*pi/2):
                    with at(0,0,.33): sconce(2.74,97)
        for x,z,w in [(8.71,-5.22,3.67),(7.941,-.87,3.684),(9.46,3.51,3.278),(7.91,7.998,3.228)]:
            for a in [0,pi]:
                with at(x*s,0,z,a): cabinet(w,3.169,True)
        for z in (-9.324,-3.1,1.36,5.592,10.288):
            lamp(s*8.92,3.28,z,229,'ffdda1',.524)
            with at(s*8.92,0,z):
                rod('brass',(0,3.596,0),(0,H,0),.021)
                ball('light',0,3.61,0,.19,n=13)
                ring('brass',0,3.614,0,.193,.026)
        carpet(s*3.955,0,3.31,3.537,5.613)
        study_table(s*3.955,3.31,pi/2)
        sofa(4.66*s,0,9.3,-s*.5*pi)
        pot(4.771*s,0,7.11)
        pot(3.484*s,0,11.01)
        with at(s*5.994,0,4.176,-s*pi/2): arch(5.919,4.64)
        with at(s*6.264,0,-2.803,-s*pi/2): arch(8.112,3.536)
        for z in (-4.2,4.611):
            with at(s*2.933,0,z): chandelier(H,2.67,.811)
        lamp(s*2.6,5.239,-9.23,306,'ffdfbb',.86)
        lamp(s*2.18,3.608,9.98,373,'ffe5b6',.81)
        lamp(s*2.13,2.228,-4.854,165,'ffe4c5',.44)
    carpet(0,0,-.788,4.176,4.938)
    with at(0,0,-.872): orrery()
    carpet(0,0,8.925,4.013,5.017)
    for s in [-1,1]: pot(2.326*s,0,-5.877)
    lamp(0,4.11,.253,191,'ffe9cc',.89)

def flowerbed(x,y,z,l,a=0):
    with at(x,y,z,a):
        solid('planter',0,0,0,l,.831,.869,'41612f')
        block('plaster',0,.271,0,l,.54,.869,'fdf1cc',.23)
        block('ivory',0,.506,0,l+.084,.136,.912,step=.19)
        block('walnut',0,.582,0,l-.123,.036,.747)
        for k in range(mm(l*10)):
            with at(rand(.18-l*.5,l*.5-.18),.59,rand(-.31,.31)):
                ball('foliage',0,.119,0,.261,rand(.151,.269),.227,pick(['316e47','529431','769736','436e46']),7)
                for j in range(2):
                    ball('petal',rand(-.1,.1),rand(.22,.419),rand(-.09,.09),.079,tint=pick(['fff4ef','ff7c54','c32864','ffbf31','fbea94']),n=6)
def bush(x,y,z,w,h,oranges=False):
    with at(x,y,z):
        ball('leaf',0,0,0,w*.907,h,w*.92,'458034',12)
        for i in range(48):
            a=2.4*i
            b=1-i/24
            sx=sin(a)*sqrt(1-b*b)*w
            sz=cos(a)*sqrt(1-b*b)*w
            ball('leaf',sx*.82,h*b*.89,sz*.82,w*.32,h*.262,w*.326,pick(['357238','518139','607d23','507e39','6f992d','25462d']),7)
            if oranges and i%2==0:
                ball('vinyl',sx*1.043,h*b,sz*1.063,.089,tint=pick(['f7701f','ffac1d','ffc628']),n=9)
def citrus(x,y,z):
    with at(x,y,z):
        solid('tree',0,0,0,.832,1.81,.832,'855039')
        lathe('paint',0,0,0,[(0,.259),(.04,.331),(.079,.34),(.68,.416),(.747,.493),(.899,.493),(.921,.465),(.914,.422),(.705,.383)],24,'b35a35')
        ring('ivory',0,.71,0,.439,.018,n=23)
        ring('gold',0,.807,0,.493,.012,n=23)
        cyl('walnut',0,.798,0,.424,.018,24)
        rod('walnut',(0,.8,0),(0,2.14,0),.09,n=9)
        for i in range(5):
            a=i*TAU/5.0
            rod('walnut',(0,1.095+.122*i,0),(.49*cos(a),1.978,.49*sin(a)),.044)
        bush(0,2.37,0,.904,.915,True)
def palm_tree(x,y,z):
    with at(x,y,z):
        solid('palm',0,0,0,1.075,4.52,1.075,'604024')
        lathe('marble',0,0,0,[(0,.54),(.16,.612),(.29,.506),(.45,.639),(.986,.68),(1,.788),(1.136,.782),(1.193,.681)],24)
        for i in range(11):
            a=i*.34
            lathe('walnut',0,1.043+a,0,[(0,.174),(.38,.255),(.399,.216)],11,'cfa26e')
        for i in range(17):
            with at(0,4.575,0,2.4*i):
                length=rand(1.269,2.652)
                reach=rand(.71,2.24)
                drop=rand(.48,1.74)
                def point(t,s=0):
                    return (s*.59*sin(t*2.7+.17),reach*sin(t*2.115)-t*t*drop-abs(s)*.287, t*length+abs(s)*.351)
                for k in range(16):
                    a,b=k/16,(k+1)/16
                    rod('foliage',point(a),point(b),.025,n=4)
                    for s in [-1,1]:
                        mesh('leaf',[point(a),point(b),point(b,s),point(a+rand(-.081,.084),s)],[[0,1,2],[0,2,3]],[(0,0),(0,1),(1,1),(1,0)],pick(['316330','41732a','518935','6a902e']))
def bench(x,y,z,a=0):
    with at(x,y,z,a):
        solid('bench',0,0,0,2.347,.991,.625,'8e6545')
        for j in range(4):
            block('parquet',0,.512,j*.16-.246,2.35,.067,.135,step=.24)
            block('parquet',0,.614+.141*j,-.251-.026*j,2.35,.121,.072,step=.24)
        for s in [-1,1]:
            for t in [-1,1]:
                rod('iron',(s*.922,0,t*.215),(s*.922,.488,0),.057)
                rod('iron',(s*.922,.468,0),(s*.922,.468,t*.282),.048)
            rod('iron',(s*.922,.442,-.26),(s*.922,1.121,-.403),.047)
            with at(s*.922,.604,-.114,pi/2,'z'):
                ring('iron',0,0,0,.222,.031,n=18)
def awning(x,z,a,c):
    with at(x,0,z,a):
        solid('stall',0,0,0,3.407,1.084,1.165,c)
        block('panel',0,.525,0,3.41,1.026,1.118,step=.219)
        block('ivory',0,1.025,0,3.51,.118,1.203,step=.165)
        for j in range(6):
            with at(-1.43+j*.575,.545,.562):
                plane('iron',0,0,.003,.536,.838,.184)
                frame('brass',0,0,.027,.421,.71,.023,.02)
        for s in [-1,1]:
            rod('iron',(1.591*s,0,-.496),(1.591*s,3.044,-.496),.046)
            rod('iron',(1.591*s,2.097,-.496),(1.591*s,2.546,.743),.029)
        for j in range(12):
            xx=(j-5.5)*.317
            cc=c if j%2 else 'fff6df'
            with at(xx,2.79,.179,.335,'x'):
                block('silk',0,0,0,.319,.054,1.96,cc,.25)
            block('silk',xx,2.381,1.091,.318,.261,.049,cc)
            ball('silk',xx,2.246,1.091,.158,.085,.033,cc,9)
        for j in range(5):
            with at((j-2)*.632,1.089,0,rand(-.09,.09)):
                if j%2: vase(0,.61,'ivory'); bouquet(0,.61)
                else:
                    lathe('brass',0,0,0,[(0,.16),(.053,.184),(.178,.318),(.194,.316)],14)
                    for k in range(12):
                        r=.18 if k<9 else .092
                        ball('vinyl',r*sin(k*2.122),.176 if k<9 else .296,r*cos(k*2.122),.094,tint='ee9427' if j==2 else 'c23c31',n=9)
def fountain():
    solid('fountain',0,0,0,3.484,.684,3.484,'71b4af')
    solid('statue',0,.684,0,1.634,2.46,1.634,'bab599')
    lathe('marble',0,0,0,[(0,2.087),(.084,2.087),(.137,1.865),(.468,1.91),(.506,2.046),(.632,2.056),(.684,1.988),(.685,1.856),(.62,1.813),(.2,1.813)],64)
    for h,r in [(.138,1.869),(.482,1.969),(.611,2.061)]: ring('brass',0,h,0,r,.028,n=60)
    cyl('water',0,.574,0,1.847,.023,64,'6bc6c5')
    lathe('marble',0,.567,0,[(0,.616),(.208,.571),(.367,.465),(.809,.275),(.948,.369),(1.083,.698),(1.292,.959),(1.361,.974),(1.395,.861),(1.315,.736)],40)
    lathe('marble',0,1.865,0,[(0,.287),(.106,.211),(.218,.176),(.648,.115),(.743,.266),(.899,.516),(.976,.544),(1.021,.473)],32)
    ring('gold',0,1.862,0,.974,.038,n=51)
    ring('gold',0,2.819,0,.547,.031,n=33)
    ball('gold',0,3.076,0,.232,n=18)
    for j in range(24):
        with at(0,0,0,j*TAU/24):
            for k in range(9):
                def pt(t): return (0,1.91+.2*t-1.534*t*t,.926+.517*t)
                rod('water',pt(k/9),pt((k+1)/9),.012,'daf2f4',5)
            if j%2==0: rod('water',(0,2.84,.522),(0,1.892,.72),.017,'c8efed')
def orangery():
    edge_walls(9.46)
    floor(24,24,'tile','diamond',.064)
    for i in range(4):
        with at(0,0,0,i*pi/2):
            with at(0,0,-12):
                block('plaster',0,.676,0,24,1.352,.203,step=.2)
                block('marble',0,1.351,.026,24,.135,.43,step=.2)
                block('iron',0,.129,.117,24,.237,.199,step=.57)
                block('iron',0,5.992,0,24,.224,.266,step=.49)
                for j in range(25):
                    block('iron',j-12,3.607,0,.057 if j%4 else .18,4.776,.098 if j%4 else .252,step=.45)
                for y in [2.78,4.26]: block('iron',0,y,0,24,.064,.083,step=1.5)
                for j in range(6):
                    with at((j-2.5)*4,0,.153): arch(3.911,4.072,'iron')
                for j in range(15):
                    with at(rand(-15,15),0,-rand(4,9)):
                        h=rand(3.7,7.23)
                        lathe('leaf',0,0,0,[(0,1.312),(.47*h,1.541),(.71*h,.998),(.93*h,.403),(h,.074)],12,pick(['669339','608c40','87a348','3a6327']))
                for j in [-1,1]:
                    with at(j*4.064,0,.228):
                        solid('wall',0,0,0,2.859,5.94,.229,'ae9672')
                        block('plaster',0,2.951,0,2.846,5.927,.186,step=.133)
                        block('marble',0,1.273,.093,2.861,.147,.228,step=.41)
                        block('marble',0,5.863,.091,2.986,.245,.331,step=.41)
                        with at(0,0,.117): art(2.081,2.654,(i*2+(j+1)//2)%6,2.937)
    def roof(x): return 9.612-3.612*(x/12)**2
    for j in range(13):
        z=-12+j*2
        for k in range(24):
            x=k-12
            rod('iron',(x,roof(x),z),(x+1,roof(x+1),z),.118 if j%3==0 else .046,n=7)
            if j in [0,12]: block('iron',x,3+roof(x)*.5,z,.059,max(.014,roof(x)-6),.061)
            if j%3==0:
                rod('iron',(x,roof(x)-.54,z),(x+1,roof(x+1)-.54,z),.053,n=6)
                rod('iron',(x,roof(x),z),(x+1,roof(x+1)-.54,z),.032,n=5)
        if j%3==0:
            for s in [-1,1]:
                with at(s*6.094,0,z): column(roof(6.094)-.552,.284)
    for x in range(-12,13): rod('iron',(x,roof(x),-12),(x,roof(x),12),.048)
    with at(.07,0,-1.647): fountain()
    for x,z in [(-4.688,-5.941),(.219,-8.189),(5.31,5.12)]: palm_tree(x,0,z)
    for x,z in [(2.67,8.314),(-3.197,6.87),(7.996,9.212),(5.716,-3.978),(-9.624,10.64),(-8.69,-9.897),(-5.644,-9.519),(10.81,-10.51),(-1.513,-10.926)]: citrus(x,0,z)
    for x,z,d,a in [(4.53,-.214,4.888,1),(-4.614,1.002,4.113,1),(0,-5.644,4.115,0),(7.916,-7.95,4.978,0),(-7.988,-7.087,4.566,0),(-5.114,8.968,4.267,1),(1.101,4.586,3.847,0)]:
        flowerbed(x,0,z,d,a*pi/2)
    for x,z,a in [(-4.663,-2.783,pi/2),(2.788,-8.742,0),(-.903,3.651,pi),(6.319,-1.961,pi/2),(4.883,8.27,-pi/2)]:
        bench(x,0,z,a)
    awning(9.56,4.702,-pi/2,'267048')
    awning(9.739,-2.187,-pi/2,'c4552a')
    # Viewing terrace.
    solid('terrace',-9.08,0,.011,4.61,1.48,10.062,'d5b78e')
    block('plaster',-9.08,.728,.011,4.61,1.456,10.062,step=.21)
    plane('tile',-9.08,1.48,.011,4.62,10.06,.091,orientation='floor')
    with at(-8.79,0,7.904): stairs(2.904,8,1.48,2.922)
    with at(-8.79,0,-7.9,pi): stairs(2.904,8,1.48,2.922)
    with at(-6.809,1.48,0,pi/2): railing(9.995)
    citrus(-10.56,1.48,3.948)
    citrus(-10.56,1.48,-3.964)
    bench(-10.441,1.48,.09,pi/2)
    for z in [2.928,-2.945]: flowerbed(-7.403,1.48,z,3.156,pi/2)
    for z in [-6,0,6]:
        for x in [-6,0,6]:
            lamp(x,6.318,z,218,'f9f9ff',1.06)

def star(r,mat='gold'):
    # Folded metal with a raised center.
    points=[(0,0,r*.17)]
    for i in range(10):
        radius=r if i%2==0 else .44*r
        points.append((-radius*sin(i*pi/5),radius*cos(i*pi/5),.021))
    mesh(mat,points,[[0,i+1,1+(i+1)%10] for i in range(10)],[(0,0)]*11)

def pleats(w,h,c):
    u,v=np.meshgrid(np.linspace(0,1,mm(w*24)),np.linspace(0,1,mm(h*6)))
    a=u*TAU*mm(w/.32)+.33*np.sin(v*6)
    points=np.stack(((u-.5)*w,v*h+.042*np.cos(a),.106*np.sin(a)+.045*np.sin(a*2)),axis=-1)
    grid('silk',points,np.stack((u*w,v*h),axis=-1),c)

def marquee(w,y):
    # Scalloped velvet valance and a gold cord.
    u,v=np.meshgrid(np.linspace(-1,1,62),np.linspace(0,1,18))
    hem=y-.746*np.cos(u*pi/2)
    a=16*v+2*np.sin(u*3)
    pts=np.stack((u*w/2,hem+v*(y+1.12-hem),.18+.094*np.sin(a)),axis=-1)
    grid('silk',pts,np.stack((u*w,v*2),axis=-1),'b52139')
    for i in range(61):
        p,q=pts[0,i],pts[0,i+1]
        rod('gold',p,q,.032)
        if i%3==0: ball('gold',*p,.04,.113,.04,n=6)

def audience_row(x,z,n):
    with at(x,0,z):
        solid('seats',0,0,0,n*.875,1.18,.812,'8b2033')
        for i in range(n):
            with at((i-(n-1)/2)*.875,0,0):
                for s in [-1,1]:
                    block('walnut',s*.373,.331,0,.099,.654,.593,step=.35)
                    block('brass',s*.373,.693,-.031,.118,.074,.624)
                    block('leather',s*.373,.744,-.049,.119,.052,.654,'ba6e60')
                roundbox('silk',0,.466,-.08,.72,.167,.646,.077,'b82940')
                with at(0,.841,.293,.123,'x'):
                    roundbox('walnut',0,0,0,.83,.802,.172,.078)
                    roundbox('silk',0,.022,-.081,.781,.784,.168,.083,'b82940')
                    roundbox('silk',0,.03,.063,.76,.696,.124,.061,'a9273a')
                    block('brass',0,.246,.13,.185,.092,.012)
                    for j in range(3): ball('brass',.233*(j-1),.065,.128,.021,n=5)

def vanity(x,z,a):
    with at(x,0,z,a):
        solid('dresser',0,0,0,3.019,.892,.797,'482919')
        block('walnut',0,.449,0,3.019,.881,.772,step=.27)
        block('marble',0,.894,0,3.089,.091,.816,step=.15)
        for k in [-1,0,1]:
            for y in [.18,.47,.74]:
                block('panel',k,.01+y,.404,.936,.228,.062,step=.37)
                ball('gold',k,y,.465,.05,n=6)
        for s in [-1,1]:
            with at(s*.745,1.871,-.28):
                block('paint',0,0,0,1.346,1.77,.147,'628892',.112)
                frame('gold',0,0,.107,1.41,1.798,.105,.089)
                for t in [-1,1]:
                    for i in range(6): ball('light',t*.652,i*.316-.791,.218,.065,n=7)
                for i in range(3): ball('light',.301*(i-1),.84,.216,.065,n=7)
                lamp(0,.372,.61,78,'ffd589',.42,.258)
        for i in range(9):
            x=rand(-1.28,1.28)
            if i%3==1: bottle(x,.944,.04,pick(['916439','273233','88253c']))
            else:
                cyl('paint',x,1.054,.191,.076,.219,12,pick(['d6d5bd','da7081','c6afb3']))
                cyl('brass',x,1.179,.191,.051,.035)
        chair(.34,0,.974,pi+.136)

def theatre():
    h=9.02
    edge_walls(h)
    floor(24,24,'parquet',None,.096)
    ceiling(24,24,h,6)
    with at(0,0,12,pi):
        wall(24,h,'claret')
        for i in range(5):
            with at((i-2)*4.7,0,0):
                art(2.16,2.426,(i+2)%6,2.364,True)
                with at(0,6.6,.096): star(.58)
        for x in [-7.2,-2.36,2.36,7.2]:
            with at(x,0,0): sconce(2.33,91)
    # A painted sky behind the piano, with hanging stars and a crescent.
    with at(0,0,-12):
        wall(24,h,'teal')
        with at(0,1.55,.29): pleats(16.43,7.402,'2b3a78')
        for i in range(49):
            x,y=rand(-7.018,7.018),rand(2.56,8.094)
            if abs(x)<1.67 and 3.5<y<6.88: continue
            with at(x,y,.578,rand(-.4,.4),'z'): star(rand(.067,.27),'light' if i%3 else 'gold')
        with at(.07,5.184,1.18,-.34,'z'):
            a,v=np.meshgrid(np.linspace(-pi/2,pi/2,55),np.linspace(0,1,6))
            xx=-1.574*np.cos(a)*(1-v*.7)
            yy=1.574*np.sin(a)
            grid('light',np.stack([xx,yy,.13*np.sin(v*pi)],axis=-1),np.stack((a,v),axis=-1))
            ring_pts=np.stack([xx[0],yy[0],.02+0*xx[0]],axis=-1)
            for i in range(54): rod('gold',ring_pts[i],ring_pts[i+1],.036)
            with at(.091,-.135,0): star(.472)
            lamp(-.72,.026,.29,166,'ffeaa7',.54,1.3)
    # Raised stage and proscenium.
    solid('stage',0,0,-8.222,16.531,1.604,7.555,'602d1c')
    block('walnut',0,.794,-8.222,16.531,1.592,7.555,step=.33)
    plane('parquet',0,1.605,-8.222,16.531,7.555,.083,orientation='floor')
    for x in [-7.12,-2.41,0,2.41,7.12]:
        frame('brass',x,.772,-4.417,2.219,1.15,.048,.065)
        with at(x,.794,-4.365): star(.294)
    for y in (.059,1.518): block('gold',0,y,-4.43,16.61,.083,.15)
    for i in range(17):
        x=(i-8)*.417
        block('lacquer',x,1.69,-4.585,.307,.183,.249)
        ball('light',x,1.807,-4.561,.12,.085,.12,n=8)
        if i%3==0: lamp(x,1.948,-4.444,35,'ffb767',.17,.54)
    with at(0,1.607,-5.921):
        drape(15.09,7.21,'a11534')
        for i in [-1,0,1]:
            with at(i*5.132,0,.79): marquee(5.17,6.21)
    with at(0,1.605,0): piano(-2.688,-8.536,.255)
    with at(1.43,1.605,-6.14):
        cyl('lacquer',0,.042,0,.27,.078,22)
        rod('silver',(0,.061,0),(0,1.58,0),.024)
        roundbox('silver',0,1.638,0,.198,.298,.186,.08)
        for i in range(6): block('lacquer',0,1.557+i*.034,.093,.149,.012,.014)
    for s in [-1,1]:
        with at(4.752*s,0,-1.64): stairs(2.242,9,1.605,2.829)
        with at(s*7.936,0,-4.434): column(h,.451)
        for x in [s*2.813,s*5.935]: lamp(x,5.284,-7.153,583,'aecaff' if x<0 else 'ffd296',.805)
        with at(s*6.941,0,-6.01):
            solid('curtain',0,1.604,0,1.356,6.89,.761,'84132c')
        # Box seats overlook a side gallery with mirrors and costumes.
        with at(s*12,0,0,-s*pi/2):
            wall(24,h,'claret')
            for tx in [-9.89,-4.979,0,4.979,9.89]:
                with at(tx,0,.049): sconce(2.671,99)
                with at(tx,0,.061): art(2.799,2.927,(round(tx)+6)%6,6.415,True)
        with at(s*10.386,0,2):
            ceiling(3.238,20,3.846)
        for z in [8.44,2.32,-3.82]:
            with at(s*8.766,0,z,-s*pi/2):
                block('walnut',0,3.791,-1.58,5.018,.412,3.18,step=.54)
                block('brass',0,3.959,.034,5.086,.096,.231)
                with at(0,4.022,0): railing(4.98,False)
                with at(0,4.01,-.4): drape(4.916,4.832,'a2162c')
                for i in [-1,1]:
                    with at(i*2.445,0,0): column(3.672,.243)
                lamp(0,5.223,-1.66,242,'ffc385',.426)
        vanity(s*11.37,-7.673,-s*pi/2)
        with at(s*10.562,0,0,-s*pi/2): laundry(0,0)
        sofa(s*11.415,0,6.79,-s*pi/2)
        pot(s*10.989,0,9.715)
        for z in [-9.362,-4.239,2.823,7.42]: lamp(s*10.093,3.03,z,172,'ffe9cc',.484)
        for x in [3.351,6.372]:
            for z in [.593,2.446,5.494,7.379]: audience_row(s*x,z,3)
    # Velvet runners and brass edging.
    for x,w in [(0,2.65),(-4.901,.502),(4.901,.502)]:
        plane('silk',x,.014,5.17,w,13.109,.115,.672,'8d1930',orientation='floor')
        for t in [-1,1]: block('brass',x+t*(w*.5-.062),.016,5.17,.043,.012,13.105,step=.672)
    for z in [2.064,8.14]:
        with at(0,0,z): chandelier(h,3.22,1.382)
        for x in [-5.63,5.63]: lamp(x,4.422,z,385,'ffc7ad',.85)
    lamp(.02,4.3,-1.922,505,'ffdeb3',.916)

def platform_clock(r):
    # Brass rim, enamel dial and a second hand with counterweight.
    with at(0,0,0,pi/2,'x'):
        cyl('iron',0,0,0,r,.273,56)
        ring('gold',0,.142,0,r*.961,.056,n=58)
        cyl('light',0,.152,0,r*.93,.019,55)
        ring('walnut',0,.176,0,r*.816,.014,n=54)
        for j in range(60):
            with at(0,0,0,j*pi/30):
                block('lacquer',0,.189,.855*r,.023 if j%5 else .069,.012,.09*r if j%5 else .21*r)
        for theta,length,thickness,m in [(-.98,.51,.069,'lacquer'),(.86,.735,.049,'lacquer'),(2.84,.821,.018,'paint')]:
            with at(0,.222,0,theta):
                block(m,0,0,-r*length*.4,thickness,.023,r*length*1.2,'a41e19' if m=='paint' else 'ffffff')
                if m=='paint': ball(m,0,0,r*.199,.043,tint='bf4629',n=7)
        cyl('gold',0,.241,0,.063,.071,12)

def suitcase(x,y,z,c,a=0):
    with at(x,y,z,a):
        solid('case',0,0,0,1.08,.712,.444,c)
        roundbox('paint',0,.352,0,1.08,.692,.424,.062,c)
        block('walnut',0,.352,0,1.094,.698,.05)
        for s in [-1,1]:
            block('leather',s*.301,.352,0,.109,.707,.443,'9c6443')
            block('gold',s*.302,.562,.225,.129,.135,.022)
            block('walnut',s*.302,.556,.248,.082,.084,.013)
            block('brass',s*.149,.746,0,.037,.111,.063)
            for t in [-1,1]:
                for j in [0,1]:
                    block('brass',s*.461,.067+j*.581,.193*t,.132,.113,.048)
        rod('walnut',(-.18,.79,0),(.18,.79,0),.033)
def baggage(x,z,a):
    with at(x,0,z,a):
        solid('cart',0,0,0,1.546,.358,2.52,'483825')
        for s in [-1,1]:
            for t in [-1,1]:
                with at(.61*s,.176,.94*t,pi/2,'z'):
                    cyl('lacquer',0,0,0,.17,.13,14)
                    cyl('brass',0,0,0,.08,.144,14)
            rod('brass',(.721*s,.295,-1.16),(.721*s,1.392,-1.16),.036)
        rod('brass',(-.72,1.392,-1.16),(.72,1.392,-1.16),.042)
        block('panel',0,.313,0,1.534,.122,2.48,step=.272)
        for j in range(4):
            for i in range([2,3,1,1][j]):
                suitcase(rand(-.097,.097),.365+i*.709,-.817+j*.547,pick(['803438','844e28','b47945','354351','688263','512f20']),rand(-.073,.073))

def carriage():
    # The sides sit on the platform edge. Each window is recessed between raised rails.
    green='146251'
    solid('train',-9.886,0,-1.645,4.223,4.21,20.78,'154a41')
    block('paint',-9.94,1.914,-1.69,4.01,3.717,20.598,green,step=.165)
    roundbox('silver',-9.944,3.864,-1.72,4.285,.691,20.977,.331,'918c83',.36)
    for i in range(-4,5): block('iron',-9.944,4.225,i*2.15-1.719,1.951,.144,1.136,step=.48)
    with at(-7.91,0,-1.7,pi/2):
        for h,t,c in [(.171,.349,'lacquer'),(.55,.062,'gold'),(1.472,.047,'gold'),(1.599,.034,'gold'),(3.355,.067,'gold'),(3.521,.115,'iron')]:
            block(c,0,h,.067,20.58,t,.105,step=.537)
        for i in range(-6,7):
            with at(i*1.562,0,.085):
                if abs(i) in [2,6]:
                    block('panel',0,1.84,.019,1.323,3.459,.094,step=.183)
                    frame('brass',0,1.867,.08,1.285,3.345,.052,.04)
                    block('glass',0,2.448,.086,.968,1.278,.012,'efb66d')
                    frame('walnut',0,2.461,.097,1.039,1.356,.081,.034)
                    frame('gold',0,.977,.089,.924,1.002,.03,.044)
                    rod('brass',(-.51,1.34,.154),(-.51,1.69,.154),.037)
                    for s in [-1,1]: rod('silver',(s*.71,.947,.174),(s*.71,2.239,.174),.026)
                    block('iron',0,.191,.157,1.352,.135,.28)
                else:
                    block('glass',0,2.494,.015,1.241,1.215,.063,pick(['d4ac7b','e9c38b','ffdc97','aa7f55']))
                    frame('brass',0,2.493,.062,1.371,1.378,.063,.086)
                    block('iron',0,2.942,.126,1.238,.031,.048)
                    block('walnut',0,2.487,.073,.043,1.235,.06)
                    for t in [-1,1]:
                        with at(t*.468,1.906,.096): pleats(.27,1.153,'b4273a')
                    frame('brass',0,1.037,.012,1.336,.767,.018,.036)
                    with at(0,1.03,.044): star(.192)
                    if i%2==0: lamp(0,2.715,.4,58,'ffdfa4',.68)
    with at(-9.885,0,8.644):
        for s in [-1,1]:
            block('glass',s*1.293,2.486,.011,.915,1.136,.045,'dc9f67')
            frame('gold',s*1.293,2.486,.036,1.006,1.259,.063,.049)
            ball('paint',1.281*s,1.01,.083,.162,tint='df3023')
            with at(1.296*s,.483,.247,pi/2,'x'): cyl('iron',0,0,0,.213,.377,12)
        block('walnut',0,1.687,.084,1.371,3.247,.267,step=.274)
        frame('brass',0,1.716,.243,1.338,3.227,.061,.118)
        block('glass',0,2.33,.241,.88,1.235,.031,'867353')
        frame('gold',0,2.33,.269,.926,1.281,.047,.048)

def ticket_office(z):
    with at(10.633,0,z,-pi/2):
        solid('kiosk',0,0,0,5.69,4.26,2.71,'345554')
        block('iron',0,1.889,0,5.716,3.734,2.744,step=.269)
        block('panel',0,.622,1.273,5.68,1.204,.389,step=.22)
        block('marble',0,1.23,1.425,5.864,.137,.487,step=.253)
        block('brass',0,3.263,1.343,5.794,.064,.187)
        block('iron',0,3.849,.034,5.994,.239,3.019,step=.46)
        block('brass',0,4,.034,6.017,.077,3.031)
        for i in range(-1,2):
            with at(i*1.869,0,1.397):
                block('glass',0,2.224,.01,1.314,1.635,.02,'916849')
                frame('brass',0,2.227,.041,1.412,1.703,.072,.061)
                frame('brass',0,.632,.084,1.584,.849,.023,.049)
                for j in range(11): block('iron',j*.119-.595,2.375,.049,.032,1.334,.034)
                block('brass',0,1.712,.082,1.315,.038,.05)
                ball('light',0,3.51,.302,.138)
                lamp(0,3.47,.513,69,'ffcf7e',.25,.58)
def station():
    h=9.64
    roof=lambda x:h-.0251*x*x
    edge_walls(h)
    floor(24,24,'marble',None,.096)
    with at(-9.83,.014,0):
        plane('onyx',0,0,0,4.31,24,.144,orientation='floor')
        for s in [-1,1]:
            block('silver',s*.968,.028,0,.097,.083,23.91)
        plane('paint',2.847,.001,0,.122,24,.25,tint='e9ab37',orientation='floor')
        for i in range(-19,20):
            block('paint',2.49,.004,i*.613,.257,.012,.41,'cf9a34')
    # A twilight sky of blue glass panes under riveted steel ribs.
    for i in range(20):
        x=i*1.2-12
        with at(x+.6,0,0):
            roof_limit(1.202,24,roof(abs(x+.6)+.6)-.28)
        a,b=np.meshgrid(np.linspace(x,x+1.2,5),np.linspace(-12,12,17))
        pts=np.stack([a,roof(a),b],axis=-1)
        grid('glass',pts,np.stack([a,b],axis=-1),pick(['234772','335e85','2c557c','2e577d']))
        rod('iron',(x,roof(x),-12),(x,roof(x),12),.065)
    for i in range(17):
        z=i*1.5-12
        for j in range(20):
            x=j*1.2-12
            rod('iron',(x,roof(x)-.096,z),(x+1.2,roof(x+1.2)-.096,z),.073 if i%4 else .163)
            if i%4==0:
                rod('iron',(x,roof(x)-.92,z),(x+1.2,roof(x+1.2)-.92,z),.069)
                rod('iron',(x,roof(x)-.84,z),(x+1.2,roof(x+1.2)-.11,z),.05)
                rod('brass',(x,roof(x)-.103,z),(x+1.2,roof(x+1.2)-.945,z),.02)
    for x in [-5.922,6.451]:
        for z in [-6,0,6]:
            with at(x,0,z):
                height=roof(x)-.747
                solid('pillar',0,0,0,.618,height,.62,'294746')
                lathe('iron',0,0,0,[(0,.431),(.426,.411),(.547,.292),(.682,.216),(height-1.6,.161),(height-.16,.272),(height,.42)],18)
                for y in [.531,1.411,height-1.196,height-.362]: ring('brass',0,y,0,.265 if y!=1.411 else .211,.033)
                for j in [-1,1]:
                    rod('iron',(0,height-2.37,0),(j*1.625,roof(x+j*1.625)-.878,0),.074)
                    rod('iron',(0,4.705,0),(0,6.249,1.92*j),.063)
                    with at(0,0,0,j*pi/2):
                        with at(0,0,.132): sconce(2.729,83)
        rod('iron',(x,6.257,-12),(x,6.257,12),.114)
    for s in [-1,1]:
        with at(0,0,-12*s,0 if s==1 else pi):
            block('panel',0,2.29,-.063,24,4.683,.169,step=.254)
            for x in range(-12,13,2):
                block('iron',x,2.238,.075,.082,4.53,.168)
                if x<12:
                    frame('brass',x+1,.536,.083,1.78,.842,.037,.036)
                    x1=x+2
                    h1,h2=roof(x)-.097,roof(x1)-.097
                    mesh('glass',[(x,4.53,0),(x1,4.53,0),(x1,h2,0),(x,h1,0)],[[0,1,2],[0,2,3]],[(0,0)]*4,'427ba0')
                    block('iron',x+1,5.51,.02,1.98,.056,.076)
                rod('iron',(x,4.482,0),(x,roof(x)-.056,0),.068)
            block('iron',0,4.559,0,24,.238,.47)
            block('gold',0,1.056,.058,24,.033,.125)
            for j in range(-2,3):
                with at(j*4,0,.064):
                    art(2.188,2.432,(j+2+s)%6,2.741,True)
                with at(j*4+1.922,0,.064): sconce(2.581,89)
        with at(12*s,0,0,-s*pi/2):
            wall(24,6.222,'teal')
            for j in [-8.9,.278,9.697]:
                with at(j,0,.05): art(2.216,2.515,2,2.481,True)
        ticket_office(s*5.484)
    carriage()
    # Hanging station clock and porcelain pendant lights.
    with at(.336,5.698,-1.936):
        rod('iron',(0,.829,0),(0,3.892,0),.062)
        with at(0,0,.12): platform_clock(1.116)
        with at(0,0,-.12,pi): platform_clock(1.116)
        for s in [-1,1]:
            rod('iron',(s*.726,.758,0),(s*1.52,3.754,0),.048)
    for x in [-3.565,3.783,9.49]:
        for z in [-8.98,-3.124,3.261,8.968]:
            with at(x,0,z):
                y=5.789 if x<7 else 5.065
                rod('iron',(0,roof(x),0),(0,y,0),.024)
                lathe('iron',0,y,0,[(-.162,.414),(-.091,.414),(.156,.18),(.254,.095),(.343,.067)],24)
                ring('brass',0,y-.167,0,.422,.026)
                ball('light',0,y-.224,0,.269,.17,.269,n=18)
                lamp(0,y-.508,0,431 if x<7 else 229,'ffd69a',.546,1.135)
    for z in [-7.87,1.738,8.385]: lamp(.135,7.091,z,1078,'7aaeff',1.604)
    for z in [-8.49,-1.915,5.473]: lamp(-6.595,4.705,z,316,'91bdf6',.779)
    # Luggage, waiting benches and a raised lounge.
    for z in [4.266,-3.543]:
        bench(3.21,0,z,pi/2)
        bench(3.951,0,z,-pi/2)
        pot(3.514,0,z-1.733)
        suitcase(2.488,0,z-.093,'8b4730',-.59)
    for z in [2.335,8.452]:
        bench(-3.623,0,z,-pi/2)
        suitcase(-2.885,0,z-.712,'33434d',.215)
    for x,z,a in [(-3.497,-4.237,.137),(6.994,3.563,pi/2),(-5.448,10.384,pi/2),(-.616,.627,-1.35),(7.648,-8.926,.16)]:
        baggage(x,z,a)
    for x,z,a in [(6.452,10.912,.58),(7.445,-.947,-.46),(3.43,8.532,.09),(-3.945,5.116,-.11),(-3.172,-7.365,-.52)]:
        suitcase(x,0,z,'69332d',a)
    with at(1.25,0,-10.288):
        solid('lounge',0,0,0,8.77,1.313,3.376,'5b341d')
        block('walnut',0,.636,0,8.768,1.276,3.376,step=.21)
        block('panel',0,1.274,0,8.85,.074,3.39,step=.178)
        carpet(.15,1.315,.286,6.96,2.599)
        for s in [-1,1]:
            with at(2.856*s,1.31,1.58): railing(3.031)
            with at(4.302*s,1.31,.014,pi/2): railing(3.073)
            sofa(2.039*s,1.313,-.784)
        pot(0,1.313,-.641)
    with at(1.247,0,-6.12): stairs(2.448,7,1.313,2.528)

if __name__=='__main__':
    args=sys.argv[sys.argv.index('--')+1:]
    scenes={'manor':manor,'library':library,'orangery':orangery,'theatre':theatre,'station':station}
    output=ROOT/'src'/'interiors.json'
    data=json.loads(output.read_text()) if output.exists() else {}
    for key in args[1:] or scenes:
        reset()
        scenes[key]()
        data[key]=export(key,int(args[0]))
    output.write_text(json.dumps(data,separators=(',',':'))+'\n')
