import {runtime,flags,home} from './runtime.mjs'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
const worker=fileURLToPath(new URL('./worker.py',import.meta.url))
const jobs=new Map()
async function start(j,body){
  try{
    await mkdir(j.dir,{recursive:true})
    await writeFile(join(j.dir,'job.json'),body)
    const child=spawn(await runtime(),[...flags,'--python',worker,'--',j.dir],{windowsHide:true})
    j.state='RENDERING'
    for(const stream of [child.stdout,child.stderr]) stream.on('data',data=>j.log=(j.log+data).slice(-3000))
    await new Promise((resolve,reject)=>{
      child.on('error',reject)
      child.on('close',code=>code===0?resolve():reject(Error('Blender exit '+code)))
    })
    await readFile(join(j.dir,'result.png'))
    j.state='COMPLETED'
  }catch(e){j.state='FAILED';j.log+=' '+e.message}
}
export async function tre(req,res,next){
  if(!req.url.startsWith('/tre/'))return next()
  const host=req.headers.host
  if(!/^(127\.0\.0\.1|localhost):\d+$/.test(host)||req.headers.origin&&req.headers.origin!=='http://'+host||req.headers['x-tre']!=='1'){
    res.writeHead(403).end();return
  }
  try{
    const [, ,id,action]=req.url.split('/')
    let j=jobs.get(id)
    if(req.method==='POST'&&id==='jobs'){
      const chunks=[]
      let size=0
      for await(const chunk of req){
        if((size+=chunk.length)>256*1024*1024)throw Error('场景超过 256 MiB')
        chunks.push(chunk)
      }
      const body=Buffer.concat(chunks)
      const {settings:s,version,meshes}=JSON.parse(body)
      if(version!==1||!meshes?.length||![s.width,s.height,s.samples].every(n=>Number.isInteger(n)&&n>0&&n<=8192)||s.samples>1024)throw Error('无效场景或参数')
      const key=randomUUID()
      j={id:key,state:'PREPARING',dir:join(home,'jobs',key),log:''}
      jobs.set(key,j)
      void start(j,body)
    }
    if(!j)throw Error('任务不存在')
    if(action==='image'&&j.state==='COMPLETED'){
      res.end(await readFile(join(j.dir,'result.png')));return
    }
    res.end(JSON.stringify({id:j.id,state:j.state,log:j.log}))
  }catch(e){res.writeHead(400).end(e.message)}
}
