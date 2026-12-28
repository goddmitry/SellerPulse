import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {analyze} from './analytics.mjs'
import {advise,summary,detail} from './assistant.mjs'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
const demo=readFileSync(new URL('./demo.csv',import.meta.url),'utf8')
const {TELEGRAM_BOT_TOKEN:token,GIGACHAT_KEY:key,OWNER_ID:owner,REVIEW_INVITE:invite}=process.env
const home=[[{text:'Посмотреть демо',callback_data:'demo'},{text:'Последняя сводка',callback_data:'last'}]]
export async function retrySend(send, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 for(let attempt=0;;attempt++){
  try{return await send()}catch(error){
   if(!error.retryDelay||attempt>=2)throw error
   await wait(error.retryDelay)
  }
 }
}
async function api(method,body){
 const request=async()=>{
  let res
  try{
   res=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(method==='getUpdates'?40000:12000)})
  }catch{
   throw Object.assign(Error('Telegram: ошибка соединения'),{retryDelay:1000})
  }
  const data=await res.json().catch(()=>null)
  if(data?.ok)return data.result
  const status=data?.error_code||res.status
  const retryDelay=status===429?Math.min(30000,Math.max(1000,(data?.parameters?.retry_after||1)*1000)):status>=500?1000:0
  throw Object.assign(Error('Telegram '+status),{retryDelay})
 }
 return method==='sendMessage'?retrySend(request):request()
}
export async function handle(update,call=api,folder='reports',download=fetch,allowed=owner,aiKey=key,reviewInvite=invite,recommend=advise){
 const cb=update.callback_query,m=cb?.message||update.message
 if(!m||m.chat.type!=='private')return
 const id=m.chat.id,cmd=cb?.data||m.text
 if(cb)await call('answerCallbackQuery',{callback_query_id:cb.id})
 const send=(text,buttons=home)=>call('sendMessage',{chat_id:id,text,reply_markup:{inline_keyboard:buttons}})
 const isOwner=Boolean(allowed)&&String(id)===allowed
 const reviewerPath=folder+'/reviewer.json'
 const reviewer=reviewInvite&&existsSync(reviewerPath)?JSON.parse(readFileSync(reviewerPath,'utf8')):null
 const isReviewer=reviewer?.invite===reviewInvite&&reviewer?.id===id
 const reviewStart=Boolean(reviewInvite)&&cmd==='/start '+reviewInvite
 if(!isOwner&&!isReviewer){
  if(!reviewStart)return send('Ваш Telegram ID — '+id+'. Для проверки откройте ссылку-приглашение и нажмите «Запустить».',[])
  if(reviewer?.invite===reviewInvite)return send('Приглашение уже использовано. Запросите новую ссылку у владельца.',[])
  mkdirSync(folder,{recursive:true})
  try{
   writeFileSync(reviewerPath,JSON.stringify({id,invite:reviewInvite}),{flag:reviewer?'w':'wx'})
  }catch(error){
   if(error.code==='EEXIST')return send('Приглашение уже использовано. Запросите новую ссылку у владельца.',[])
   throw error
  }
 }
 const path=folder+'/'+id+'.json'
 const wantsAi=cmd?.startsWith('review-ai:')
 const wantsItem=cmd?.startsWith('item:')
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
  r.reviewId=randomUUID()
  await recommend(r,isOwner?aiKey:null)
  mkdirSync(folder,{recursive:true})
  writeFileSync(path,JSON.stringify(r,null,2))
 }else if(cmd==='last'||wantsAi||wantsItem){
  if(!existsSync(path))return send('Пока нет отчётов. Попробуйте демо.')
  r=JSON.parse(readFileSync(path,'utf8'))
  if(!r.reviewId){
   r.reviewId=randomUUID()
   writeFileSync(path,JSON.stringify(r,null,2))
  }
  if(wantsItem&&cmd.split(':')[1]!==r.reviewId)return send('Эта кнопка относится к предыдущей сводке. Откройте последнюю сводку.')
  if(wantsAi&&cmd!=='review-ai:'+r.reviewId)return send('Эта кнопка относится к предыдущей сводке. Откройте последнюю сводку.')
  if(wantsAi&&!isOwner&&aiKey&&r.items.some(x=>x.level)&&!r.mode.startsWith('GigaChat ')){
   const now=Date.now()
   if(now-(r.lastAiAttempt||0)<30000)return send('AI уже вызывался для этой сводки. Повторите через 30 секунд.')
   r.lastAiAttempt=now
   writeFileSync(path,JSON.stringify(r,null,2))
   await recommend(r,aiKey)
   writeFileSync(path,JSON.stringify(r,null,2))
  }
 }else return send('SellerPulse · отправьте учебный CSV в UTF-8 по образцу demo.csv или выберите демо. '+(isOwner?'При подключённом AI обезличенные сигналы отправляются в GigaChat.':'Первую сводку бот формирует по правилам. AI можно запросить отдельной кнопкой.'))
 const itemButton=index=>'item:'+r.reviewId+':'+index
 const i=wantsItem?Number(cmd.split(':')[2]):-1
 if(r.items[i])return send(detail(r.items[i]),[[{text:'‹ Сводка',callback_data:'last'},...(r.items[i+1]?[{text:'Следующий ›',callback_data:itemButton(i+1)}]:[])]])
 const buttons=r.items.slice(0,5).map((x,i)=>[{text:'Подробнее · '+x.sku,callback_data:itemButton(i)}])
 const canRequestAi=!isOwner&&aiKey&&r.reviewId&&r.items.some(x=>x.level)&&!r.mode.startsWith('GigaChat ')
 if(canRequestAi)buttons.unshift([{text:'Получить рекомендации AI',callback_data:'review-ai:'+r.reviewId}])
 const notice=canRequestAi?'\n\nПо кнопке рассчитанные сигналы до 5 товаров будут отправлены в GigaChat. CSV и артикулы останутся у бота.':''
 return send(summary(r)+notice,[...buttons,...home])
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
