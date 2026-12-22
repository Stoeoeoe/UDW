import bpy as b, json,math,os
from mathutils import Vector
from pathlib import Path
K=Path(b.data.filepath).parents[1];R=K.parents[2]
A=json.load(open(R/'kits/hades.kit.json'))['appearance'];B=json.load(open(R/'buildings/hades_court.building.json'))['massing']
D=b.data;S=b.context.scene;L=S.collection.objects
for o in list(D.objects):o.hide_render=True
for m in D.materials:
 if m.name.startswith('painted'):
  t=m.node_tree;bs=t.nodes.get('Principled BSDF');tex=next(n for n in t.nodes if n.type=='TEX_IMAGE')
  t.links.new(tex.outputs[0],bs.inputs['Emission Color']);bs.inputs['Emission Strength'].default_value=.25
def put(n,x,y,z,rot=0):
 o=D.objects[n].copy();L.link(o);o.location=(x-8.5,6-y,z);o.hide_render=False;o.rotation_euler.z=rot;return o
def tex(n):
 if n in D.materials:return D.materials[n]
 m=D.materials.new(n);m.use_nodes=True;t=m.node_tree;bs=t.nodes.get('Principled BSDF');im=t.nodes.new('ShaderNodeTexImage');im.image=D.images.load(str(R/'materials/hades_garnet.png' if n=='garnet' else K/('details/'+n+'.png')));im.interpolation='Closest';t.links.new(im.outputs[0],bs.inputs['Base Color']);t.links.new(im.outputs[1],bs.inputs['Alpha'])
 if n!='garnet':t.links.new(im.outputs[0],bs.inputs['Emission Color']);bs.inputs['Emission Strength'].default_value=1.4
 return m
def quad(v,n,uv):
 m=D.meshes.new(n);m.from_pydata(v,[],[[0,1,2,3]] if len(v)==4 else [[0,1,2]]);m.materials.append(tex(n));u=m.uv_layers.new()
 for i,p in enumerate(uv):u.data[i].uv=p
 o=D.objects.new(n,m);L.link(o);return o
def box(x,y,z,w,d,h,n):
 b.ops.mesh.primitive_cube_add(size=1,location=(x,y,z+h/2));o=b.context.object;o.dimensions=w,d,h;b.ops.object.transform_apply(location=False,rotation=False,scale=True);o.data.materials.append(D.materials['hades:'+n]);return o
for f in B['features']:
 for p in next(m for m in A['modules'] if m['id']==f['module'])['pieces']:put(p['piece'],f['x']+p['x'],f['y']+p['y'],p['up'],p['turn']*math.pi/2)
box(0,1.5,0,5,3,4,'basalt')
for z,w,h,n in [(0,.11,.44,'ashlar'),(.44,.12,.07,'copper'),(3.72,.1,.25,'obol'),(3.97,.1,.08,'iron')]:box(0,1.5,z,5+w*2,3+w*2,h,n)
for p in B['windows']+[B['entrance']]:
 side=p['side'];rx,ry,rot={'south':(0,1,0),'north':(0,-1,math.pi),'west':(-1,0,-math.pi/2),'east':(1,0,math.pi/2)}[side];x=p['x']+.5+rx*.5;y=p['y']+.5+ry*.5;z=p.get('bottom',0);n={'small':'slit','large':'inferno','medium':'lancet',None:'lock'}[p.get('size')]
 w,h=[i/16 for i in next(d for d in json.load(open(K/'manifest.json'))['sprites'] if d['id']==n)['pixels']]
 o=put('door_surround_styx' if n=='lock' else 'window_surround_styx',x,y,z,rot);o.scale=(w,1,(h+.17)/2.31 if n=='lock' else h)
 if n=='lock':z+=.15
 def sprite(id,x,y,z,w,h):
  q=quad([(-w/2,0,0),(w/2,0,0),(w/2,0,h),(-w/2,0,h)],id,[(0,0),(1,0),(1,1),(0,1)]);q.location=(x-8.5+rx*.025,6-y-ry*.025,z);q.rotation_euler.z=rot
 sprite(n,x,y,z,w,h)
ground=box(0,0,-.22,200,200,.22,'ashlar')
g=D.materials.new('Studio');g.use_nodes=True;g.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.058,.051,.079,1);g.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value=1;ground.data.materials[0]=g
def light(kind,loc,e,col,r):
 d=D.lights.new(kind,kind);o=D.objects.new(kind,d);L.link(o);o.location=loc;d.energy=e;d.color=col
 if kind=='SUN':d.angle=.12;o.rotation_euler=(-Vector(loc)).to_track_quat('-Z','Y').to_euler()
 else:d.shadow_soft_size=r
light('SUN',(-6,-6,10),2.7,(1,.82,.72),0)
for s in [-1,1]:
 light('POINT',(s*3,-4,2.05),125,(1,.08,.01),.5)
 light('POINT',(s*2,.5,4.65),85,(1,.035,.008),.4)
light('POINT',(0,-2.1,2.4),145,(1,.18,.04),.4)
S.world=D.worlds.new('Gloom');S.world.color=(.36,.32,.45)
S.render.engine='CYCLES';S.cycles.samples=24;S.cycles.use_denoising=False;S.cycles.max_bounces=2;S.view_settings.view_transform='Standard'
cam=D.cameras.new('Study');o=D.objects.new('Study',cam);L.link(o);S.camera=o;cam.type='ORTHO';cam.ortho_scale=19.0
S.render.resolution_x=1240;S.render.resolution_y=960;S.render.resolution_percentage=100
for name,pos in [('Temple',(7,-30,11)),('Oblique',(-21,24,20))]:
 o.location=pos;o.rotation_euler=(Vector((0,0,4.94))-o.location).to_track_quat('-Z','Y').to_euler()
 S.render.filepath=str(Path.cwd()/(name+'.png'));b.ops.render.render(write_still=True)
