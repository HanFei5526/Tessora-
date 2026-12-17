import {useState} from 'react'
async function request(path:string,body?:string){
  const r=await fetch('/tre/'+path,{method:body?'POST':'GET',body,headers:{'X-TRE':'1'}})
  if(!r.ok)throw Error(await r.text())
  return r
}
export function Tre({capture}:{capture:()=>object}){
 const [status,set]=useState(''),[image,show]=useState('')
 async function render(){
  try{
   set('准备中')
   let j=await (await request('jobs',JSON.stringify({...await capture(),settings:{width:480,height:270,samples:4}}))).json()
   while(!['COMPLETED','FAILED'].includes(j.state)){
    set(j.state)
    await new Promise(r=>setTimeout(r,500))
    j=await (await request(j.id)).json()
   }
   if(j.state==='FAILED')throw Error(j.log)
   show(URL.createObjectURL(await (await request(j.id+'/image')).blob()))
   set(j.state)
  }catch(e){set(String(e))}
 }
 return <section className="tre"><button onClick={render}>开始渲染</button><output>{status}</output>{image&&<img src={image}/>}</section>
}
