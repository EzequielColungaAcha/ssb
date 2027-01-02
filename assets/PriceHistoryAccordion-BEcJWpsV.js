import{c as m,r,j as t,h as y,d as h}from"./index-raZQ0JRO.js";import{ay as j,at as v,au as C,av as w,aw as N,aB as k,ax as P}from"./chart-OA_U1MK9.js";import{C as b}from"./plus-B6z4CQgA.js";/**
 * @license lucide-react v0.344.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const E=m("Pen",[["path",{d:"M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z",key:"5qss01"}]]);/**
 * @license lucide-react v0.344.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const L=m("Save",[["path",{d:"M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z",key:"1owoqh"}],["polyline",{points:"17 21 17 13 7 13 7 21",key:"1md35c"}],["polyline",{points:"7 3 7 8 15 8",key:"8nz8an"}]]);function M({entityType:n,entityId:i,field:l,label:u}){const[s,x]=r.useState(!1),[e,c]=r.useState(null);r.useEffect(()=>{if(!s)return;let a=!1;return(async()=>{await h.init();const o=await h.getAllByIndex("price_history","entity_id",i);a||c(o.filter(d=>d.entity_type===n&&d.field===l))})().catch(o=>{console.error(o),a||c([])}),()=>{a=!0}},[s,i,n,l]);const f=e&&e.length>0?j(e,null).map((a,p)=>({index:p,value:a.value})):[];return t.jsxs("div",{className:"mt-3",children:[t.jsxs("button",{type:"button",onClick:()=>x(a=>!a),className:"w-full flex items-center justify-between gap-2 py-2 text-sm font-medium",style:{color:"var(--color-text)"},children:[t.jsx("span",{children:u}),t.jsx(b,{size:16,className:`transition-transform ${s?"rotate-180":""}`})]}),s&&t.jsx("div",{className:"pt-1",children:e===null?t.jsx("p",{className:"text-xs opacity-60",children:"Cargando..."}):e.length===0?t.jsx("p",{className:"text-xs opacity-60",children:"Todavía no hay historial"}):t.jsx(v,{config:{value:{label:"Precio",color:"var(--color-primary)"}},className:"aspect-auto h-16 w-full",children:t.jsxs(C,{data:f,children:[t.jsx(w,{hide:!0,domain:["dataMin","dataMax"]}),t.jsx(N,{content:t.jsx(k,{formatter:a=>y(Number(a))})}),t.jsx(P,{type:"stepAfter",dataKey:"value",stroke:"var(--color-primary)",strokeWidth:2,dot:!1})]})})})]})}export{E as P,L as S,M as a};
