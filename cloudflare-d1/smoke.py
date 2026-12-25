from playwright.sync_api import sync_playwright
import uuid,json,html
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':1040,'height':650})
 base='http://127.0.0.1:8791/v1/'
 subject='demo-'+uuid.uuid4().hex[:10]
 def call(path,**data):
  r=page.request.post(base+path,headers={'Authorization':'Bearer local-test'},data={'subject_id':subject,**data})
  assert r.ok,r.text()
  print(r.status,path,r.json())
  return r.json()
 def shot(n,title,path,result):
  page.set_content("""<style>body{background:#101f30;color:#f2f7ff;margin:65px;font:18px sans-serif}small{color:#79e2cb;letter-spacing:3px}h1{font-size:40px}pre{background:#192e45;padding:25px;border-left:4px solid #79e2cb;font:18px/1.45 monospace;white-space:pre-wrap}</style><small>MEMORY LOOP &nbsp; / &nbsp; WRANGLER LOCAL D1 &nbsp; / &nbsp; 0"""+str(n)+"""</small><h1>"""+title+'</h1>POST &nbsp; '+base+path+'<pre>'+html.escape(json.dumps(result,indent=2))+'</pre>')
  page.screenshot(path=f'evidence/{n}.png')
 assert page.request.post(base+'context').status==401
 a=call('episodes',source='chat',type='message',payload={'text':'I prefer concise answers in Japanese.'})
 shot(1,'Episode accepted','episodes',a)
 assert not call('context')['provenance']
 c=call('memories/compile')
 d=call('memories/compile')
 assert (c['compiled'],d['compiled'])==(1,0)
 shot(2,'Repeat compilation adds no duplicates','memories/compile',{'first':c,'repeat':d})
 r=call('context',task='Japanese')
 assert r['provenance'][0]['episode_id']==a['episode_id'] and 'Japanese' in r['assembled_context']
 assert r==call('context',task='Japanese')
 shot(3,'Context linked to the original episode','context',r)
 assert not call('context',subject_id=subject+'-other')['provenance']
 assert not call('context',max_tokens=3)['assembled_context']
 browser.close()
