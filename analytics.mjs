export const money = n => Math.round(n).toLocaleString('ru-RU')+' ₽'
const plural = new Intl.PluralRules('ru-RU')
function quantity(value, forms) {
 const rounded = Math.round(value * 100) / 100
 return rounded.toLocaleString('ru-RU') + ' ' + forms[plural.select(rounded)]
}
export const daysText = n => quantity(n, {one:'день',few:'дня',many:'дней',other:'дня'})
export const unitsText = n => quantity(n, {one:'штука',few:'штуки',many:'штук',other:'штуки'})
export const actions = {
  urgent:['Уточнить ускоренную поставку','Проверить переброску запаса с другого склада'],
  low:['Запланировать пополнение','Сверить дату ближайшей поставки'],
  loss:['Сверить себестоимость и комиссию','Проверить ставки и лимит рекламы'],
  ads:['Проверить ставки по кампаниям','Сравнить конверсию рекламных размещений'],
  drop:['Проверить доступность карточки и цену','Сверить дату окончания акции'],
  empty:['Проверить показы и заказы до новых расходов','Проверить наличие и доступность карточки'],
  zero:['Проверить наличие на складе','Уточнить дату поставки']
}
export function analyze(csv){
 const fail = msg=>{throw new Error(msg)}
 const [head,...lines]=csv.trim().split(/\r?\n/), sep=head.includes(';')?';':','
 const fields=head.split(sep).map(x=>x.trim())
 const required='date sku orders revenue ads stock cost fee_pct delivery lead_days'.split(' ')
 if(new Set(fields).size!==fields.length || !required.every(k=>fields.includes(k))) fail('Проверьте заголовок по demo.csv')
 const days=new Map()
 for(const [i,line] of lines.entries()){
  const cells=line.split(sep).map(x=>x.trim())
  const bad=()=>fail('Проверьте строку '+(i+2))
  if(cells.length!==fields.length) bad()
  const r=Object.fromEntries(fields.map((k,j)=>[k,cells[j]]))
  if(!/^[A-Za-zА-Яа-яЁё0-9_-]{1,28}$/.test(r.sku)|| !/^\d{4}-\d\d-\d\d$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date)bad()
  for(const k of required.slice(2)){
   if(!/^\d{1,9}(\.\d{1,2})?$/.test(r[k]))bad()
   r[k]=+r[k]
  }
  if(r.fee_pct>100||![r.orders,r.stock,r.lead_days].every(Number.isInteger)||(!r.orders&&r.revenue)) bad()
  if(!days.has(r.date)) days.set(r.date,new Map())
  const day=days.get(r.date)
  if(day.has(r.sku)) fail('Повтор SKU и даты в строке '+(i+2))
  day.set(r.sku,r)
 }
 const dates=[...days.keys()].sort(), date=dates.at(-1), last=days.get(date)
 if(dates.length<2||dates.length>31||Date.parse(date)-Date.parse(dates[0])!==(dates.length-1)*86400000) fail('Нужны данные за 2–31 день подряд.')
 if(last.size>100||dates.some(d=>days.get(d).size!==last.size))fail('Нужен один и тот же набор до 100 SKU каждый день.')
 let revenue=0,ads=0,orders=0
 const items=[]
 for(const r of last.values()){
  const history=dates.map(d=>days.get(d).get(r.sku)??fail('Разный набор SKU по дням.'))
  const total=history.reduce((s,x)=>s+x.orders,0), avg=total/dates.length, base=(total-r.orders)/(dates.length-1)
  const cover=avg?r.stock/avg:null, drr=r.revenue?r.ads/r.revenue*100:null
  const margin=Math.round((r.revenue*(1-r.fee_pct/100)-r.orders*(r.cost+r.delivery)-r.ads)*100)/100
  const signals=[]
  function add(code,label,priority=1){signals.push({code,label,priority})}
  if(!r.stock)add('zero','Нет остатка',2)
  const stockForPeriod=r.stock*dates.length
  if(cover!==null && (stockForPeriod<3*total||stockForPeriod<r.lead_days*total)){
   const risk=Math.max(0,r.lead_days*avg-r.stock)*history.reduce((s,x)=>s+x.revenue,0)/total
   add('urgent','Запас на '+daysText(cover)+', поставка через '+daysText(r.lead_days)+(risk?' · под риском до '+money(risk):''),2)
  }else if(cover!==null&&stockForPeriod<7*total)add('low','Запас на '+daysText(cover))
  if(!r.revenue&&r.ads)add('empty','Реклама '+money(r.ads)+' без выручки',2)
  if(margin<0)add('loss','Маржа после рекламы '+money(margin),2)
  if(drr!==null&&Math.round(r.ads*100)*100>Math.round(r.revenue*100)*15){
   add('ads','ДРР '+drr.toFixed(1)+'%')
  }
  if(base&&r.orders<base*.7)add('drop','Заказы −'+Math.round(100*(1-r.orders/base))+'% к среднему прошлых дней')
  signals.sort((a,b)=>b.priority-a.priority)
  revenue+=r.revenue; ads+=r.ads; orders+=r.orders
  items.push({...r,avg,base,cover,drr,margin,signals,level:signals[0]?.priority||0})
 }
 return {date,revenue,ads,orders,items:items.sort((a,b)=>b.level-a.level||b.signals.length-a.signals.length)}
}
