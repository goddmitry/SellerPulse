import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {analyze} from './analytics.mjs'
import {advise,summary,detail} from './assistant.mjs'
import {handle} from './bot.mjs'
const csv=readFileSync(new URL('./demo.csv',import.meta.url),'utf8').trim()
const r=analyze(csv), sku=s=>r.items.find(x=>x.sku===s)
test('Итоги последнего дня',()=>assert.deepEqual([r.revenue,r.orders,r.items.length,r.items.filter(x=>x.level===2).length],[192665,257,15,3]))
test('Дефицит и срок поставки',()=>{
 assert.match(sku('LAMP-01').signals[0].label,/48\s000/)
 assert.match(detail(sku('LAMP-01')),/Остаток — 40 штук · средние продажи — 20 штук в день\nЗапас на 2 дня, поставка через 6 дней/)
 assert.equal(sku('SOAP-05').level,2)
})
test('Маржа и падение',()=>{
 assert.equal(sku('MUG-02').margin,-1000)
 assert.equal(sku('BOX-04').level,1)
 assert.match(sku('TOWEL-03').signals[0].label,/52%/)
})
test('Дубли, пропуски и отрицательные значения',()=>{
 for(const bad of [csv+'\n'+csv.split('\n')[1],csv.split('\n').slice(0,-1).join('\n'),csv.replace(',18,',',-18,')])assert.throws(()=>analyze(bad))
})
test('Нулевые продажи с рекламой',()=>{
 const x=analyze(csv.split('\n')[0]+'\n2026-01-01,A,0,0,0,9,10,5,0,1\n2026-01-02,A,0,0,30,9,10,5,0,1')
 assert.equal(x.items[0].drr,null)
 assert.equal(x.items[0].signals[0].code,'empty')
})
const mock=content=>async url=>({ok:true,json:async()=>url.endsWith('oauth')?{access_token:'test'}:{choices:[{message:{content}}]}})
test('AI выбирает разрешённые действия',async()=>{
 const x=await advise(analyze(csv),'test',mock(JSON.stringify(Array.from({length:5},(_,id)=>({id,choice:1})))))
 assert.match(x.mode,/GigaChat/)
 assert.equal(x.items[0].action,'Проверить ставки и лимит рекламы')
})
test('Неверный ответ и сбой API',async()=>{
 for(const fn of [mock('[{"id":99,"choice":0}]'),async()=>{throw Error()}]){
 const x=await advise(analyze(csv),'test',fn)
 assert.match(x.mode,/по правилам/)
 assert.match(summary(x),/48\s000/)
 }
})
test('Telegram с имитацией API — файл, сводка, детали, доступ',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'seller-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const message={chat:{type:'private',id:7}},send=async(method,b)=>method==='getFile'?{file_path:'demo.csv'}:b.text
 const run=(u,id='7')=>handle(u,send,dir,async()=>new Response(csv),id,null)
 assert.match(await run({message:{...message,document:{file_name:'x.csv',file_size:3000,file_id:'x'}}}),/192\s665/)
 assert.match(await run({callback_query:{message,data:'item:0'}}),/MUG-02/)
 assert.match(await run({message},'8'),/ссылку-приглашение/)
})
test('Приглашение привязано к одному чату, а отчёты разделены',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'seller-review-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const call=async(method,body)=>method==='getFile'?{file_path:'demo.csv'}:body.text
 const run=(id,text,document)=>handle({message:{chat:{type:'private',id},text,document}},call,dir,async()=>new Response(csv),'7',null,'review_test')
 await run(7,'/demo')
 assert.match(await run(8,'/demo'),/ссылку-приглашение/)
 assert.match(await run(8,'/start review_test'),/по правилам/)
 assert.match(await run(9,'/start review_test'),/уже использовано/)
 assert.match(await run(8,'last'),/Пока нет отчётов/)
 assert.match(await run(8,undefined,{file_name:'demo.csv',file_size:3000,file_id:'demo'}),/Рекомендации по правилам/)
 assert.match(await run(8,'item:0'),/MUG-02/)
})
test('Гость вызывает модель только кнопкой и получает сохранённый результат',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'seller-ai-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const message={chat:{type:'private',id:8}}
 let requests=0
 const recommend=(report,key)=>advise(report,key,async (...args)=>{
  if(args[0].endsWith('oauth'))requests++
  return mock(JSON.stringify(Array.from({length:5},(_,id)=>({id,choice:0}))))(...args)
 })
 const call=async(method,body)=>method==='sendMessage'?body:undefined
 const run=update=>handle(update,call,dir,fetch,'7','test','review_test',recommend)
 await run({message:{...message,text:'/start review_test'}})
 const first=await run({message:{...message,text:'/demo'}})
 assert.equal(requests,0)
 assert.equal(first.reply_markup.inline_keyboard[0][0].text,'Получить рекомендации AI')
 assert.match(first.text,/сигналы до 5 товаров/)
 const callback={callback_query:{data:first.reply_markup.inline_keyboard[0][0].callback_data,message}}
 assert.match((await run(callback)).text,/GigaChat выбрал/)
 assert.match((await run(callback)).text,/GigaChat выбрал/)
 assert.equal(requests,1)
 await run({message:{...message,text:'/demo'}})
 assert.match((await run(callback)).text,/предыдущей сводке/)
 assert.equal(requests,1)
})
