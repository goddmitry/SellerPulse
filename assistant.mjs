import {actions,money,daysText,unitsText} from './analytics.mjs'
import {randomUUID} from 'node:crypto'
export const prompt='Ты аналитик магазина. Для каждого id выбери одно лучшее первое действие из options с учётом всех сигналов. Сначала предотвращай дефицит и затраты без продаж. Ответ строго JSON, массив объектов {"id":0,"choice":0}, choice — индекс от нуля. Без Markdown.'
export async function advise(report,key,request=fetch){
 const cases=report.items.filter(x=>x.level).slice(0,5).map((x,id)=>({
  id,signals:x.signals.map(s=>s.label),options:[...new Set(x.signals.flatMap(s=>actions[s.code]))]
 }))
 report.mode='Рекомендации по правилам'
 for(const x of report.items)if(x.level)x.action=actions[x.signals[0].code][0]
 if(!key||!cases.length)return report
 async function post(url,headers,body){
  const res=await request(url,{method:'POST',headers,body,signal:AbortSignal.timeout(12000)})
  if(!res.ok)throw Error('HTTP '+res.status)
  return res.json()
 }
 try{
  const {access_token}=await post('https://ngw.devices.sberbank.ru:9443/api/v2/oauth',{
   Authorization:'Basic '+key,RqUID:randomUUID(),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'
  },'scope=GIGACHAT_API_PERS')
  if(!access_token)throw Error()
  const data=await post('https://api.giga.chat/v1/chat/completions',{
   Authorization:'Bearer '+access_token,'Content-Type':'application/json'
  },JSON.stringify({model:'GigaChat-2',temperature:0.1,messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(cases)}]}))
  const result=JSON.parse(data.choices[0].message.content)
  if(!Array.isArray(result)||result.length!==cases.length||new Set(result.map(x=>x.id)).size!==cases.length||
   result.some(x=>!Number.isInteger(x.id)||!Number.isInteger(x.choice)||!cases[x.id]?.options[x.choice]))throw Error()
  for(const {id,choice} of result)report.items[id].action=cases[id].options[choice]
  report.mode='GigaChat выбрал действия для первых '+cases.length+' позиций'
 }catch(e){
  report.mode='AI недоступен или ответ не прошёл проверку · рекомендации по правилам'
  console.warn(/^HTTP \d+$/.test(e.message)?e.message:'Резервный режим')
 }
 return report
}
export function summary(r){
 const bad=r.items.filter(x=>x.level), urgent=bad.filter(x=>x.level===2).length
 const lines=['SellerPulse  ·  '+r.date, money(r.revenue)+'   /   '+r.orders+' заказов   /   ДРР '+(r.revenue?(100*r.ads/r.revenue).toFixed(1)+'%':'—'),
 '🔴 Срочно '+urgent+'   🟡 Проверить '+(bad.length-urgent)+'   🟢 В норме '+(r.items.length-bad.length)]
 for(const x of bad.slice(0,5))lines.push('\n'+(x.level===2?'🔴 ':'🟡 ')+x.sku+' · '+x.signals.map(s=>s.label).join(' · ')+'\n→ '+x.action)
 if(bad.length>5)lines.push('Ещё товаров с сигналами — '+(bad.length-5)+'. Откройте детализацию.')
 lines.push(bad.length?'\n'+r.mode:'Отклонений по заданным правилам нет.')
 return lines.join('\n')
}
export function detail(x){
 return [x.sku,'Заказы за день — '+x.orders+' · ранее в среднем '+x.base.toFixed(1),
 'Выручка '+money(x.revenue)+' · реклама '+money(x.ads),
 'Маржа после расходов '+money(x.margin),
 'Остаток — '+unitsText(x.stock)+' · средние продажи — '+unitsText(x.avg)+' в день',
 ...(x.cover===null?['Запас в днях не рассчитан']:x.signals.some(s=>s.code==='urgent'||s.code==='low')?[]:['Запас на '+daysText(x.cover)]),
 ...x.signals.map(s=>s.label),x.action||'Сигналов нет'].join('\n')
}
