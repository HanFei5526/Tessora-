// Requires the existing Chrome installation and a running local Vite server. No npm dependency.
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'geo009-pattern-'));
const chrome=process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{windowsHide:true,stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms));let ws;
try{
 let port;
 for(let i=0;i<100&&!port;i++){try{port=readFileSync(join(dir,'DevToolsActivePort'),'utf8').split('\n')[0];}catch{await wait(60);}}
 if(!port)throw Error('Chrome remote debugger did not start');
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json();
 ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 let id=0;const pending=new Map();
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 await send('Page.navigate',{url:process.argv[2]??'http://127.0.0.1:5409/tests/fixtures/pattern-images/probe.html'});
 let result;
 for(let i=0;i<100;i++){await wait(100);const r=await send('Runtime.evaluate',{expression:'window.patternRealProbe',returnByValue:true});result=r.result?.value;if(result)break;}
 console.log(JSON.stringify(result,null,2));if(!result?.ok)throw Error('Public image pattern probe failed');
}finally{ws?.close();browser.kill();}
