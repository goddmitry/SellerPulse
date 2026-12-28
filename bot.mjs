import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {analyze} from './analytics.mjs'
import {advise,summary,detail} from './assistant.mjs'
import {pathToFileURL} from 'node:url'
const demo=readFileSync(new URL('./demo.csv',import.meta.url),'utf8')
const {TELEGRAM_BOT_TOKEN:token,GIGACHAT_KEY:key,OWNER_ID:owner}=process.env
const home=[[{text:'Посмотреть демо',callback_data:'demo'},{text:'Последняя сводка',callback_data:'last'}]]
async function api(method,body){
 const res=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(40000)})
 const data=await res.json()
 if(!data.ok)throw Error('Telegram '+data.error_code)
 return data.result
}
export async function handle(update,call=api,folder='reports',download=fetch,allowed=owner,aiKey=key){
 const cb=update.callback_query,m=cb?.message||update.message
 if(!m||m.chat.type!=='private')return
 const id=m.chat.id,cmd=cb?.data||m.text
 if(cb)await call('answerCallbackQuery',{callback_query_id:cb.id})
 const send=(text,buttons=home)=>call('sendMessage',{chat_id:id,text,reply_markup:{inline_keyboard:buttons}})
 if(!allowed||String(id)!==allowed)return send('Ваш Telegram ID — '+id+'. Для доступа владелец должен указать его в OWNER_ID.',[])
 const path=folder+'/'+id+'.json'
 let r
 if(cmd==='demo'||cmd==='/demo'||m.document){
  let csv=demo
  if(m.document){
   const f=m.document
   if(!/\.csv$/i.test(f.file_name)||!(f.file_size<=200000))return send('Отправьте CSV до 200 КБ.')
   const file=await call('getFile',{file_id:f.file_id})
   const res=await download('https://api.telegram.org/file/bot'+token+'/'+file.file_path,{signal:AbortSignal.timeout(15000)})
   if(!res.ok)return send('Не удалось скачать CSV. Повторите отправку.')
   csv=await res.text()
  }
  try{r=analyze(csv)}catch(e){return send(e.message)}
  await advise(r,aiKey)
  mkdirSync(folder,{recursive:true})
  writeFileSync(path,JSON.stringify(r,null,2))
 }else if(cmd==='last'||cmd?.startsWith('item:')){
  if(!existsSync(path))return send('Пока нет отчётов. Попробуйте демо.')
  r=JSON.parse(readFileSync(path,'utf8'))
 }else return send('SellerPulse · отправьте учебный CSV в UTF-8 по образцу demo.csv или выберите демо. При подключённом AI обезличенные сигналы отправляются в GigaChat.')
 const i=cmd?.startsWith('item:')?Number(cmd.slice(5)):-1
 if(r.items[i])return send(detail(r.items[i]),[[{text:'‹ Сводка',callback_data:'last'},...(r.items[i+1]?[{text:'Следующий ›',callback_data:'item:'+(i+1)}]:[])]])
 const buttons=r.items.slice(0,5).map((x,i)=>[{text:'Подробнее · '+x.sku,callback_data:'item:'+i}])
 return send(summary(r),[...buttons,...home])
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.includes('--demo'))console.log(summary(await advise(analyze(demo),process.argv.includes('--ai')?key:null)))
 else{
  if(!token)throw Error('Заполните TELEGRAM_BOT_TOKEN в .env')
  let offset=0
  console.log('SellerPulse · ожидаю /start')
  while(true){
   try{
    for(const u of await api('getUpdates',{offset,timeout:25,allowed_updates:['message','callback_query']})){
     offset=u.update_id+1
     await handle(u)
    }
   }catch(e){
    console.warn(/^Telegram \d+$/.test(e.message)?e.message:'Ошибка соединения или обработки. Повтор через 5 секунд.')
    await new Promise(resolve=>setTimeout(resolve,5000))
   }
  }
 }
}
