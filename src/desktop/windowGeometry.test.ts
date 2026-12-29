import { describe,it,expect } from 'vitest'
import {canQuarter,snapAtEdge,fitWindow,dockWindow,resizeEdges,resizeWindow,validGeometry,saveGeometry,readGeometry} from './windowGeometry'
describe('window geometry',()=>{
 it('fits a narrow viewport without mutating the preferred dimensions',()=>{
  const g={x:600,y:400,width:850,height:570}
  expect(fitWindow(g,420,560)).toEqual({x:12,y:48,width:396,height:464})
  expect(g.width).toBe(850)
 })
 it('docks independently and bounds invalid cached geometry',()=>{
  expect(dockWindow('right',1280,900).x).toBeGreaterThan(640)
  expect(validGeometry({x:0,y:0,width:Infinity,height:4})).toBeUndefined()
 })
 it('bounds presentation history and safely handles invalid storage',()=>{
  let raw='{}';const store={getItem:()=>raw,setItem:(_key:string,value:string)=>{raw=value}}
  for(let i=0;i<40;i++)saveGeometry(String(i),{x:0,y:0,width:640,height:480},store)
  expect(Object.keys(JSON.parse(raw))).toHaveLength(32)
  expect(readGeometry('39',store)?.width).toBe(640)
  raw='bad';expect(readGeometry('39',store)).toBeUndefined()
 })
})

describe('window tiling above the Dock',()=>{
 // The frame supplies the desktop layer bottom plus fitWindow's 48px bottom margin.
 it.each([[1440,900],[1280,720],[1024,636],[1025,637]])('leaves 12px gutters across all four corners at %i × %i',(w,screenHeight)=>{
  const h=screenHeight-96+48
  expect(canQuarter(w,h)).toBe(true)
  const left=dockWindow('top-left',w,h), right=dockWindow('top-right',w,h)
  const bottom=dockWindow('bottom-left',w,h), last=dockWindow('bottom-right',w,h)
  expect(left).toEqual({x:12,y:48,width:(w-36)/2,height:(h-108)/2})
  expect(left.height).toBeGreaterThanOrEqual(240)
  expect(right).toEqual({...left,x:left.x+left.width+12})
  expect(bottom).toEqual({...left,y:left.y+left.height+12})
  expect(last).toEqual({...right,y:bottom.y})
  expect(last.x+last.width).toBe(w-12)
  expect(last.y+last.height).toBe(screenHeight-96)
  expect(snapAtEdge(20,44,w,h)).toBe('top-left')
  expect(snapAtEdge(w-20,44,w,h)).toBe('top-right')
  expect(snapAtEdge(20,h-48,w,h)).toBe('bottom-left')
  expect(snapAtEdge(w-20,screenHeight-1,w,h)).toBe('bottom-right')
  expect(snapAtEdge(w/2,44,w,h)).toBe('fill')
  expect(snapAtEdge(w/2,45,w,h)).toBeNull()
 })

 it.each([[1024,635],[800,600]])('uses a full-height half instead of two short rows at %i × %i',(w,screenHeight)=>{
  const h=screenHeight-48
  expect(canQuarter(w,h)).toBe(false)
  for(const side of ['left','right'] as const){
   const half=dockWindow(side,w,h)
   expect(half.height).toBe(screenHeight-144)
   for(const row of ['top','bottom'] as const){
    expect(dockWindow(`${row}-${side}`,w,h)).toEqual(half)
    expect(snapAtEdge(side==='left'?0:w,row==='top'?0:screenHeight,w,h)).toBe(side)
   }
  }
 })

 it('cannot split a narrow viewport and fits even smaller bounds than the minimum size',()=>{
  expect(canQuarter(599,900)).toBe(false)
  expect(snapAtEdge(0,0,599,900)).toBeNull()
  expect(dockWindow('bottom-right',250,200)).toEqual({x:12,y:48,width:226,height:104})
  expect(dockWindow('top-left',599,900)).toEqual(dockWindow('fill',599,900))
 })
})

describe('anchored resize',()=>{
 const g={x:200,y:180,width:640,height:480}
 it.each([
  ['n',      200,152,640,508],
  ['s',      200,180,640,452],
  ['w',      236,180,604,480],
  ['e',      200,180,676,480],
  ['nw',     236,152,604,508],
  ['ne',     200,152,676,508],
  ['sw',     236,180,604,452],
  ['handle', 200,180,676,452],
 ] as const)('applies only the axes selected by %s to a diagonal pointer move', (edge,x,y,width,height) => {
  const delta={left:36,right:36,top:-28,bottom:-28}
  expect(resizeWindow(g,delta,resizeEdges[edge],1280,900)).toEqual({x,y,width,height})
 })
 it('anchors mixed corners at both limits without changing the starting frame',()=>{
  const delta={left:-2000,right:-2000,top:2000,bottom:2000}
  expect(resizeWindow(g,delta,resizeEdges.ne,1280,900)).toEqual({x:200,y:420,width:280,height:240})
  expect(resizeWindow(g,delta,resizeEdges.sw,1280,900)).toEqual({x:12,y:180,width:828,height:672})
  expect(g).toEqual({x:200,y:180,width:640,height:480})
 })
 it('keeps opposite edges fixed at min size and viewport bounds',()=>{
  expect(resizeWindow(g,{left:1000,top:1000,right:0,bottom:0},{left:true,top:true},1280,900)).toEqual({x:560,y:420,width:280,height:240})
  expect(resizeWindow(g,{left:-1000,top:-1000,right:0,bottom:0},{left:true,top:true},1280,900)).toEqual({x:12,y:48,width:828,height:612})
 })
 it('respects right and bottom bounds and a tiny viewport',()=>{
  expect(resizeWindow(g,{left:0,top:0,right:1000,bottom:1000},{right:true,bottom:true},1280,900)).toEqual({x:200,y:180,width:1068,height:672})
  expect(resizeWindow(g,{left:500,top:500,right:0,bottom:0},{left:true,top:true},250,220)).toEqual(fitWindow(g,250,220))
 })
})
