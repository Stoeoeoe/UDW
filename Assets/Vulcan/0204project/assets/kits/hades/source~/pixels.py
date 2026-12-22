"""Run with Python 3 from any directory. Palette-index formulas at 16 px/tile."""
from pathlib import Path
import json,zlib,struct,random
K=Path(__file__).resolve().parents[1]
R=K.parents[2]
P='090812 14121f 23202e 383444 504857 706278 361120 590b1e 920b25 cc0c25 ff1b19 ff5024 ffb43d fff1a4 66312b a45836 e49548 ffd381'.split()
def save(path,w,h,fn):
 raw=b''.join(b'\0'+b''.join((bytes.fromhex(P[c])+b'\xff') if (c:=fn(x,y))!=None else bytes(4) for x in range(w)) for y in range(h))
 u=lambda i:struct.pack('>I',i)
 chunk=lambda t,d:u(len(d))+t+d+u(zlib.crc32(t+d))
 path.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',u(w)+u(h)+bytes([8,6,0,0,0]))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b''))
def mat(id,cat,w,h,b,f,**extra):
 p='materials/hades_'+id
 d=dict(formatVersion=1,id='hades:'+id,name='Hades · '+id.replace('_',' ').title(),category=cat,texture=p+'.png',tilePixels=[w,h],**extra)
 if b:d.update(borderPixels=1,inkedBorder=True)
 (R/(p+'.material.json')).write_text(json.dumps(d,indent=2))
 save(R/d['texture'],w+2*b,h+2*b,lambda x,y: (5 if y==0 or x==0 else 0) if b and (x in [0,w+1] or y in [0,h+1]) else f(x-b,y-b))
def rock(x,y):
 r=y//8; x=(x+[0,7,14,5,10,3,12,6][r])%64
 i,j=x%16,y%8
 v=2+int((r*7+x//16*3)%5<2)
 if i==0 or j==7:return 1
 if j==0 and 1<i<14:return v+1
 if (i+2*j+r)%17<3 and j in (3,4):return v-1
 return v
mat('basalt','wall',64,64,0,rock)
mat('ashlar','structure',32,32,1,lambda x,y:max(0,rock(x,y)-1))
mat('iron','structure',32,32,1,lambda x,y:[2,3,4,3,3,2,2,1][x%8] if y%16 else 1)
mat('copper','structure',32,32,1,lambda x,y:[14,16,15,15,15,14,14,1][y%8])
mat('cap','roof',32,32,1,lambda x,y: (16 if x%16==1 else 14) if x%16<3 else [1,7,8,9,8,7,6,1][y%8])
mat('obol','ornament',32,8,1,lambda x,y: (15 if y in (0,7) else [12,8,8,16,1,6,6,6,6,6,6,6][abs(x%8-4)+abs(y-4)]))
def roof(x,y):
 d=abs(x-24)+abs(y-24)
 return 8 if d in (12,35) else 1 if d in (11,13,34,36) else 3 if d%12==0 else 2
mat('garnet','roof',48,48,0,roof,ridgeCap='hades:cap')
def floor(x,y):
 a,b=x%16,y%16;d=abs(a-8)+abs(b-8)
 return 1 if min(a,b)==0 else 15 if d==3 else 7 if d<3 else 4 if min(a,b)==1 else 2+(x//16+y//16)%2
mat('ferry','floor',32,32,0,floor)
save(K/'painted/forge.png',144,8,lambda x,y:x//8)
sprites=[]
def sprite(id,cat,w,h,f):
 p='details/'+id+'.png'
 save(K/p,w,h,f)
 sprites.append(dict(id=id,category=cat,file=p,pixels=[w,h],sizeTiles=[w/16,h/16],anchorPixels=[w//2,h-1],placement='billboard' if cat=='clutter' else 'wall',filter='nearest'))
def pane(x,y):
 i=min(x,w-x-1);a=w//2-1-i; t=y-a
 if i==0 or y in (0,h-1):return 0
 if vent:return (4 if y==h-2 else 1 if y%3 else 0)
 if t<2:return 14 if t==1 else 1
 if t==2 or y==h-2:return 8
 if door:
  return 11 if a==0 else 9 if a==1 and abs(y-14)<6 else 15 if abs(y-14)+a==5 else 1 if a<4 else 2
 if abs(y-h//2)+a in (w//2-1,w//2):return 8 if a else 11
 return 11 if a==0 and abs(y-h//2)<h//3 else 7 if a==1 else 1
for id,w,h in [('slit',10,14),('lancet',14,18),('inferno',20,26),('grate',10,12),('lock',12,28)]:
 door=id=='lock';vent=id=='grate';sprite(id,'door' if door else 'window',w,h,pane)
def icon(id,cat,rows):
 rows=rows.split(); w=max(map(len,rows))
 sprite(id,cat,w,len(rows),lambda x,y:dict(zip('.#oxrRFYWaAg',[None,0,2,4,7,9,10,12,13,14,16,17]))[rows[y].ljust(w,'.')[x]])
icon('fork','ornament','A......A Aa....aA Aa....aA .Aa..aA. .aAAAAa. ...YY... ...AA... ..aAAa.. .######.')
icon('shackle','ornament','..#AA#.. ..#aa#.. ...Aa... ..aAAa.. .Aa..Aa. .A....a. .Aa..aa. ..aAAa.. ...Aa... ..aAAa.. ...aa...')
# District sign templates. Each letter is one pixel before scaling.
shades="""
.......ww.......
......wYYw......
.....wYggYw.....
.....wggggw.....
.....wg##gw.....
.....wg##gw.....
....wwg##gww....
...wwaggggaww...
..wwaaYggYaaww..
.wwaaagYYgaaaaw.
.wawaaagGgaaawa.
..w.aaagGgaaa.w.
....aagGGgga....
...aagGGGggaa...
..aagGG.GGggaa..
..ggG....GGgg...
"""
urn="""
......gggg......
.....gYYYYg.....
....aaaaaaaa....
......aYYa......
..gg..aYYa..gg..
.gYagaYYYYagaYg.
.gaagYYYYYYgaag.
..ggYrrrrrrYgg..
...gYRRggRRYg...
...gYRGYYGRYg...
...agRRggRRga...
....agrrrrga....
.....agYYga.....
......aYYa......
.....agggga.....
....ggYYYYgg....
"""
scales="""
.......YY.......
......YggY......
.......gg.......
..gggggYYggggg..
..g....gg....g..
.g.g...gg...g.g.
.g.g...gg...g.g.
g...g..gg..g...g
g...g..gg..g...g
YYYYY..gg..YYYYY
.aRa...gg...aRa.
.......gg.......
.......YY.......
......gYYg......
.....gggggg.....
....YYYYYYYY....
"""
P.extend(['b6ad9c','ece1bc','712532'])
def stamp(rows):
 return {(x,y):dict(zip('wgYa#rRG',[19,16,17,15,0,7,9,14]))[c] for y,row in enumerate(rows.split()) for x,c in enumerate(row) if c!='.'}
for name,rows,w,h,scale,base in [('psyche',shades,48,32,1,7),('lekythos',urn,64,64,3,2),('dikasterion',scales,80,48,2,7)]:
 ink=stamp(rows)
 def top(x,y):
  a,b=min(x,w-1-x),min(y,h-1-y);d=min(a,b)
  i=(x-w//2)//scale+8;j=(y-h//2)//scale+8
  if d==0:return 0
  if d in [1,5]:return 16 if y<h//2 else 15
  if d in [2,3,4]:
   u=(x if b<a else y)%8
   return 15 if (d==3 and u in [0,1,4,5] or d==2 and u in [1,2,3,4] or d==4 and u in [5,6,7,0]) else 1
  if (i,j) in ink:return ink[i,j]
  if (i-1,j-1) in ink or (i,j-1) in ink:return 0
  if abs(x-w//2)>8*scale+2:
   u=abs(a-9)+abs(y-h//2)
   if u==3:return 16
   if u<=2:return 9
  return base+(x//8+y//8)%2
 save(K/('painted/'+name+'.png'),w,h,top)
 sprite(name+'_seal','ornament',16,16,lambda x,y:ink.get((x,y)))
# Seamless pan and cover tiles with long raised ribs, slate slabs and a Greek key floor.
def pans(x,y):
 i=x%12;j=(y+(x//12%2)*6)%24
 v=[1,14,10,9,7,6,7,8,8,8,8,7][i]
 if i>4 and j==23:return 6
 if i>5 and j==22:return 9
 return v
mat('oxblood','roof',48,48,0,pans,fallLine=True,verticalCourses=True,ridgeCap='hades:cap')
def stone(x,y):
 a=x%16;b=y%16
 return 1 if a==15 or b==15 else 4 if a==0 or b==0 else 3 if (x//16+y//16)%2 else 2
mat('styx','roof',32,32,0,stone,ridgeCap='hades:cap')
mat('wine','roof',32,32,0,lambda x,y: [1,15,7,6,2,3,3,3,3,3,3,3,3,2,2,1][x%16] if y%16 else 1,verticalCourses=True,fallLine=True,ridgeCap='hades:cap')
mat('meander','floor',32,32,0,lambda x,y: (15 if ['11111110','10000010','10111010','10100010','10111110','10000000','11111111','00000000'][y][x%8]=='1' else 1) if y<8 else stone(x,y))
icon('wick','ornament','....R... ...RF... ..RFYR.. ..FYYF.. .#aggg#. ..#Aa#.. ...Aa... ..#AA#.. .#aaaa#.')
icon('mourning','ornament','gAAAAAAAAAAg .aRRRRRRRa.. .aRrrrrrRa.. .aRrAgArRa.. .aRagAgaRa.. .aRrAgArRa.. .aRrrrrrRa.. .aRRRRRRRa.. .aRrrrrrRa.. .aRr...rRa.. .a.......a..')
def bronze(x,y):
 a=min(x,11-x)
 if a==0 or y in (0,27):return 0
 if y in (2,23):return 16
 if abs(y-12)+abs(5-x)==4:return 17
 return [0,15,7,8,7,1][a]
sprite('bronze_gate','door',12,28,bronze)
sprite('amber_screen','window',14,18,lambda x,y:0 if x in (0,13) or y in (0,17) else 14 if (x+y)%6==0 or (x-y)%6==0 else 12 if y>9 else 10 if y>4 else 8)
if (K/'manifest.json').exists():
 d=json.loads((K/'manifest.json').read_text());d['sprites']=sprites;(K/'manifest.json').write_text(json.dumps(d,indent=2))
