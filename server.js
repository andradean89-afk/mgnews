import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {loadBuffer} from 'cheerio'
import robots from 'robots-parser'
const urls=["https://www.gbmg.go.kr/portal/bbs/list.do?mId=0304010000&ptIdx=23","https://www.gbmg.go.kr/edu/bbs/list.do?mId=0404000000&ptIdx=216","https://council.gbmg.go.kr/kr/freeBBS.do"]
const names=['문경시청','문경시 평생학습관','문경시의회']
const agent='MGNewsMonitor'
async function read(url){
 const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{'User-Agent':agent+'/1.0'}})
 if(res.status===404 && url.pathname==='/robots.txt')return Buffer.from('')
 if(!res.ok)throw Error('HTTP '+res.status)
 const bytes=Buffer.from(await res.arrayBuffer())
 if(bytes.length>5000000)throw Error('응답 크기 초과')
 return bytes
}
const rules=[['유해 의심',['불법도박','사설토토','카지노','바카라','성매매','조건만남','폰테크','대포통장','작업대출','고수익보장','원금보장','마약판매','보이스피싱조직모집']],['광고 의심',['최저가','무료상담','특가','선착순혜택','수강생모집','과정모집','교육비면제','교육비100%','100%환불','할인','대출상담','매입','지붕임대','맞춤시공','태양광','자격증취득','상담문의','홍보']]]
export function classify(title){
 const s=title.normalize('NFKC').replace(/[^가-힣a-z0-9%]/gi,'')
 for(const [kind,words] of rules){
  const hits=words.filter(w=>s.includes(w))
  if(hits.length)return {kind,hits}
 }
}
export function parse(bytes,url){
 const $=loadBuffer(bytes), posts=[]
 let count=0
 $('table tr').each((_,tr)=>{
  const row=$(tr),cells=row.children('td')
  const date=row.text().match(/20\d\d[.\/-]\s?\d{1,2}[.\/-]\s?\d{1,2}/)?.[0]
  if(!date||cells.length<2)return
  const cell=row.find('td.subject,td.title,td.tit,td.left,td.ta_l').first()
  const target=cell.length?cell:cells.eq(1)
  const a=target.find('a').first()
  const title=(a.text().trim()||target.text()).trim().replace(/\s+/g,' ')
  if(!title)return
  count++
  const result=classify(title)
  if(!result)return
  let link=url
  try{
   const u=new URL(a.attr('href')||'',url)
   if(u.origin===new URL(url).origin&&/view|detail/i.test(u.pathname))link=u.href
  }catch{}
  posts.push({...result,date,link,title:title.replace(/01[016789][-. ]?\d{3,4}[-. ]?\d{4}|[\w.+-]+@[\w.-]+/g,'[연락처]').slice(0,180)})
 })
 if(!count&&!/등록된 게시물이 없습니다|게시글이 없습니다|자료가 없습니다/.test($('body').text()))throw Error('목록 형식 확인 필요')
 return {count,posts}
}
const boards=urls.map((url,i)=>({name:names[i],url,count:0,posts:[],error:'수집 대기'}))
async function scan(){
 const policies=new Map()
 for(const b of boards){
  try{
   const u=new URL(b.url),r=new URL('/robots.txt',u)
   if(!policies.has(u.host))policies.set(u.host,robots(r.href,(await read(r)).toString()))
   const p=policies.get(u.host)
   if(p.isAllowed(u.href,agent)===false)throw Error('수집 제한')
   const delay=Math.max(2,p.getCrawlDelay(agent)||0)
   if(delay>60)throw Error('수집 간격 확인 필요')
   await new Promise(done=>setTimeout(done,delay*1000))
   Object.assign(b,parse(await read(u),b.url),{time:Date.now(),error:''})
  }catch(e){b.error=e.message}
 }
}
let pending,last=0
function refresh(){
 if(!pending&&Date.now()-last>900000)pending=scan().finally(()=>{last=Date.now();pending=null})
 return pending
}
if(process.env.NODE_ENV!=='test'){
 const html=readFileSync(new URL('./index.html',import.meta.url))
 createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  if(req.url==='/api'){
   await refresh()
   res.setHeader('Content-Type','application/json')
   return res.end(JSON.stringify(boards))
  }
  if(req.url!=='/'){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(html)
 }).listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1')
 refresh()
 setInterval(refresh,1800000)
}